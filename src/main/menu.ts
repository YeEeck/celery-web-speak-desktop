import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, Menu, screen } from 'electron'
import { MENU_CHANNELS, type ApplicationMenuAction } from '../shared/menu-api.js'
import type { WindowMenuPosition } from '../shared/window-api.js'
import { MenuToggle, type MenuCloseReason } from './menu-state.js'

const currentDirectory = path.dirname(fileURLToPath(import.meta.url))
const MENU_WIDTH = 220
const MENU_ITEM_HEIGHT = 34
const MENU_SEPARATOR_HEIGHT = 9
const MENU_BODY_HEIGHT = 14

interface MenuLayoutEntry {
  kind: 'item' | 'separator'
  remoteOnly?: boolean
  autostartOnly?: boolean
}

// 与 menu.html 的可见项保持一致（menu.test.ts 会校验两者结构相同）；
// 高度按实际可见项计算，保证最后一项完整可见。
export const MENU_LAYOUT: readonly MenuLayoutEntry[] = [
  { kind: 'item', remoteOnly: true }, // 切换服务器
  { kind: 'item', remoteOnly: true }, // 重新加载
  { kind: 'separator', remoteOnly: true },
  { kind: 'item' }, // 检查更新
  { kind: 'item' }, // 自动检查更新
  { kind: 'item', autostartOnly: true }, // 随系统启动
  { kind: 'separator' },
  { kind: 'item' }, // 关于
  { kind: 'separator' },
  { kind: 'item' }, // 退出
]

const menuToggle = new MenuToggle()

let menuChecks: Partial<Record<ApplicationMenuAction, boolean>> = {}
let menuStartupEntryVisible = false

export interface MenuActions {
  switchServer(): void
  reload(): void
  checkUpdate(): void
  toggleAutoCheck(): void
  toggleAutostart(): void | Promise<void>
}

export interface ApplicationMenuOptions {
  remoteMode: boolean
  autoCheckUpdate: boolean
  startupEntryVisible: boolean
  startupEntryEnabled: boolean
}

export type MenuShowResult = 'opened' | 'dismissed'

export function applicationMenuHeight(remoteMode: boolean, startupEntryVisible: boolean): number {
  return MENU_LAYOUT.reduce((height, entry) => {
    if (entry.remoteOnly && !remoteMode) return height
    if (entry.autostartOnly && !startupEntryVisible) return height
    return height + (entry.kind === 'item' ? MENU_ITEM_HEIGHT : MENU_SEPARATOR_HEIGHT)
  }, MENU_BODY_HEIGHT)
}

export function disableApplicationMenu(): void {
  Menu.setApplicationMenu(null)
}

export function registerApplicationMenuIpc(actions: MenuActions): void {
  ipcMain.handle(MENU_CHANNELS.getState, (event) => {
    assertMenuSender(event.sender)
    return { checks: menuChecks }
  })

  ipcMain.handle(MENU_CHANNELS.execute, async (event, input: unknown) => {
    const menu = assertMenuSender(event.sender)
    const parent = menu.getParentWindow()
    const action = normalizeMenuAction(input)
    closeMenu('command')

    if (action === 'switch-server') actions.switchServer()
    else if (action === 'reload') actions.reload()
    else if (action === 'check-update') actions.checkUpdate()
    else if (action === 'toggle-auto-check') actions.toggleAutoCheck()
    else if (action === 'toggle-autostart') await actions.toggleAutostart()
    else if (action === 'quit') app.quit()
    else if (parent && !parent.isDestroyed()) {
      void dialog.showMessageBox(parent, {
        type: 'info',
        title: 'Celery Web Speak',
        message: 'Celery Web Speak',
        detail: `桌面客户端 ${app.getVersion()}`,
      })
    }
  })

  ipcMain.handle(MENU_CHANNELS.dismiss, (event) => {
    assertMenuSender(event.sender)
    closeMenu('toggle')
  })
}

/**
 * 响应一次"更多"按钮按下。
 *
 * 菜单状态（配置、启动条目）要在确认这次按下确实是打开之后才读取，避免关闭路径
 * 产生多余的磁盘与注册表访问；读取期间保持 opening，第二次按下即可取消这次打开。
 */
