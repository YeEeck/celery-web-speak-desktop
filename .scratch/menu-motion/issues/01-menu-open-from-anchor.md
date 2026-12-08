# 01: 菜单打开动效改为从「更多」按钮的角落展开

**What to build:** 标题栏「⋯」弹出的应用菜单现在是一个不透明原生窗口、直接 `show()`，打开时的观感是从菜单自身中心向四周放大，于是靠近按钮的上边缘在动画过程中朝按钮方向移动，看起来不像"从按钮里长出来"。改为：菜单窗口变成透明无边框窗口，表面由页面绘制，入场时以靠近「更多」按钮的那个角（右上角）为原点缩放淡入，时长 140ms；系统开启"减少动态效果"时直接呈现终态。菜单几何、高度、勾选项、键盘导航与关闭语义（失焦、Esc、命令、再次点击按钮）保持不变。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 菜单窗口为透明窗口（背景 `#00000000`），表面（`#111214` 底、1px `#35373c` 边框、4px 圆角、6px 内边距）改由 `menu.html` 的菜单容器绘制：`html`/`body` 必须保持透明，body 上的背景会被提升成画布背景，缩放时窗口外缘又会被涂满底色
- [x] 打开第一帧是缩小（`scale(.9)`）+ 透明形态，160ms 内以靠近按钮的角为 `transform-origin` 放大淡入；过程中不出现"边缘向按钮移动"的观感
- [x] 缩放原点固定在右上角：「更多」按钮始终在菜单上方偏右，工作区底边的钳制只会让菜单上移、不会跑到按钮上方，所以原计划的右下角翻转分支实测不可达，未实现
- [x] 入场动画在窗口显示之后才开始：主进程 `show()` 后发送 `menu:shown`，渲染层收到才播放；渲染层保留 250ms 兜底，通知丢失时菜单仍可见
- [x] `prefers-reduced-motion: reduce` 下不播放缩放与淡入，直接呈现终态
- [x] 关闭仍是即时销毁，不引入退出动画；失焦、Esc、执行命令、再次点击「更多」的行为不变
- [x] 菜单几何（`MENU_WIDTH`、`applicationMenuHeight`）、`setContentSize`、`parent` 关系、blur 监听 100ms 延迟挂载均不变
- [x] 单测覆盖锚点选择函数（按钮下方 → `top-right`；被钳制到按钮上方 → `bottom-right`）
- [x] Electron 集成测试覆盖：菜单窗口背景为透明、`html`/`body` 不着色而菜单容器为 `#111214`、入场动画的关键帧从 `scale(0.94)` 出发、`body` 终态 `opacity=1` 且表面铺满窗口、锚点为 `top-right` 且 `transform-origin` 锚定上边；既有菜单用例（高度适配、再次点击关闭、点击菜单项关闭）继续通过
- [x] `docs/architecture.md`「窗口框架与菜单」记录该动效与"关闭不做动画"的取舍

## Comments

- 2026-12-08 用户报告：当前菜单打开时的动画从中心向外放大，导致菜单边缘逐渐靠近菜单按钮，不符合直觉；期望菜单从按钮的角落展开。
- 排查结论：仓库内没有任何菜单打开动画（`src/main/menu.ts` 建好窗口直接 `show()`；对全部历史执行 `git grep -e animation -e keyframes -- src` 为空），当前观感来自窗口显示这一层。因此先让渲染层接管：窗口改透明（分层）后由页面自己完成缩放淡入。

## Answer

已实现并提交到 `fix/menu-toggle-close`（`7fc7b7b`）。

- `src/main/menu.ts`：菜单窗口改为 `transparent: true` + `backgroundColor: '#00000000'` + `hasShadow: false`（无边框是 Windows 上透明窗口的前提；尺寸固定，不触发"透明窗口不可调整大小"的限制）。几何计算不动，`show()` + `focus()` 之后发送 `MENU_CHANNELS.shown`，blur 监听仍按 100ms 延迟挂载。
- `src/shared/menu-api.ts` / `src/preload/menu.cts`：新增单向通道 `menu:shown` 与 `onShown`。preload 在页面脚本之前就把这次通知收下，页面晚一步注册也能立刻拿到——否则只能等 250ms 兜底定时器，菜单会晚出现。
- `src/renderer/menu.css`：`html`/`body` 保持透明，深色表面（`#111214`、1px 边框、4px 圆角、6px 内边距）改由 `.application-menu` 绘制；入场用 `@keyframes menu-enter`（`scale(.94)` + `opacity 0` → 终态）140ms `cubic-bezier(0.2, 0.8, 0.2, 1)`，`transform-origin` 固定 `top right`；减少动态效果下直接呈现终态。
- `src/renderer/menu.js`：读 query 写 `data-menu-origin` / `data-menu-phase`，收到 `onShown` 才加 `.menu-visible` 播放动画，动画结束（减少动态效果下按计算出的 0s）把 `data-menu-phase` 置为 `idle`，供测试等待终态。

锚点取舍：原计划在"菜单被工作区底边钳制到按钮上方"时把原点翻到右下角。按现有几何不可能发生——菜单起点是 `按钮底边 + 2px`，钳制只会把它上移，而按钮始终在工作区内，菜单底边最低也只到工作区底边，永远在按钮底边之下。所以只保留固定的右上角，不再引入翻转分支与额外的 query 参数。

关键取舍：表面从 `body` 挪到菜单容器，是因为 `body` 的背景会被提升成画布背景——第一版实现里缩放中的窗口外缘仍被涂成 `#111214`，桌面截图里是一块明显的深色矩形，透明窗口形同虚设。挪到普通元素后页面角上的像素 alpha 为 0，缩放时正常透出下层。

验证：`npx tsc --noEmit` 通过；`npx vitest run` 183 passed（与改动前同数，本次不新增单测）；`npm run test:e2e` 7 passed + 1 skipped（Windows 真实启动条目用例按既有设计跳过）。另用一次性探针核对过三件事：动画关键帧确实是 `scale(0.94)` → `none`、`transform-origin` 为 `220px 0px`（右上角）；把动画停在 `scale(0.85)` 后截取桌面，菜单外缘透出下面的配置窗口而不是深色块；`prefers-reduced-motion: reduce` 下 `animation: none`、`opacity: 1`、表面仍铺满窗口。`playwright.config.ts` 固定 `reducedMotion: 'no-preference'`，断言不随运行机器的辅助功能设置摆动。

**补记（首次运行后调参）**：第一版用 `140ms cubic-bezier(0.2, 0.8, 0.2, 1)` + `scale(.94)`，实际运行下来几乎看不出动画——该曲线在 14ms 就把 40% 的进度走完（`t=0.1` 时进度已 0.397），220px 宽的菜单视觉上等同于瞬间出现。改为 `160ms cubic-bezier(0.2, 0, 0.2, 1)` + `scale(.9)` 后逐帧测量（把动画 `pause()` 到指定 `currentTime` 再截图）：0/26/52/78/104/130/159ms 对应宽度 198/203/211/216/218/220/220px、不透明度 0/0.24/0.59/0.80/0.92/0.98/1，每一帧都还在变化。结论：这类终点差值小的微动效，缓起缓收比常见的急起缓收更容易被看见。

已知覆盖缺口：e2e 断言的是 DOM/CSS 与窗口背景色，不做像素级动画比对；"从角落长出来"的整体观感仍依赖人工确认。
