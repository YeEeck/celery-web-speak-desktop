export interface SourceCandidate {
  id: string
  title: string
  thumbnailEmpty: boolean
  appName?: string
  executablePath?: string
}

export function parseWindowSourceId(sourceId: string): string | null {
  const match = /^window:([1-9][0-9]*):(.+)$/.exec(sourceId)
  return match?.[1] ?? null
}

// 准入只看结构性事实：能否严格解析出 HWND，以及是否属于本应用自身的窗口。
// title 与 thumbnailEmpty 是展示字段——最小化窗口在 Chromium 下拿不到缩略图，
// 窗口标题也可能为空。把它们当作准入信号会静默丢弃这些仍然有效、仍可采集的窗口。
//
// 代价：纯结构性判据会放进部分实际不可采集的窗口。选择之后 worker 会用同一 HWND
// 重新解析 PID 并启动采集，失效时以稳定错误码 source_unavailable 失败。让用户看到
// 一个明确错误，也好过窗口凭空消失。
export function isSelectableWindowSource(
  source: SourceCandidate,
  localWindowSourceIds: ReadonlySet<string>,
): boolean {
  if (localWindowSourceIds.has(source.id)) return false
  return parseWindowSourceId(source.id) !== null
}

export interface NativeWindowCandidate {
  hwndDecimal: string
  title: string
  appName?: string
  executablePath?: string
}

// 原生 EnumWindows 只在 desktopCapturer 漏掉最小化窗口时补位。按解析出的 HWND
// 去重，绝不按标题比较：同名窗口合法存在，标题也可能相同。
export function mergeMinimizedWindowSources(
  electronSources: readonly SourceCandidate[],
  nativeWindows: readonly NativeWindowCandidate[],
): SourceCandidate[] {
  const knownHwnds = new Set<string>()
  for (const source of electronSources) {
    const hwnd = parseWindowSourceId(source.id)
    if (hwnd) knownHwnds.add(hwnd)
  }

  const merged: SourceCandidate[] = []
  for (const window of nativeWindows) {
    const hwnd = window.hwndDecimal
    const title = window.title.trim()
    if (!/^[1-9][0-9]*$/.test(hwnd) || title.length === 0 || knownHwnds.has(hwnd)) continue
    knownHwnds.add(hwnd)
    const appName = window.appName?.trim() ?? ''
    const executablePath = window.executablePath?.trim() ?? ''
    merged.push({
      id: `window:${hwnd}:${title}`,
      title,
      thumbnailEmpty: true,
      ...(appName ? { appName } : {}),
      ...(executablePath ? { executablePath } : {}),
    })
  }
  return merged
}