export async function showApplicationMenu(
  window: BrowserWindow,
  position: WindowMenuPosition,
  resolveOptions: () => Promise<ApplicationMenuOptions>,
  toggle: MenuToggle = menuToggle,
): Promise<MenuShowResult> {
  const press = toggle.press()
  if (press.kind === 'swallow') return 'dismissed'
  if (press.kind === 'dismiss') {
    destroyMenuWindow(press.window)
    return 'dismissed'
  }

  let options: ApplicationMenuOptions
  try {
    options = await resolveOptions()
  } catch (error) {
    if (toggle.isOpening()) destroyMenuWindow(toggle.close('external'))
    throw error
  }
  // 读取期间用户又按了一次：这次打开已被取消，不再建窗口。
  if (!toggle.isOpening()) return 'dismissed'

  menuChecks = {
    'toggle-auto-check': options.autoCheckUpdate,
    'toggle-autostart': options.startupEntryVisible && options.startupEntryEnabled,
  }
  menuStartupEntryVisible = options.startupEntryVisible
  try {
    toggle.attach(createMenuWindow(window, position, options, toggle))
  } catch (error) {
    destroyMenuWindow(toggle.close('external'))
    throw error
  }
  return 'opened'
}

function createMenuWindow(
  window: BrowserWindow,
  position: WindowMenuPosition,
  options: ApplicationMenuOptions,
  toggle: MenuToggle,
): BrowserWindow {
  const height = applicationMenuHeight(options.remoteMode, options.startupEntryVisible)
  const parentBounds = window.getBounds()
  const workArea = screen.getDisplayMatching(parentBounds).workArea
  const preferredX = parentBounds.x + position.x - MENU_WIDTH
  const preferredY = parentBounds.y + position.y + 2
  const x = clamp(preferredX, workArea.x, workArea.x + workArea.width - MENU_WIDTH)
  const y = clamp(preferredY, workArea.y, workArea.y + workArea.height - height)

  const menu = new BrowserWindow({
    parent: window,
    x,
    y,
    width: MENU_WIDTH,
    height,
    show: false,
    frame: false,
    // 透明窗口让入场缩放由页面自己完成：缩小过程中窗口外缘透出下层，而不是
    // 露出一块底色。无边框是 Windows 上透明窗口的前提，尺寸固定所以不涉及
    // "透明窗口不可调整大小"的限制。
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(currentDirectory, '..', 'preload', 'menu.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  })
  // 非可调整窗口在 Windows 上会按非客户区再调整高度；锁定内容尺寸，保证按可见项算出的高度就是页面高度。
  menu.setContentSize(MENU_WIDTH, height)
  menu.once('ready-to-show', () => {
    if (menu.isDestroyed()) return
    menu.show()
    menu.focus()
    // 入场动画必须等窗口真正显示之后才开始，否则会在不可见的窗口里跑完。
    menu.webContents.send(MENU_CHANNELS.shown)
    setTimeout(() => {
      if (!menu.isDestroyed()) {
        menu.on('blur', () => {
          // 只有仍属于本次会话的窗口才结束会话；旧窗口的 blur 不得影响新菜单。
          if (toggle.activeWindow() === menu) destroyMenuWindow(toggle.close('blur'))
        })
      }
    }, 100)
  })
  menu.on('closed', () => {
    // 只结束仍然属于本次会话的窗口：切换会话后旧窗口的关闭不应影响新会话。
    if (toggle.activeWindow() === menu) destroyMenuWindow(toggle.close('external'))
  })
  void menu.loadFile(path.join(currentDirectory, '..', 'renderer', 'menu.html'), {
    query: {
      mode: options.remoteMode ? 'remote' : 'setup',
      autostart: options.startupEntryVisible ? '1' : '0',
    },
  })
  return menu
}

function closeMenu(reason: MenuCloseReason): void {
  destroyMenuWindow(menuToggle.close(reason))
}

function destroyMenuWindow(menu: BrowserWindow | null): void {
  if (menu && !menu.isDestroyed()) menu.destroy()
}

function assertMenuSender(sender: Electron.WebContents): BrowserWindow {
  const menu = menuToggle.activeWindow()
  if (!menu || menu.isDestroyed() || sender !== menu.webContents) {
    throw new Error('Menu commands are only available to the active application menu')
  }
  return menu
}

function normalizeMenuAction(input: unknown): ApplicationMenuAction {
  if (input === 'toggle-autostart') {
    // 开发模式与非 Windows 下菜单不暴露该项，动作白名单直接拒绝；
    // 即使渲染层伪造该动作，主进程也不会产生任何系统写入。
    if (!menuStartupEntryVisible) throw new Error('Unknown application menu action')
    return input
  }
  if (
    input === 'switch-server' ||
    input === 'reload' ||
    input === 'check-update' ||
    input === 'toggle-auto-check' ||
    input === 'about' ||
    input === 'quit'
  ) {
    return input
  }
  throw new Error('Unknown application menu action')
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, Math.round(value)))
}
