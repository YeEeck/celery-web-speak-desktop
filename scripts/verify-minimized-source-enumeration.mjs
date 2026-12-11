// Windows 实机验证：最小化窗口能够进入选择器候选列表。
//
// Electron 43.1.1 的 desktopCapturer 使用 Chromium WGC 枚举器，最小化窗口
// 在枚举阶段就被排除（CreateForWindow failed / Source is not capturable）。
// 本脚本先确认 Chromium 确实漏掉最小化窗口，再验证原生 EnumWindows 补全：
//   - 其他进程的最小化窗口必须被补进候选；
//   - 本应用自身的最小化窗口必须仍被排除（原生层按当前进程过滤）。
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { app, BrowserWindow, desktopCapturer } from 'electron'
import { mergeMinimizedWindowSources } from '../dist/main/application-audio-source.js'
import { describeWindows, enumerateMinimizedWindows } from '../dist/main/window-enumerator.js'

const ASSERTION_TIMEOUT_MS = 45_000
const EXTERNAL_TITLE = 'CWS External Minimize Probe'

const externalWindowSource = `import { app, BrowserWindow } from 'electron'
app.whenReady().then(async () => {
  const window = new BrowserWindow({
    width: 480,
    height: 360,
    show: true,
    title: '${EXTERNAL_TITLE}',
  })
  await window.loadURL('data:text/html,<title>${EXTERNAL_TITLE}</title><h1>probe</h1>')
  setTimeout(() => window.minimize(), 800)
})
setTimeout(() => app.exit(0), 60_000)
`

let externalChild = null

function stopExternal() {
  if (!externalChild) return
  try {
    externalChild.kill()
  } catch {
    // The child may already be gone.
  }
  externalChild = null
}

function fail(message) {
  stopExternal()
  process.stderr.write(`${message}\n`)
  app.exit(1)
}

function hwndOf(sourceId) {
  return /^window:([1-9][0-9]*):/.exec(sourceId)?.[1] ?? null
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

void app.whenReady().then(async () => {
  const timeout = setTimeout(() => fail('最小化枚举断言超时'), ASSERTION_TIMEOUT_MS)
  try {
    if (process.platform !== 'win32') {
      fail(`该断言只在 Windows 上有效，当前平台为 ${process.platform}`)
      return
    }

    // 本应用自身窗口：用于验证 Chromium 可见枚举的基线，以及原生层的自身排除。
    const target = new BrowserWindow({ show: true, width: 640, height: 480, title: 'CWS Minimize Probe' })
    await target.loadURL('data:text/html,<title>CWS Minimize Probe</title><h1>probe</h1>')
    await delay(1500)

    const targetHwnd = hwndOf(target.getMediaSourceId())
    if (!targetHwnd) {
      fail('目标窗口的 media source ID 无法解析出 HWND')
      return
    }
    const targetIdentity = describeWindows([targetHwnd])[0]

    const listSources = async () => desktopCapturer.getSources({
      types: ['window'],
      fetchWindowIcons: true,
      thumbnailSize: { width: 0, height: 0 },
    })

    const visible = await listSources()
    if (!visible.some((source) => hwndOf(source.id) === targetHwnd)) {
      fail(`窗口在未最小化时未被 Chromium 枚举（共 ${visible.length} 个来源），环境异常`)
      return
    }

    target.minimize()
    await delay(2000)
    if (!target.isMinimized()) fail('目标窗口未能进入最小化状态')

    const chromiumMinimized = await listSources()

    // 另一进程的最小化窗口：必须由原生 EnumWindows 补全。
    const workdir = await mkdtemp(path.join(tmpdir(), 'cws-enum-'))
    const childScript = path.join(workdir, 'external-window.mjs')
    await writeFile(childScript, externalWindowSource, 'utf8')
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    externalChild = spawn(process.execPath, [
      `--user-data-dir=${path.join(workdir, 'user-data')}`,
      childScript,
    ], { env, stdio: 'ignore' })

    let native = enumerateMinimizedWindows()
    let externalNative = native.windows.find((window) => window.title === EXTERNAL_TITLE)
    const startedAt = Date.now()
    while (!externalNative && Date.now() - startedAt < 20_000) {
      await delay(500)
      native = enumerateMinimizedWindows()
      externalNative = native.windows.find((window) => window.title === EXTERNAL_TITLE)
    }

    const merged = mergeMinimizedWindowSources(
      chromiumMinimized.map((source) => ({
        id: source.id,
        title: source.name,
      })),
      native.windows,
    )
    const externalMerged = merged.find((source) => source.title === EXTERNAL_TITLE)
    const ownWindowInNative = native.windows.some((window) => window.hwndDecimal === targetHwnd)
    const ownWindowInMerged = merged.some((source) => hwndOf(source.id) === targetHwnd)

    let externalIconAvailable = false
    if (externalNative?.executablePath) {
      try {
        const icon = await app.getFileIcon(externalNative.executablePath, { size: 'normal' })
        externalIconAvailable = !icon.isEmpty()
      } catch {
        externalIconAvailable = false
      }
    }

    process.stdout.write(`${JSON.stringify({
      chromiumEnumerated: chromiumMinimized.length,
      chromiumMinimizedEnumerated: chromiumMinimized.some((source) => hwndOf(source.id) === targetHwnd),
      nativeSupported: native.supported,
      nativeEnumerated: native.windows.length,
      describedAppName: targetIdentity?.appName || null,
      externalMinimizedEnumerated: Boolean(externalNative),
      externalAppName: externalNative?.appName || null,
      externalIconAvailable,
      mergedCandidateEnumerated: Boolean(externalMerged),
      ownWindowExcluded: !ownWindowInNative && !ownWindowInMerged,
    })}\n`)

    if (!native.supported) {
      fail('原生窗口枚举模块不可用，选择器无法补全最小化窗口')
      return
    }
    if (!targetIdentity?.appName) {
      fail('describeWindows 未返回可见窗口的应用名称')
      return
    }
    if (!externalNative) {
      fail(`原生 EnumWindows 未返回外部最小化窗口。nativeEnumerated=${native.windows.length}`)
      return
    }
    if (!externalMerged) {
      fail('外部最小化窗口未进入合并后的候选列表')
      return
    }
    if (!externalMerged.appName) {
      fail('外部最小化窗口缺少应用名称')
      return
    }
    if (!externalIconAvailable) {
      fail('外部最小化窗口缺少可用的应用图标')
      return
    }
    if (ownWindowInNative || ownWindowInMerged) {
      fail('本应用自身的最小化窗口进入了候选列表，自身排除失效')
      return
    }

    clearTimeout(timeout)
    stopExternal()
    target.destroy()
    app.exit(0)
  } catch (error) {
    clearTimeout(timeout)
    fail(error?.stack ?? String(error))
  }
}).catch((error) => {
  stopExternal()
  process.stderr.write(`${error?.stack ?? error}\n`)
  app.exit(1)
})
