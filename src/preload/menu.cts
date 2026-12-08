const { contextBridge, ipcRenderer } = require('electron') as typeof import('electron')

const channels = {
  execute: 'menu:execute',
  dismiss: 'menu:dismiss',
  getState: 'menu:get-state',
  shown: 'menu:shown',
} as const

// 主进程在窗口真正显示之后只通知一次。preload 在页面脚本之前就把它收下，
// 因此页面晚一步注册监听也能立刻拿到，不会退化成兜底定时器（那会让菜单晚出现）。
let shown = false
const shownListeners = new Set<() => void>()
ipcRenderer.on(channels.shown, () => {
  shown = true
  for (const listener of shownListeners) listener()
  shownListeners.clear()
})

contextBridge.exposeInMainWorld('desktopMenu', {
  execute: (action: string) => ipcRenderer.invoke(channels.execute, action),
  dismiss: () => ipcRenderer.invoke(channels.dismiss),
  getState: () => ipcRenderer.invoke(channels.getState),
  // 入场动画必须等到窗口真正显示才开始，否则会在不可见的窗口里跑完。
  onShown: (listener: () => void) => {
    if (shown) {
      listener()
      return () => {}
    }
    shownListeners.add(listener)
    return () => {
      shownListeners.delete(listener)
    }
  },
})
