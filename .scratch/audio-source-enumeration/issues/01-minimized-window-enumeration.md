# 01 — 收窄候选判据、最小化状态诊断与选择器反馈

Status: ready-for-agent

## 范围

修复窗口最小化时来源选择器静默丢弃候选窗口的问题，并加入足以判定成因归属的诊断数据。

## 已确认的缺陷

`src/main/application-audio-picker.ts:101` 的候选保留条件：

```
source.title.trim().length > 0 || !source.thumbnailEmpty
```

最小化窗口在 Chromium 下拿不到缩略图，候选仅靠「标题非空」存活。后果：

1. 窗口标题变成隐式准入条件——标题为空的最小化窗口被直接丢弃，正是用户报告的现象。
2. 缩略图被当作准入信号——它只是渲染产物，渲染失败与「窗口无效」被混为一谈。

## 改动

### 1. 收紧候选判据 — `src/main/application-audio-source.ts`

改为纯结构性判据：source ID 可严格解析 + 不是本地窗口。`title` 与 `thumbnailEmpty` 保留为展示字段，
不再参与准入。

```ts
export function isSelectableWindowSource(
  source: SourceCandidate,
  localWindowSourceIds: ReadonlySet<string>,
): boolean {
  if (localWindowSourceIds.has(source.id)) return false
  return parseWindowSourceId(source.id) !== null
}
```

有意的取舍：纯结构性判据会放进部分不可采集的窗口。`choose` 之后 worker 会重新解析 HWND 与 PID，
失效时以 `source_unavailable` 稳定失败。宁可让用户看到并得到一个明确错误，也不要静默消失。

### 2. 保证自身窗口排除的可验证性 — `src/main/application-audio-picker.ts`

排除仍走 `localWindowSourceIds`（基于 `getMediaSourceId()`），这条路径正确，不改。

补覆盖缺口：`BrowserWindow.getAllWindows()` 不包含 `WebContentsView`。当前远程页面宿主与壳窗口同属一个
`BrowserWindow`，实现实际够用；但为免将来引入独立渲染宿主时静默漏排，同时收集
`webContents.getAllWebContents()` 的 media source id 作为兜底。**仍不引入任何标题比较。**

### 3. 最小化状态检测 — 新增 `src/main/window-visibility.ts`

```ts
export type WindowVisibility = 'normal' | 'minimized' | 'hidden' | 'unknown'

export function classifyVisibility(window: BrowserWindow | null | undefined): WindowVisibility
```

- 用 `isMinimized()` / `isVisible()`，包在 try/catch 里；窗口可能在调用间隙被销毁，此时返回 `'unknown'`，不抛错。
- **该状态绝不能被用作停止条件**，只用于日志与选择器状态标注。与设计文档 §生命周期判断一致。

### 4. 聚合诊断日志 — `src/main/application-audio-picker.ts`

`ApplicationAudioPicker` 目前没有 logger，注入现有的 `Logger`。每次 `getSources` 后记录不含目标身份的计数：

```
application_audio_picker_sources
  { enumerated, selectable, droppedUnparsableId, droppedLocalWindow, thumbnailEmpty, titleEmpty }
```

这是本次修复的关键诊断产物：`enumerated` 与 `selectable` 的差值可判定成因归属——若 Windows 实测中
`enumerated` 本身就偏小，则成因在 Chromium 枚举层，需另开票据。

**不记录**窗口标题、HWND、PID、可执行文件路径，遵守设计文档 §错误与日志 的禁止清单。

### 5. 选择器界面 — `src/renderer/application-audio-picker.{js,html,css}`

候选为空时细分文案，区分「枚举为空」与「全部被过滤」。缩略图为空时显示明确占位样式
（`createSourceButton` 已有 `.thumbnail` 空 span 分支，扩为占位样式即可）。

## 不变量

| 项 | 变化 |
| --- | --- |
| `APPLICATION_AUDIO_PICKER_CHANNELS` | 不变 |
| `ApplicationAudioPickerSource` | 不变（`thumbnailDataUrl: ''` 继续表示无缩略图） |
| `ApplicationAudioSelection` | 不变 |
| `application-audio-api.ts` 协议版本 | **不变**——不是远程页面可见的协议变更 |
| `isSelectableWindowSource` 语义 | **收窄**：不再因标题/缩略图缺失而拒绝 |
| 新增 `src/main/window-visibility.ts` | 新模块，纯诊断用途 |

HWND 仍以十进制字符串传递，不经 `number`。

## 边界情况

- **窗口在选择后最小化**：`SessionMonitor::Poll` 只依据 `IsWindow` 与 PID 退出判定，无需改动。
- **最小化到托盘**（`IsWindowVisible == false`）：同样不停止，已符合设计文档。
- **枚举期间窗口被销毁**：`getMediaSourceId()` 已有 try/catch；`classifyVisibility` 返回 `'unknown'`。
- **候选全部被过滤**：返回空数组 + 区分成因的界面文案，`choose` 不会被调用。
- **调大 `thumbnailSize` 无效**：最小化窗口不产生像素，方案不依赖它。

## 测试

### 单元测试 — `src/main/application-audio-source.test.ts`

- 标题为空、缩略图为空、ID 合法 → **可选**（核心断言，当前会失败）。
- 本地窗口 media source id → 仍**不可选**（回归保护，确认排除不依赖标题）。
- 非法/无法解析的 source ID → 仍**不可选**。
- 保留既有 HWND 严格解析用例（含 64 位值不做 `number` 转换）。

### 单元测试 — `src/main/window-visibility.test.ts`（新增）

`classifyVisibility` 对 normal / minimized / hidden / 抛错的桩对象返回预期枚举值，抛错时返回 `'unknown'` 而不抛出。

### Windows runner — `.github/workflows/release.yml`

唯一可行的实测处。沿用 `scripts/verify-application-audio-worker.mjs` 的 `app.exit(0|1)` 脚本模式，
保持失败即非零退出。断言：

1. 创建真实窗口后**最小化**，打开来源选择器，断言该窗口**出现在候选列表**中；
   若 Chromium 未枚举出，则断言日志 `enumerated` 计数可解释该现象。
2. 选中并确认采集启动后**不因最小化而停止**。
3. 断言 `application_audio_picker_sources` 日志**不含**窗口标题、HWND、PID。

## 实施顺序

1. 先写失败测试（标题/缩略图为空用例），确认其当前**失败**。
2. 收窄 `isSelectableWindowSource`，测试转绿。
3. 新增 `window-visibility.ts` + 测试。
4. 接入 logger 与聚合诊断日志。
5. 选择器界面文案与缩略图占位。
6. 更新 `docs/application-audio-design.md` §过滤 与 §生命周期判断。
7. Windows runner 断言可留作后续票据，待实测数据回来后决定是否追加原生交叉校验。

## 风险

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 真实成因在 Chromium 枚举层而非过滤层 | 本次修复消除一个真实但非唯一的缺陷 | 预置 `enumerated` 诊断计数判定归属，必要时另开票据 |
| 纯结构性判据放进不可采集窗口 | 用户选中后得到明确错误而非静默消失 | 有意的取舍；worker 重新解析 HWND/PID 并以稳定错误码失败 |
| 诊断日志泄露目标身份 | 违反设计文档隐私边界 | 只记聚合计数；测试断言不含标题/HWND/PID |
| Linux 无法验证 Windows 行为 | 缺陷可能未真正修复 | Windows runner 断言；本机不臆断结果 |
