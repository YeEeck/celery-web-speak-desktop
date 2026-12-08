import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { MENU_TOGGLE_GRACE_MS, MenuToggle } from './menu-state.js'
import { applicationMenuHeight, showApplicationMenu, type ApplicationMenuOptions } from './menu.js'

vi.mock('electron', () => {
  const created: unknown[] = []
  class FakeBrowserWindow {
    static readonly created = created
    id = created.length + 1
    destroy = vi.fn()
    on = vi.fn()
    once = vi.fn()
    show = vi.fn()
    focus = vi.fn()
    setContentSize = vi.fn()
    isDestroyed = () => false
    getBounds = () => ({ x: 0, y: 0, width: 1280, height: 800 })
    getParentWindow = () => null
    loadFile = () => Promise.resolve()
    webContents = {}
    constructor() {
      created.push(this)
    }
  }
  return {
    app: { quit: vi.fn(), getVersion: () => '0.0.0' },
    dialog: { showMessageBox: vi.fn() },
    ipcMain: { handle: vi.fn() },
    Menu: { setApplicationMenu: vi.fn() },
    screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
    BrowserWindow: FakeBrowserWindow,
  }
})

const menuOptions: ApplicationMenuOptions = {
  remoteMode: true,
  autoCheckUpdate: true,
  startupEntryVisible: false,
  startupEntryEnabled: false,
}

function fakeWindow(id = 1): BrowserWindow {
  const window = {
    id,
    isDestroyed: () => false,
    destroy: vi.fn(),
    on: vi.fn(),
    once: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    setContentSize: vi.fn(),
    getBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
    getParentWindow: () => null,
    loadFile: () => Promise.resolve(),
    webContents: {},
  }
  return window as unknown as BrowserWindow
}

describe('MenuToggle', () => {
  it('opens when no menu session exists', () => {
    const toggle = new MenuToggle({ now: () => 0 })
    expect(toggle.press()).toEqual({ kind: 'open' })
    expect(toggle.isOpening()).toBe(true)
  })

  it('dismisses the open menu instead of opening a second one', () => {
    const toggle = new MenuToggle({ now: () => 0 })
    const menu = fakeWindow()
    toggle.press()
    toggle.attach(menu)

    expect(toggle.press()).toEqual({ kind: 'dismiss', window: menu })
    expect(toggle.activeWindow()).toBeNull()
  })

  it('returns no window when the pending open has not created one yet', () => {
    const toggle = new MenuToggle({ now: () => 0 })
    toggle.press()

    expect(toggle.press()).toEqual({ kind: 'dismiss', window: null })
    expect(toggle.isOpening()).toBe(false)
  })

  it('swallows the press that already closed the menu by blur', () => {
    let clock = 1000
    const toggle = new MenuToggle({ now: () => clock })
    toggle.press()
    toggle.attach(fakeWindow())
    toggle.close('blur')

    clock += MENU_TOGGLE_GRACE_MS - 1
    expect(toggle.press()).toEqual({ kind: 'swallow' })
    // 吞并只覆盖同一次按下，随后的按下重新打开。
    expect(toggle.press()).toEqual({ kind: 'open' })
  })

  it('opens again once the blur grace has elapsed', () => {
    let clock = 1000
    const toggle = new MenuToggle({ now: () => clock })
    toggle.press()
    toggle.attach(fakeWindow())
    toggle.close('blur')

    clock += MENU_TOGGLE_GRACE_MS + 1
    expect(toggle.press()).toEqual({ kind: 'open' })
  })

  it('opens right after a command closed the menu', () => {
    const toggle = new MenuToggle({ now: () => 5000 })
    toggle.press()
    toggle.attach(fakeWindow())
    toggle.close('command')

    expect(toggle.press()).toEqual({ kind: 'open' })
  })

  it('opens right after the menu window disappeared on its own', () => {
    const toggle = new MenuToggle({ now: () => 5000 })
    toggle.press()
    toggle.attach(fakeWindow())
    toggle.close('external')

    expect(toggle.press()).toEqual({ kind: 'open' })
  })

  it('reports the window that a blur close should destroy', () => {
    const toggle = new MenuToggle({ now: () => 0 })
    const menu = fakeWindow()
    toggle.press()
    toggle.attach(menu)

    expect(toggle.close('blur')).toBe(menu)
    expect(toggle.isOpening()).toBe(false)
    expect(toggle.activeWindow()).toBeNull()
  })

  it('never reports a window for a session that already ended', () => {
    const toggle = new MenuToggle({ now: () => 0 })
    toggle.press()
    expect(toggle.close('external')).toBeNull()
    expect(toggle.activeWindow()).toBeNull()
  })
})

describe('showApplicationMenu', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('does not read menu state for a press that only closes the menu', async () => {
    const parent = fakeWindow()
    const toggle = new MenuToggle({ now: () => 0 })
    const resolveOptions = vi.fn(async () => menuOptions)

    expect(await showApplicationMenu(parent, { x: 0, y: 0 }, resolveOptions, toggle)).toBe('opened')
    // 第二次按下关闭菜单；不触碰配置与注册表。
    expect(await showApplicationMenu(parent, { x: 0, y: 0 }, resolveOptions, toggle)).toBe('dismissed')
    expect(resolveOptions).toHaveBeenCalledTimes(1)
    expect(toggle.activeWindow()).toBeNull()
  })

  it('discards an open that was cancelled while reading state', async () => {
    const parent = fakeWindow()
    const toggle = new MenuToggle({ now: () => 0 })
    let release: (options: ApplicationMenuOptions) => void = () => {}
    const resolveOptions = vi.fn(() => new Promise<ApplicationMenuOptions>((resolve) => {
      release = resolve
    }))

    const opening = showApplicationMenu(parent, { x: 0, y: 0 }, resolveOptions, toggle)
    // 读取状态期间再次按下：这次按下取消待打开，而不是叠出第二个窗口。
    expect(await showApplicationMenu(parent, { x: 0, y: 0 }, vi.fn(async () => menuOptions), toggle)).toBe('dismissed')
    release(menuOptions)
    expect(await opening).toBe('dismissed')
    expect(resolveOptions).toHaveBeenCalledTimes(1)
    expect(toggle.activeWindow()).toBeNull()
  })

  it('swallows the click that already closed the menu by blur', async () => {
    const parent = fakeWindow()
    const toggle = new MenuToggle({ now: () => 1000 })
    const resolveOptions = vi.fn(async () => menuOptions)

    expect(await showApplicationMenu(parent, { x: 0, y: 0 }, resolveOptions, toggle)).toBe('opened')
    // 按下按钮先激活父窗口，菜单随之失焦关闭，同一按下的 click 后才到达。
    toggle.close('blur')
    expect(await showApplicationMenu(parent, { x: 0, y: 0 }, resolveOptions, toggle)).toBe('dismissed')
    expect(resolveOptions).toHaveBeenCalledTimes(1)
  })
})

describe('applicationMenuHeight', () => {
  it('is unaffected by the toggle state machine', () => {
    expect(applicationMenuHeight(true, false)).toBe(245)
    expect(applicationMenuHeight(false, true)).toBe(202)
  })
})
