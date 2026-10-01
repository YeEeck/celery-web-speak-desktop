// 窗口可见性分类。仅用于日志与界面标注，**绝不**作为采集停止条件。
//
// 设计文档 §生命周期判断 明确要求最小化不停止采集：
// 「IsIconic(hwnd) 为 true」以及「IsWindowVisible(hwnd) 为 false 但 HWND 与 PID
// 仍有效」都必须继续。原生层 SessionMonitor 只在 IsWindow 为 false 或目标进程退出
// 时停止，本模块不参与该判定，只把状态变成可记录、可解释的事实。

export type WindowVisibility = 'normal' | 'minimized' | 'hidden' | 'unknown'

// 结构化入参而非 Electron 的 BrowserWindow：便于单元测试用桩对象覆盖，
// 也让调用方不必为了记录一个状态而持有完整窗口类型。
export interface VisibilityProbe {
  isMinimized(): boolean
  isVisible(): boolean
}

export function classifyVisibility(window: VisibilityProbe | null | undefined): WindowVisibility {
  if (!window) return 'unknown'
  try {
    // 最小化优先于隐藏：两者同时为真时，最小化是更有信息量的成因。
    if (window.isMinimized()) return 'minimized'
    if (!window.isVisible()) return 'hidden'
    return 'normal'
  } catch {
    // 窗口可能在两次调用之间被销毁；状态未知不应升级为错误。
    return 'unknown'
  }
}
