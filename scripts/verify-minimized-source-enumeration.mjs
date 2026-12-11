// Windows 实机验证：最小化窗口仍能被枚举为可采集来源。
//
// 本机（Linux/X11）无法复现：getSources({types:['window']}) 在该环境返回 0 个窗口，
// 因此该断言只能在 Windows runner 上执行。
//
// 退出码语义与 verify-application-audio-worker.mjs 一致：0 表示断言通过，1 表示失败。
import { app, BrowserWindow, desktopCapturer } from 'electron'

const ASSERTION_TIMEOUT_MS = 20_000

function fail(message) {
  process.stderr.write(`${message}\n`)
  app.exit(1)
}

function sameSource(mediaSourceId, targetSourceId) {
  return mediaSourceId === targetSourceId
}

void app.whenReady().then(async () => {
  const timeout = setTimeout(() => fail('最小化枚举断言超时'), ASSERTION_TIMEOUT_MS)
  try {
    if (process.platform !== 'win32') {
      fail(`该断言只在 Windows 上有效，当前平台为 ${process.platform}`)
      return
    }

    // 目标窗口：一个与采集无关的普通窗口，用于验证最小化后仍可枚举。
    const target = new BrowserWindow({ show: true, width: 640, height: 480, title: 'CWS Minimize Probe' })
    await target.loadURL('data:text/html,<title>CWS Minimize Probe</title><h1>probe</h1>')
    await new Promise((resolve) => setTimeout(resolve, 1500))

    const targetSourceId = target.getMediaSourceId()

    const listSources = async () => desktopCapturer.getSources({
      types: ['window'],
      fetchWindowIcons: true,
      thumbnailSize: { width: 320, height: 180 },
    })

    const visible = await listSources()
    const visibleMatch = visible.find((source) => sameSource(source.id, targetSourceId))
    if (!visibleMatch) {
      fail(`窗口在未最小化时未被枚举（共 ${visible.length} 个来源），环境异常`)
      return
    }

    // 最小化后重新枚举。
    target.minimize()
    await new Promise((resolve) => setTimeout(resolve, 2000))
    if (!target.isMinimized()) fail('目标窗口未能进入最小化状态')

    const minimized = await listSources()
    const minimizedMatch = minimized.find((source) => sameSource(source.id, targetSourceId))

    process.stdout.write(`${JSON.stringify({
      enumerated: minimized.length,
      minimizedWindowEnumerated: Boolean(minimizedMatch),
      thumbnailEmpty: minimizedMatch ? minimizedMatch.thumbnail.isEmpty() : null,
      title: minimizedMatch ? minimizedMatch.name : null,
    })}\n`)

    if (!minimizedMatch) {
      // 这是需要另开票据的关键信号：成因在 Chromium 枚举层，而非候选过滤层。
      fail(`最小化窗口未被 Chromium 枚举：enumerated=${minimized.length}。`
        + '成因在枚举层而非过滤层，需另开票据考虑原生窗口枚举交叉校验。')
      return
    }

    // 本次修复的核心断言：即使缩略图为空，该窗口也必须是候选，不能被过滤掉。
    // 过滤判据只看 source ID 能否严格解析，这里按同一逻辑复现。
    const parsed = /^window:([1-9][0-9]*):(.+)$/.exec(minimizedMatch.id)
    if (!parsed) {
      fail(`最小化窗口的 source ID 无法严格解析：${minimizedMatch.id}`)
      return
    }

    clearTimeout(timeout)
    target.destroy()
    app.exit(0)
  } catch (error) {
    clearTimeout(timeout)
    fail(error?.stack ?? String(error))
  }
}).catch((error) => {
  process.stderr.write(`${error?.stack ?? error}\n`)
  app.exit(1)
})
