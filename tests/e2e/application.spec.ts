import { execFileSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test'
import { STARTUP_ENTRY_NAME } from '../../src/shared/startup-entry-api.js'
import { readStartupEntry } from '../../src/main/startup-entry-registry.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

test('首次启动显示可用的服务器配置窗口', async () => {
  const userData = await mkdtemp(path.join(tmpdir(), 'cws-electron-e2e-'))
  const application = await launch(userData)
  try {
    const page = await localWindow(application, 'setup.html')
    await expect(page.getByRole('heading', { name: '连接服务器' })).toBeVisible()
    await expect.poll(async () => (await mainWindowState(application, 'setup.html'))?.visible).toBe(true)
    const setupWindowState = await mainWindowState(application, 'setup.html')
    expect(setupWindowState?.minimized).toBe(false)
    await expect(page.getByLabel('服务器地址')).toBeFocused()
    await expect(page.getByRole('button', { name: '最小化窗口' })).toBeVisible()
    await expect(page.getByRole('button', { name: '最大化窗口' })).toBeVisible()
    await expect(page.getByRole('button', { name: '关闭窗口' })).toBeVisible()
    const controlIconSizes = await page.locator('.window-titlebar-controls .window-control-icon').evaluateAll((icons) => (
      icons.map((icon) => ({ width: icon.clientWidth, height: icon.clientHeight }))
    ))
    expect(controlIconSizes).toEqual([
      { width: 10, height: 10 },
      { width: 10, height: 10 },
      { width: 10, height: 10 },
    ])
    expect(await application.evaluate(({ Menu }) => Menu.getApplicationMenu())).toBeNull()
    await expect(page.getByText('使用完整的 HTTP 或 HTTPS 地址')).toHaveCount(0)
    await expect(page.getByText('桌面客户端将忽略服务器证书错误')).toHaveCount(0)

    const inputAlignment = await page.getByLabel('服务器地址').evaluate((element) => {
      const inputBounds = element.getBoundingClientRect()
      const wrapperBounds = element.parentElement?.getBoundingClientRect()
      return {
        inputCenter: inputBounds.top + inputBounds.height / 2,
        wrapperCenter: wrapperBounds ? wrapperBounds.top + wrapperBounds.height / 2 : 0,
      }
    })
    expect(Math.abs(inputAlignment.inputCenter - inputAlignment.wrapperCenter)).toBeLessThanOrEqual(1)

    await expect(page.locator('.window-titlebar')).toHaveCSS('height', '32px')
    expect(await page.evaluate(() => window.innerHeight)).toBe(420)

    await page.getByRole('button', { name: '打开应用菜单' }).click()
    const menuPage = await localWindow(application, 'menu.html')
    await expectMenuEntranceSettled(menuPage)
    expect(await menuWindowBackground(application)).toBe('#000000')
    await expect(menuPage.getByRole('menuitem', { name: '关于 Celery Web Speak' })).toBeVisible()
    await expect(menuPage.getByRole('menuitem', { name: '切换服务器' })).toHaveCount(0)
    await expectMenuFitsViewport(menuPage)
    expect(await menuPage.locator('.menu-item').first().evaluate((element) => element === document.activeElement)).toBe(false)
    await expect(menuPage.locator('.menu-item').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

    await page.getByLabel('服务器地址').fill('https://voice.example.com/subpath')
    await page.getByRole('button', { name: '验证并进入' }).click()
    await expect(page.getByRole('status')).toContainText('服务器必须部署在 Origin 根路径')

    await page.getByLabel('服务器地址').fill('http://127.0.0.1:1')
    await page.getByRole('button', { name: '验证并进入' }).click()
    await expect(page.getByRole('status')).toContainText('无法连接服务器')
    await expect(page.getByRole('button', { name: '仍然进入' })).toBeVisible()

    await page.screenshot({ path: 'test-results/setup-window.png' })
  } finally {
    await application.close()
  }
})

test('当前 HTTP Origin 是安全上下文并自动取得麦克风', async () => {
  const server = await startMediaServer()
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('test server did not bind to TCP')
  const serverUrl = `http://127.0.0.1:${address.port}`
  const userData = await mkdtemp(path.join(tmpdir(), 'cws-electron-e2e-'))
  await mkdir(userData, { recursive: true })
  await writeFile(path.join(userData, 'config.json'), JSON.stringify({
    version: 1,
    serverUrl,
    window: { width: 1280, height: 800, x: null, y: null, maximized: false },
  }))

  const application = await launch(userData, { CWS_E2E_FAKE_MEDIA: '1' })
  try {
    const page = await localWindow(application, 'shell.html')
    await expect(page.getByRole('button', { name: '打开应用菜单' })).toBeVisible()
    await expect.poll(async () => (await mainWindowState(application, 'shell.html'))?.visible).toBe(true)
    expect((await mainWindowState(application, 'shell.html'))?.minimized).toBe(false)
    const updateButton = page.getByRole('button', { name: '新版本' })
    await expect(updateButton).toBeHidden()

    await application.evaluate(({ dialog, net }) => {
      const updateTestState = { dialogTitles: [] as string[], fetchCalls: 0 }
      Object.assign(globalThis, { updateTestState })
      net.fetch = async () => {
        updateTestState.fetchCalls += 1
        return new Response(JSON.stringify({
          tag_name: 'v9.9.9',
          html_url: 'https://github.com/YeEeck/celery-web-speak-desktop/releases/tag/v9.9.9',
        }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      dialog.showMessageBox = async (...args) => {
        const options = args.length === 2 ? args[1] : args[0]
        updateTestState.dialogTitles.push(options?.title ?? '')
        return { response: 2, checkboxChecked: false }
      }
    })
    expect(await page.evaluate(() => typeof (window as unknown as {
      desktopApplicationAudio?: unknown
    }).desktopApplicationAudio)).toBe('undefined')

    await page.getByRole('button', { name: '打开应用菜单' }).click()
    const menuPage = await localWindow(application, 'menu.html')
    await expectMenuEntranceSettled(menuPage)
    expect(await menuWindowBackground(application)).toBe('#000000')
    await expect(menuPage.getByRole('menuitem', { name: '切换服务器' })).toBeVisible()
    await expect(menuPage.getByRole('menuitem', { name: '重新加载 Ctrl+R' })).toBeVisible()
    await expectMenuFitsViewport(menuPage)
    expect(await menuPage.locator('.menu-item').first().evaluate((element) => element === document.activeElement)).toBe(false)
    await expect(menuPage.locator('.menu-item').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

    // 再次点击「更多」关闭菜单：它不能被重新打开，因此等待一段时间后仍然没有菜单窗口。
    await page.getByRole('button', { name: '打开应用菜单' }).click()
    await expect.poll(() => menuWindowCount(application)).toBe(0)
    await page.waitForTimeout(500)
    expect(await menuWindowCount(application)).toBe(0)

    // 关闭之后仍然可以正常打开，菜单内容照旧。
    await page.getByRole('button', { name: '打开应用菜单' }).click()
    const reopenedMenu = await localWindow(application, 'menu.html')
    await expectMenuEntranceSettled(reopenedMenu)
    await expect(reopenedMenu.getByRole('menuitem', { name: '切换服务器' })).toBeVisible()
    await reopenedMenu.getByRole('menuitem', { name: '检查更新', exact: true }).click()
    await expect.poll(() => menuWindowCount(application)).toBe(0)

    await expect(updateButton).toBeVisible()
    await expect(updateButton).toHaveAttribute('title', 'v9.9.9 可用')
    await expect.poll(() => application.evaluate(() => (
      (globalThis as unknown as { updateTestState: { dialogTitles: string[] } }).updateTestState.dialogTitles
    ))).toEqual(['发现新版本'])

    await updateButton.click()
    await expect.poll(() => application.evaluate(() => (
      (globalThis as unknown as { updateTestState: { dialogTitles: string[]; fetchCalls: number } }).updateTestState
    ))).toEqual({ dialogTitles: ['发现新版本', '发现新版本'], fetchCalls: 1 })

    await application.evaluate(({ dialog }) => {
      dialog.showMessageBox = (...args) => {
        const options = args.length === 2 ? args[1] : args[0]
        const state = (globalThis as unknown as {
          updateTestState: { dialogTitles: string[] }
        }).updateTestState
        state.dialogTitles.push(options?.title ?? '')
        return new Promise(() => undefined)
      }
    })
    await updateButton.dblclick()
    await expect.poll(() => application.evaluate(() => (
      (globalThis as unknown as { updateTestState: { dialogTitles: string[]; fetchCalls: number } }).updateTestState
    ))).toEqual({ dialogTitles: ['发现新版本', '发现新版本', '发现新版本'], fetchCalls: 1 })
    expect(await application.evaluate(({ BrowserWindow }) => (
      BrowserWindow.getAllWindows()[0]?.isMaximized()
    ))).toBe(false)

    await expect.poll(() => remoteText(application, serverUrl, 'h1')).toBe('HTTP voice test')
    const remoteState = await application.evaluate(async ({ webContents }, targetUrl) => {
      const remote = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(targetUrl) && !contents.getURL().endsWith('/overlay.html'))
      if (!remote) throw new Error('remote WebContentsView was not found')
      const windowBridge = await remote.executeJavaScript('typeof window.desktopWindow')
      const applicationAudio = await remote.executeJavaScript(`(async () => {
        const hello = await window.desktopApplicationAudio.hello({ minProtocol: 1, maxProtocol: 1 })
        const snapshot = await window.desktopApplicationAudio.getSnapshot()
        return { hello, snapshot }
      })()`)
      const childBridge = await remote.executeJavaScript(`(() => {
        const frame = document.querySelector('iframe')
        return frame?.contentWindow ? typeof frame.contentWindow.desktopApplicationAudio : null
      })()`)
      const microphone = await remote.executeJavaScript(`(() => {
        const output = document.querySelector('[data-testid="result"]')
        document.querySelector('#open').click()
        return new Promise((resolve, reject) => {
          if (output.textContent) return resolve(output.textContent)
          const observer = new MutationObserver(() => {
            if (!output.textContent) return
            observer.disconnect()
            resolve(output.textContent)
          })
          observer.observe(output, { childList: true, characterData: true, subtree: true })
          setTimeout(() => {
            observer.disconnect()
            reject(new Error('microphone result timed out'))
          }, 8000)
        })
      })()`)
      return { windowBridge, applicationAudio, childBridge, microphone }
    }, serverUrl)
    expect(remoteState.windowBridge).toBe('undefined')
    expect(remoteState.applicationAudio.hello.protocol).toBe(1)
    if (process.platform === 'linux') {
      expect(remoteState.applicationAudio.hello.capabilities).toEqual([])
      expect(remoteState.applicationAudio.snapshot).toMatchObject({
        sessionId: null,
        state: 'idle',
        supported: false,
        error: { code: 'unsupported_platform' },
      })
    }
    expect(remoteState.childBridge).toBe('undefined')
    expect(remoteState.microphone).toBe('secure:true;audio:true')
  } finally {
    await application.close()
    await closeServer(server)
  }
})

test('语音浮层：握手、启停、状态渲染与销毁', async () => {
  const server = await startMediaServer()
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('test server did not bind to TCP')
  const serverUrl = `http://127.0.0.1:${address.port}`
  const userData = await mkdtemp(path.join(tmpdir(), 'cws-electron-e2e-'))
  await mkdir(userData, { recursive: true })
  await writeFile(path.join(userData, 'config.json'), JSON.stringify({
    version: 1,
    serverUrl,
    window: { width: 1280, height: 800, x: null, y: null, maximized: false },
  }))

  const application = await launch(userData)
  try {
    const page = await localWindow(application, 'shell.html')
    await expect(page.getByRole('button', { name: '打开应用菜单' })).toBeVisible()
    await expect.poll(() => remoteText(application, serverUrl, 'h1')).toBe('HTTP voice test')

    const overlayBridgeState = await application.evaluate(async ({ webContents }, input) => {
      const remote = webContents.getAllWebContents().find((contents) => (
        contents.getURL().startsWith(input.url) && !contents.getURL().endsWith('/overlay.html')
      ))
      if (!remote) throw new Error('remote WebContentsView was not found')
      const topBridge = await remote.executeJavaScript(input.hello)
      const childBridge = await remote.executeJavaScript(`(() => {
        const frame = document.querySelector('iframe')
        return frame?.contentWindow ? typeof frame.contentWindow.desktopVoiceOverlay : null
      })()`)
      return { topBridge, childBridge }
    }, {
      url: serverUrl,
      hello: `(async () => {
        const hello = await window.desktopVoiceOverlay.hello({ minProtocol: 1, maxProtocol: 3 })
        await window.desktopVoiceOverlay.setEnabled(true)
        window.desktopVoiceOverlay.pushState({
          channel: { name: '大厅' },
          participants: [
            { identity: 'u1', name: '张三', avatarUrl: null, isLocal: true, speaking: true, microphoneMuted: false, deafened: false },
            { identity: 'u2', name: '李四', avatarUrl: null, isLocal: false, speaking: false, microphoneMuted: true, deafened: false },
            { identity: 'u3', name: '王五', avatarUrl: null, isLocal: false, speaking: false, microphoneMuted: false, deafened: true },
          ],
        })
        return hello
      })()`,
    })
    expect(overlayBridgeState.topBridge).toEqual({ protocol: 3, capabilities: ['voice_overlay'] })
    expect(overlayBridgeState.childBridge).toBe('undefined')
    const overlayPage = await overlayWindow(application, serverUrl)
    await expect(overlayPage.locator('.participant')).toHaveCount(3)
    await expect(overlayPage.getByText('张三（你）')).toBeVisible()
    await expect(overlayPage.getByText('李四')).toBeVisible()
    await expect(overlayPage.getByText('王五')).toBeVisible()
    await expect(overlayPage.locator('.participant.speaking', { hasText: '张三' })).toHaveCount(1)
    await expect(overlayPage.locator('.participant:has-text("李四") .participant-icon:not(.deafened)')).toBeVisible()
    await expect(overlayPage.locator('.participant:has-text("王五") .participant-icon.deafened')).toBeVisible()
    await expect(overlayPage.locator('.participant.speaking', { hasText: '张三' })).toHaveCSS('opacity', '0.8')
    await expect(overlayPage.locator('.participant:has-text("李四")')).toHaveCSS('opacity', '0.4')
    await expect(overlayPage.locator('.participant').first()).toHaveCSS('background-color', 'rgba(17, 18, 20, 0.82)')

    const overlayWindowState = await application.evaluate(({ BrowserWindow, screen }) => {
      const overlay = BrowserWindow.getAllWindows().find((window) => (
        window.webContents.getURL().endsWith('/overlay.html')
      ))
      if (!overlay) return null
      const bounds = overlay.getBounds()
      const workArea = screen.getPrimaryDisplay().workArea
      return {
        alwaysOnTop: overlay.isAlwaysOnTop(),
        bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
        expected: {
          x: workArea.x + Math.round(workArea.width * 0.09) - 140,
          y: workArea.y + Math.round(workArea.height * 0.5) - 54,
        },
      }
    })
    expect(overlayWindowState).toEqual({
      alwaysOnTop: true,
      bounds: { x: expect.any(Number), y: expect.any(Number), width: 280, height: 108 },
      expected: { x: expect.any(Number), y: expect.any(Number) },
    })
    expect(overlayWindowState.bounds.x).toBe(overlayWindowState.expected.x)
    expect(overlayWindowState.bounds.y).toBe(overlayWindowState.expected.y)

    await expect(overlayPage.locator('#config-output')).toContainText('100')

    await remoteEvaluate(application, serverUrl, `window.desktopVoiceOverlay.setConfig({
      scalePercent: 150,
      positionXPercent: 50,
      positionYPercent: 25,
      speakingOpacityPercent: 90,
      silentOpacityPercent: 20,
    })`)
    // 配置经壳层转发到浮层页后才应用 zoom 并上报新尺寸，窗口几何更新是异步的。
    await expect.poll(() => overlayWindowSize(application)).toEqual({ width: 420, height: 162 })
    const overlayScaledState = await application.evaluate(({ BrowserWindow, screen }) => {
      const overlay = BrowserWindow.getAllWindows().find((window) => (
        window.webContents.getURL().endsWith('/overlay.html')
      ))
      if (!overlay) return null
      const bounds = overlay.getBounds()
      const workArea = screen.getPrimaryDisplay().workArea
      return {
        bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
        expected: {
          x: workArea.x + Math.round(workArea.width * 0.5) - 210,
          y: workArea.y + Math.round(workArea.height * 0.25) - 81,
        },
      }
    })
    expect(overlayScaledState).toEqual({
      bounds: { x: expect.any(Number), y: expect.any(Number), width: 420, height: 162 },
      expected: { x: expect.any(Number), y: expect.any(Number) },
    })
    expect(overlayScaledState.bounds.x).toBe(overlayScaledState.expected.x)
    expect(overlayScaledState.bounds.y).toBe(overlayScaledState.expected.y)
    await expect(overlayPage.locator('#config-output')).toContainText('150')

    await remoteEvaluate(application, serverUrl, `window.desktopVoiceOverlay.pushState({
      channel: { name: '大厅' },
      participants: [
        { identity: 'u1', name: '张三', avatarUrl: null, isLocal: true, speaking: false, microphoneMuted: false, deafened: false },
        { identity: 'u2', name: 'alice', avatarUrl: null, isLocal: false, speaking: false, microphoneMuted: true, deafened: false },
      ],
    })`)
    await expect(overlayPage.locator('.participant.speaking')).toHaveCount(0)
    await expect(overlayPage.locator('.participant')).toHaveCount(2)
    await expect(overlayPage.locator('.participant:has-text("alice") .participant-avatar')).toHaveText('A')
    await expect.poll(() => overlayWindowHeight(application)).toBe(108)

    const protocolOneHello = await remoteEvaluate(application, serverUrl, `(async () => {
      const hello = await window.desktopVoiceOverlay.hello({ minProtocol: 1, maxProtocol: 1 })
      return hello
    })()`)
    expect(protocolOneHello).toEqual({ protocol: 1, capabilities: ['voice_overlay'] })
    await expect.poll(() => overlayWindowExists(application)).toBe(false)

    await remoteEvaluate(application, serverUrl, 'window.desktopVoiceOverlay.setEnabled(true)')
    await expect.poll(() => overlayWindowExists(application)).toBe(false)
  } finally {
    await application.close()
    await closeServer(server)
  }
})

test('随系统启动：窗口最小化且不抢焦点，恢复后保持记录尺寸', async () => {
  const server = await startMediaServer()
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('test server did not bind to TCP')
  const serverUrl = `http://127.0.0.1:${address.port}`
  const userData = await mkdtemp(path.join(tmpdir(), 'cws-electron-e2e-'))
  await writeConfig(userData, serverUrl, { width: 1180, height: 760, x: null, y: null, maximized: false })

  const application = await launch(userData, {}, ['--autostart'])
  try {
    await localWindow(application, 'shell.html')
    await expect.poll(async () => (await mainWindowState(application, 'shell.html'))?.minimized).toBe(true)
    const minimized = await mainWindowState(application, 'shell.html')
    expect(minimized).not.toBeNull()
    expect(minimized?.focused).toBe(false)
    expect(minimized?.focusedWindowId).not.toBe(minimized?.id)

    await restoreMainWindow(application, 'shell.html')
    await expect.poll(async () => (await mainWindowState(application, 'shell.html'))?.minimized).toBe(false)
    const restored = await mainWindowState(application, 'shell.html')
    expect(restored?.maximized).toBe(false)
    expect(restored?.bounds.width).toBe(1180)
    expect(restored?.bounds.height).toBe(760)

    // 用户主动「切换服务器」属于用户操作，配置窗口必须恢复正常呈现。
    const page = await localWindow(application, 'shell.html')
    await page.getByRole('button', { name: '打开应用菜单' }).click()
    const menuPage = await localWindow(application, 'menu.html')
    await menuPage.getByRole('menuitem', { name: '切换服务器' }).click()
    await localWindow(application, 'setup.html')
    await expect.poll(async () => (await mainWindowState(application, 'setup.html'))?.visible).toBe(true)
    expect((await mainWindowState(application, 'setup.html'))?.minimized).toBe(false)
  } finally {
    await application.close()
    await closeServer(server)
  }
})

test('随系统启动：上次最大化时恢复后仍最大化且保留记录的普通尺寸', async () => {
  const server = await startMediaServer()
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('test server did not bind to TCP')
  const serverUrl = `http://127.0.0.1:${address.port}`
  const userData = await mkdtemp(path.join(tmpdir(), 'cws-electron-e2e-'))
  await writeConfig(userData, serverUrl, { width: 1200, height: 780, x: null, y: null, maximized: true })

  const application = await launch(userData, {}, ['--autostart'])
  try {
    await localWindow(application, 'shell.html')
    await expect.poll(async () => (await mainWindowState(application, 'shell.html'))?.minimized).toBe(true)

    await restoreMainWindow(application, 'shell.html')
    await expect.poll(async () => (await mainWindowState(application, 'shell.html'))?.minimized).toBe(false)
    const restored = await mainWindowState(application, 'shell.html')
    expect(restored?.maximized).toBe(true)
    if (process.platform === 'win32') {
      // X11/openbox 对尚未映射的窗口 maximize 时会把恢复尺寸记成最大化尺寸；
      // “普通尺寸”只在本功能的真实目标平台 Windows 上断言。
      expect(restored?.normalBounds.width).toBe(1200)
      expect(restored?.normalBounds.height).toBe(780)
    }
  } finally {
    await application.close()
    await closeServer(server)
  }
})

test('随系统启动且服务器不可达：配置窗口同样最小化', async () => {
  const userData = await mkdtemp(path.join(tmpdir(), 'cws-electron-e2e-'))
  await writeConfig(userData, 'http://127.0.0.1:1', { width: 1280, height: 800, x: null, y: null, maximized: false })

  const application = await launch(userData, {}, ['--autostart'])
  try {
    await localWindow(application, 'setup.html')
    await expect.poll(async () => (await mainWindowState(application, 'setup.html'))?.minimized).toBe(true)
    const setupState = await mainWindowState(application, 'setup.html')
    expect(setupState?.focused).toBe(false)
    expect(setupState?.focusedWindowId).not.toBe(setupState?.id)
  } finally {
    await application.close()
  }
})

test('随系统启动：关闭窗口仍然立即退出应用', async () => {
  const server = await startMediaServer()
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('test server did not bind to TCP')
  const serverUrl = `http://127.0.0.1:${address.port}`
  const userData = await mkdtemp(path.join(tmpdir(), 'cws-electron-e2e-'))
  await writeConfig(userData, serverUrl, { width: 1280, height: 800, x: null, y: null, maximized: false })

  const application = await launch(userData, {}, ['--autostart'])
  try {
    const page = await localWindow(application, 'shell.html')
    await expect.poll(async () => (await mainWindowState(application, 'shell.html'))?.minimized).toBe(true)
    await restoreMainWindow(application, 'shell.html')
    await expect.poll(async () => (await mainWindowState(application, 'shell.html'))?.minimized).toBe(false)

    const closed = application.waitForEvent('close')
    await page.getByRole('button', { name: '关闭窗口' }).click()
    await closed
  } finally {
    await application.close().catch(() => undefined)
    await closeServer(server)
  }
})

test('随系统启动：真实 Windows 启动条目写入、读取与删除（仅 Windows 本地）', async () => {
  // CI 的 e2e 只在 Linux runner 上运行，Windows runner 只跑类型检查与单测，
  // 因此本用例在 CI 中恒被跳过；它只用于 Windows 本地验证“写入 → 注册表 → 系统可读”的真实链路，
  // 而不是把未覆盖的链路伪装成已覆盖。
  test.skip(process.platform !== 'win32', '仅在 Windows 本地验证真实启动条目')
  // 本机已有真实启动条目时跳过：不为了一次测试改动开发者自己的设置。
  test.skip(startupEntryExists(), `本机已存在 ${STARTUP_ENTRY_NAME} 启动值，跳过以免覆盖`)

  const userData = await mkdtemp(path.join(tmpdir(), 'cws-electron-e2e-'))
  const application = await launch(userData)
  try {
    const executable = await application.evaluate(({ app }, name) => {
      app.setLoginItemSettings({
        openAtLogin: true,
        name,
        path: app.getPath('exe'),
        args: ['--autostart'],
        enabled: true,
      })
      return app.getPath('exe')
    }, STARTUP_ENTRY_NAME)

    // 读取走生产代码的注册表读取路径（不再用 Electron 的 launchItems）。
    await expect(readStartupEntry(STARTUP_ENTRY_NAME)).resolves.toEqual({
      path: executable,
      args: ['--autostart'],
      enabled: true,
    })
    expect(startupRegistryValue()).toContain('--autostart')

    await application.evaluate(({ app }, name) => {
      app.setLoginItemSettings({ openAtLogin: false, name })
    }, STARTUP_ENTRY_NAME)

    await expect(readStartupEntry(STARTUP_ENTRY_NAME)).resolves.toBeNull()
    expect(startupEntryExists()).toBe(false)
  } finally {
    await application.evaluate(({ app }, name) => {
      app.setLoginItemSettings({ openAtLogin: false, name })
    }, STARTUP_ENTRY_NAME).catch(() => undefined)
    await application.close()
  }
})

async function remoteEvaluate(
  application: ElectronApplication,
  serverUrl: string,
  script: string,
): Promise<unknown> {
  return application.evaluate(async ({ webContents }, input) => {
    const remote = webContents.getAllWebContents().find((contents) => (
      contents.getURL().startsWith(input.url) && !contents.getURL().endsWith('/overlay.html')
    ))
    if (!remote) throw new Error('remote WebContentsView was not found')
    return remote.executeJavaScript(input.script)
  }, { url: serverUrl, script })
}

async function overlayWindowExists(application: ElectronApplication): Promise<boolean> {
  return application.evaluate(({ BrowserWindow }) => (
    BrowserWindow.getAllWindows().some((window) => window.webContents.getURL().endsWith('/overlay.html'))
  ))
}

async function overlayWindowHeight(application: ElectronApplication): Promise<number | null> {
  return application.evaluate(({ BrowserWindow }) => {
    const overlay = BrowserWindow.getAllWindows().find((window) => (
      window.webContents.getURL().endsWith('/overlay.html')
    ))
    return overlay ? overlay.getBounds().height : null
  })
}

async function overlayWindowSize(application: ElectronApplication): Promise<{ width: number; height: number } | null> {
  return application.evaluate(({ BrowserWindow }) => {
    const overlay = BrowserWindow.getAllWindows().find((window) => (
      window.webContents.getURL().endsWith('/overlay.html')
    ))
    if (!overlay) return null
    const bounds = overlay.getBounds()
    return { width: bounds.width, height: bounds.height }
  })
}

async function launch(
  userData: string,
  extraEnv: Record<string, string> = {},
  extraArgs: string[] = [],
): Promise<ElectronApplication> {
  const environment = { ...process.env }
  delete environment.ELECTRON_RUN_AS_NODE
  return electron.launch({
    args: [root, ...extraArgs],
    env: {
      ...environment,
      CWS_USER_DATA_DIR: userData,
      ...extraEnv,
    },
  })
}

interface RecordedWindowState {
  width: number
  height: number
  x: number | null
  y: number | null
  maximized: boolean
}

interface MainWindowState {
  id: number
  minimized: boolean
  visible: boolean
  focused: boolean
  focusedWindowId: number | null
  maximized: boolean
  bounds: { x: number; y: number; width: number; height: number }
  normalBounds: { x: number; y: number; width: number; height: number }
}

/**
 * 等待菜单入场动画收尾并检查终态。
 *
 * 缩放过程中的 rect 偏小，几何断言必须等它落定；终态由渲染层在动画结束后打上
 * `data-menu-phase="idle"`。缩放原点固定在菜单右上角，也就是「更多」按钮下方那一角。
 */
async function expectMenuEntranceSettled(page: Page): Promise<void> {
  const body = page.locator('body')
  await expect(body).toHaveAttribute('data-menu-phase', 'idle')
  await expect(body).toHaveCSS('opacity', '1')
  // 终态表面正好铺满窗口：动画没有残留缩放（计算值可能是 none，也可能是单位矩阵）。
  expect(await body.evaluate((element) => element.getBoundingClientRect().width))
    .toBe(await body.evaluate(() => window.innerWidth))
  expect(await body.evaluate((element) => getComputedStyle(element).transformOrigin.split(' ')[1])).toBe('0px')
  // 缩放淡入确实挂在菜单表面上，并且从缩小态出发：配合锚定在靠按钮的角上，
  // 观感才是“从按钮里长出来”，而不是从自身中心向四周放大。
  expect(await body.evaluate((element) => getComputedStyle(element).animationName)).toBe('menu-enter')
  expect(await body.evaluate((element) => getComputedStyle(element).animationDuration)).toBe('0.14s')
  expect(await body.evaluate((element) => element.getAnimations().flatMap((animation) => (
    animation.effect && 'getKeyframes' in animation.effect
      ? animation.effect.getKeyframes().map((frame) => frame.transform)
      : []
  )))).toEqual(['scale(0.94)', 'none'])
  // 窗口是透明的，页面不铺画布底色：深色表面只由菜单容器绘制，缩放时外缘透出下层。
  // body 一旦带上背景就会被提升成画布背景，这条断言守着那次回退。
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(body).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(page.locator('.application-menu')).toHaveCSS('background-color', 'rgb(17, 18, 20)')
}

/** 菜单窗口的 RGB 底色（Electron 不返回 alpha，透明窗口在这里读作 `#000000`）。 */
async function menuWindowBackground(application: ElectronApplication): Promise<string | null> {
  return application.evaluate(({ BrowserWindow }) => {
    const menu = BrowserWindow.getAllWindows().find((window) => {
      try {
        return new URL(window.webContents.getURL()).pathname.endsWith('/menu.html')
      } catch {
        return false
      }
    })
    return menu ? menu.getBackgroundColor() : null
  })
}

async function expectMenuFitsViewport(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => {
    const items = [...document.querySelectorAll('.menu-item')]
      .filter((item) => getComputedStyle(item).display !== 'none')
    const last = items.at(-1)
    if (!last) throw new Error('menu has no visible items')
    const surface = document.querySelector('.application-menu')
    if (!surface) throw new Error('menu surface was not found')
    const rect = last.getBoundingClientRect()
    const surfaceStyle = getComputedStyle(surface)
    return {
      bottom: rect.bottom,
      viewport: window.innerHeight,
      bottomInset: parseFloat(surfaceStyle.paddingBottom) + parseFloat(surfaceStyle.borderBottomWidth),
    }
  })
  // 最后一项完整可见，且底部只留菜单容器的内边距/边框，没有被裁切或多余空白。
  expect(metrics.bottom).toBeLessThanOrEqual(metrics.viewport)
  expect(metrics.viewport - metrics.bottom).toBeCloseTo(metrics.bottomInset, 0)
}

const STARTUP_RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'

function startupEntryExists(): boolean {
  try {
    execFileSync('reg', ['query', STARTUP_RUN_KEY, '/v', STARTUP_ENTRY_NAME], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function startupRegistryValue(): string {
  return execFileSync('reg', ['query', STARTUP_RUN_KEY, '/v', STARTUP_ENTRY_NAME], { encoding: 'latin1' })
}

async function writeConfig(
  userData: string,
  serverUrl: string,
  windowState: RecordedWindowState,
): Promise<void> {
  await mkdir(userData, { recursive: true })
  await writeFile(path.join(userData, 'config.json'), JSON.stringify({
    version: 1,
    serverUrl,
    window: windowState,
  }))
}

async function mainWindowState(
  application: ElectronApplication,
  documentName: string,
): Promise<MainWindowState | null> {
  return application.evaluate(({ BrowserWindow }, name) => {
    const window = BrowserWindow.getAllWindows().find((candidate) => {
      try {
        return new URL(candidate.webContents.getURL()).pathname.endsWith(`/${name}`)
      } catch {
        return false
      }
    })
    if (!window) return null
    const bounds = window.getBounds()
    const normalBounds = window.getNormalBounds()
    return {
      id: window.id,
      minimized: window.isMinimized(),
      visible: window.isVisible(),
      focused: window.isFocused(),
      focusedWindowId: BrowserWindow.getFocusedWindow()?.id ?? null,
      maximized: window.isMaximized(),
      bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
      normalBounds: {
        x: normalBounds.x,
        y: normalBounds.y,
        width: normalBounds.width,
        height: normalBounds.height,
      },
    }
  }, documentName)
}

async function restoreMainWindow(application: ElectronApplication, documentName: string): Promise<void> {
  await application.evaluate(({ BrowserWindow }, name) => {
    const window = BrowserWindow.getAllWindows().find((candidate) => {
      try {
        return new URL(candidate.webContents.getURL()).pathname.endsWith(`/${name}`)
      } catch {
        return false
      }
    })
    if (!window) throw new Error(`window ${name} was not found`)
    window.restore()
  }, documentName)
}

async function menuWindowCount(application: ElectronApplication): Promise<number> {
  return application.evaluate(({ BrowserWindow }) => (
    BrowserWindow.getAllWindows().filter((window) => {
      try {
        return new URL(window.webContents.getURL()).pathname.endsWith('/menu.html')
      } catch {
        return false
      }
    }).length
  ))
}

async function localWindow(application: ElectronApplication, documentName: string): Promise<Page> {
  let matchedPage: Page | undefined
  await expect.poll(() => {
    matchedPage = application.windows().find((page) => isLocalDocument(page, documentName))
    return matchedPage !== undefined
  }, { message: `等待本地窗口 ${documentName}` }).toBe(true)
  return matchedPage as Page
}

function isLocalDocument(page: Page, documentName: string): boolean {
  try {
    const url = new URL(page.url())
    return url.protocol === 'file:' && path.basename(fileURLToPath(url)) === documentName
  } catch {
    return false
  }
}

async function overlayWindow(application: ElectronApplication, serverUrl: string): Promise<Page> {
  let matchedPage: Page | undefined
  await expect.poll(() => {
    matchedPage = application.windows().find((page) => {
      try {
        return page.url().startsWith(serverUrl) && new URL(page.url()).pathname.endsWith('/overlay.html')
      } catch {
        return false
      }
    })
    return matchedPage !== undefined
  }, { message: '等待浮层窗口' }).toBe(true)
  return matchedPage as Page
}

async function remoteText(application: ElectronApplication, url: string, selector: string): Promise<string | null> {
  return application.evaluate(async ({ webContents }, input) => {
    const remote = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(input.url))
    if (!remote) return null
    return remote.executeJavaScript(`document.querySelector(${JSON.stringify(input.selector)})?.textContent ?? null`)
  }, { url, selector })
}

async function startMediaServer(): Promise<Server> {
  const overlayPage = `<!doctype html>
    <html lang="zh-CN">
      <head>
        <meta charset="utf-8">
        <style>
          #participants { width: 280px; margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; }
          .participant { height: 36px; padding: 4px 8px; box-sizing: border-box; border-radius: 6px; background: rgba(17, 18, 20, 0.82); }
          .participant.speaking { opacity: 0.8; }
          .participant:not(.speaking) { opacity: 0.4; }
          .participant-avatar { display: inline-block; width: 26px; height: 26px; background: #fff; }
          .participant-avatar img { width: 100%; height: 100%; }
        </style>
      </head>
      <body>
        <ul id="participants"></ul>
        <output id="config-output"></output>
        <script>
          const list = document.querySelector('#participants')
          const configOutput = document.querySelector('#config-output')
          function reportContentSize() {
            const rect = list.getBoundingClientRect()
            window.overlayHost.reportContentSize({
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            })
          }
          function renderState(state) {
            const items = state.participants ?? []
            list.replaceChildren(...items.map((participant) => {
              const row = document.createElement('li')
              row.className = 'participant' + (participant.speaking ? ' speaking' : '')
              const avatar = document.createElement('span')
              avatar.className = 'participant-avatar'
              avatar.textContent = participant.avatarUrl
                ? 'img'
                : (Array.from(participant.name.trim())[0]?.toUpperCase() || '?')
              const name = document.createElement('span')
              name.className = 'participant-name'
              name.textContent = participant.name + (participant.isLocal ? '（你）' : '')
              row.append(avatar, name)
              if (participant.deafened) {
                const icon = document.createElement('span')
                icon.className = 'participant-icon deafened'
                icon.textContent = 'D'
                row.append(icon)
              } else if (participant.microphoneMuted) {
                const icon = document.createElement('span')
                icon.className = 'participant-icon'
                icon.textContent = 'M'
                row.append(icon)
              }
              return row
            }))
            reportContentSize()
          }
          function renderConfig(config) {
            configOutput.textContent = JSON.stringify(config)
            list.style.zoom = (config.scalePercent ?? 100) / 100
            reportContentSize()
          }
          window.overlayHost.getState().then((result) => {
            renderState(result.state)
            renderConfig(result.config)
          })
          window.overlayHost.onState(renderState)
          window.overlayHost.onConfig(renderConfig)
        </script>
      </body>
    </html>`
  const server = createServer((request, response) => {
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Permissions-Policy': 'microphone=(self)',
    })
    if (request.url === '/frame') {
      response.end('<!doctype html><html><body><p>child frame</p></body></html>')
      return
    }
    if (request.url === '/overlay.html') {
      response.end(overlayPage)
      return
    }
    response.end(`<!doctype html>
      <html lang="en">
        <body>
          <h1>HTTP voice test</h1>
          <button id="open">Open microphone</button>
          <output data-testid="result"></output>
          <iframe src="/frame" title="child frame"></iframe>
          <script>
            document.querySelector('#open').addEventListener('click', async () => {
              try {
                const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
                document.querySelector('output').textContent = 'secure:' + window.isSecureContext + ';audio:' + (stream.getAudioTracks().length > 0)
                stream.getTracks().forEach((track) => track.stop())
              } catch (error) {
                document.querySelector('output').textContent = error.name + ':' + error.message
              }
            })
          </script>
        </body>
      </html>`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return server
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
}
