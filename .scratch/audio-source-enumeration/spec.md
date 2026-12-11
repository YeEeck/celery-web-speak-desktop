# audio-source-enumeration

窗口最小化时来源枚举与候选过滤的健壮性修复。

上游问题：窗口最小化后，来源选择器难以枚举到该窗口并采集。

方案边界见 [docs/application-audio-design.md](../../docs/application-audio-design.md) 的「本地来源选择器」「过滤」「生命周期判断」章节。

## 问题定义

窗口最小化后无法在选择器中看到并选中该窗口。

设计文档 §生命周期判断 已明确最小化不是停止条件（「`IsIconic(hwnd)` 为 true」时继续），原生层
`SessionMonitor::Poll` 也只在 `IsWindow` 为 false 或目标 PID 退出时停止。因此最小化本身不该中断采集。

真正的问题在候选过滤层：

`src/main/application-audio-picker.ts:101` 的保留条件是

```
source.title.trim().length > 0 || !source.thumbnailEmpty
```

最小化窗口在 Chromium 下拿不到缩略图，于是候选仅靠「标题非空」这一条存活。这使窗口标题变成隐式准入条件，
而缩略图被当作准入信号——它只是渲染产物，渲染失败与「窗口无效」是两件事。

## 已在本机 Electron 43.1.1 实测的结论

这些结论决定方案取舍，实施时不必重走。

- **`getSources` 是唯一可行的枚举来源。** 在 Xvfb 下用真实 Electron 43.1.1 实测：最小化、隐藏、最大化、
  聚焦三种窗口后，`Target.getTargets` 返回**逐字节完全相同**的列表。它枚举的是 Chromium **渲染目标**，
  不是操作系统窗口，因而不是 `getSources` 的超集。**不采用 CDP 枚举。**
- **`Target.targetId` 不是 `WebContents.id`。** 实测应用自身窗口为 `1,2,5`，CDP 返回不透明十六进制 ID。
  CDP 无法识别并排除自身窗口。
- **CDP 的 title 是 DOM 的 `document.title`。** 改 `document.title` 会变，调 `setTitle()` 不变。选择器显示的
  是操作系统窗口标题，两者并非同一字符串；两个同名窗口无法区分。
- **`thumbnailSize: {0,0}` 会产生真正空的缩略图**（实测 `isEmpty() === true`），`screen` 来源的 `appIcon`
  为 `null`。因此用 `thumbnail.isEmpty()` 判断「缩略图缺失」在设计上就是脆弱的。
- **`Browser.getWindowForTarget` 经 Electron `webContents.debugger` 不可用**（`TypeError: Insufficient number of arguments`）。

## 验收标准

1. 一个已最小化、但 HWND 与 PID 仍然有效的窗口，**必然**出现在候选列表里：Electron 43.1.1 的 `desktopCapturer` 不返回最小化窗口，由原生 `EnumWindows` 枚举补全。
2. 缩略图渲染失败不再导致候选被丢弃。
3. 应用自身的窗口仍被排除，且**不依赖窗口标题**。
4. 最小化状态**不**触发任何停止或错误路径。
5. `npm run typecheck`、`npm test` 通过；Linux 行为不变。

## 已确认决策摘要

- 不使用 CDP 作为枚举来源（已实测证伪）。
- 原生窗口枚举只作为 `desktopCapturer` 的补充，用于补全其漏掉的最小化窗口；不替换主枚举路径。不改 WASAPI、`utilityProcess`、PCM 通路。
- 候选准入改为纯结构性判据：source ID 可严格解析 + 不属于本应用。
- 窗口标题**始终**不参与准入或排除判定。
- 缩略图与标题退回为纯展示字段。
- 最小化状态只用于日志与界面标注，**绝不**作为停止条件。
- 加入不含目标身份的聚合诊断计数，供 Windows 实测判定成因归属。

## 平台限制

本机为 Linux/X11，`getSources({types:['window']})` 返回 0 个窗口；无 Wine、无 `makensis`、无 `notepad.exe`。

**Windows 实测只能在 `.github/workflows/release.yml` 的 Windows runner 上完成。**

## 增补（2026-12-11）：Chromium 枚举层缺陷与原生补全

票 01 的过滤修复合并后，在 Windows 本机用 Electron 43.1.1 复跑验证脚本仍然失败：

```text
{"enumerated":10,"minimizedWindowEnumerated":false,"thumbnailEmpty":null,"title":null}
wgc_capture_source.cc:156] CreateForWindow failed with hr: -2147024809
wgc_capturer_win.cc:348] Source is not capturable.
```

这证明最小化窗口在 Chromium 的 WGC 枚举阶段就被排除，没有进入候选过滤层。原「不引入原生窗口枚举 API」的结论不再成立。

补全方案见 [02-minimized-window-native-enumeration.md](issues/02-minimized-window-native-enumeration.md)：在既有原生模块中增加 `enumerateMinimizedWindows()`，主进程懒加载并按 HWND 与 `desktopCapturer` 结果去重后合并进选择器；缩略图沿用「无预览」占位。

## Tickets

1. 01-minimized-window-enumeration.md — 收窄候选判据、最小化状态诊断与选择器反馈
2. 02-minimized-window-native-enumeration.md — 原生枚举补全最小化窗口来源
3. 03-source-app-identity.md — 选择器补充应用身份信息
4. 04-picker-without-thumbnails.md — 来源选择器不再展示缩略图
5. 05-uniform-app-name.md — 所有候选都显示应用名称
