const menuApi = window.desktopMenu
const query = new URLSearchParams(window.location.search)
const remoteMode = query.get('mode') === 'remote'
const autostartMode = query.get('autostart') === '1'
const SHOW_FALLBACK_MS = 250
const menuItems = () => [...document.querySelectorAll('.menu-item:not([hidden])')]

document.body.classList.toggle('remote-mode', remoteMode)
document.body.classList.toggle('autostart-mode', autostartMode)
document.body.dataset.menuPhase = 'entering'

// 窗口显示之前页面就已经画好了，入场动画必须等到主进程通知“已经显示”再播放，
// 否则动画会在不可见的窗口里跑完、用户只看到最终形态。通知丢失时用定时器兜底，
// 菜单不会停在透明状态。
let revealed = false
let showFallback = 0
const markIdle = () => {
  document.body.dataset.menuPhase = 'idle'
}
const reveal = () => {
  if (revealed) return
  revealed = true
  clearTimeout(showFallback)
  document.body.classList.add('menu-visible')
  // 终态标记用于等待动画收尾（几何断言不能量到缩放中的矩形）。
  // 减少动态效果时没有 animationend，按计算出的时长走同一个定时器。
  const seconds = Number.parseFloat(getComputedStyle(document.body).animationDuration)
  setTimeout(markIdle, Number.isFinite(seconds) ? seconds * 1000 + 60 : 60)
}
showFallback = setTimeout(reveal, SHOW_FALLBACK_MS)
document.body.addEventListener('animationend', (event) => {
  if (event.animationName === 'menu-enter') markIdle()
})
menuApi.onShown?.(reveal)

void menuApi.getState().then((state) => {
  for (const item of document.querySelectorAll('.menu-item[data-menu-action]')) {
    const action = item.dataset.menuAction
    item.classList.toggle('checked', Boolean(action && state.checks?.[action]))
  }
})

for (const item of document.querySelectorAll('[data-menu-action]')) {
  item.addEventListener('click', () => {
    void menuApi.execute(item.dataset.menuAction)
  })
}

window.addEventListener('keydown', (event) => {
  const items = menuItems().filter((item) => getComputedStyle(item).display !== 'none')
  const currentIndex = items.indexOf(document.activeElement)
  let nextIndex = currentIndex

  if (event.key === 'Escape') {
    event.preventDefault()
    void menuApi.dismiss()
    return
  }
  if (event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % items.length
  else if (event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + items.length) % items.length
  else if (event.key === 'Home') nextIndex = 0
  else if (event.key === 'End') nextIndex = items.length - 1
  else return

  event.preventDefault()
  items[nextIndex]?.focus()
})
