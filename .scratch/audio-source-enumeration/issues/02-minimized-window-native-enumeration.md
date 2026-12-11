# 02 — 原生枚举补全最小化窗口来源

Status: ready-for-agent

## 背景

票 01 已把候选准入收窄为结构性判据（source ID 可解析 + 非本应用窗口），并在 Windows 上增加了验证脚本。但本机 Electron 43.1.1 实测表明，最小化窗口根本没有进入 `desktopCapturer.getSources` 的返回集合：

- `node_modules/electron/dist/electron.exe scripts/verify-minimized-source-enumeration.mjs` 退出码 1
- stdout：`{"enumerated":10,"minimizedWindowEnumerated":false,"thumbnailEmpty":null,"title":null}`
- stderr：`wgc_capture_source.cc:156] CreateForWindow failed with hr: -2147024809`、`wgc_capturer_win.cc:348] Source is not capturable.`

Chromium 的 WGC 枚举实现明确只枚举「可捕获」窗口，最小化窗口被排除。这是枚举层缺陷，票 01 的过滤修复无法覆盖。

## 范围

在既有 `application_audio` 原生模块中增加最小化窗口枚举，并把它作为 `desktopCapturer` 的补充来源接入选择器。

不替换 `desktopCapturer`：可见窗口仍由它提供缩略图、应用图标和窗口标题；原生枚举只补上它漏掉的最小化窗口。

## 方案

### 1. 原生导出 `enumerateMinimizedWindows()`

- 使用 `EnumWindows` 遍历顶层窗口，只返回 `IsIconic(hwnd) == true` 的窗口。
- 过滤：非 `IsWindowVisible`、本进程窗口（`GetCurrentProcessId()`）、`WS_EX_TOOLWINDOW`、有 owner 的窗口、DWM cloaked 窗口、无标题窗口。
- 标题使用 `SendMessageTimeoutW(WM_GETTEXT, SMTO_ABORTIFHUNG, 50ms)`，避免目标线程无响应时阻塞主进程。
- 返回 `{ hwndDecimal: string, title: string }[]`；HWND 全程以十进制字符串传递，不转 `number`。

### 2. 主进程封装 `src/main/window-enumerator.ts`

- 懒加载 `dist/native/win32-x64/application_audio.node`。
- 非 Windows 或加载失败时返回空数组；只记录一次聚合告警，不影响 `desktopCapturer` 主路径。

### 3. 选择器合并

- `ApplicationAudioPicker.getSources` 并行获取 Electron 来源与原生最小化窗口。
- 按 `parseWindowSourceId` 解析出的 HWND 去重：`desktopCapturer` 已返回的窗口不再重复加入。
- 原生来源合成 source ID `window:<HWND>:<title>`，缩略图为空，走现有「无预览」占位。
- 本地窗口排除仍由原生层的当前进程过滤兜底，不引入标题比较。

## 不变量

| 项 | 约束 |
| --- | --- |
| 远程可见协议 | 不变 |
| `ApplicationAudioPickerSource` | 不变（`thumbnailDataUrl: ''` 表示无缩略图） |
| 日志 | 不记录窗口标题、HWND、PID、可执行文件路径 |
| `desktopCapturer` | 仍是可见窗口的唯一来源，不替换 |
| 排序 | Electron 来源在前，原生补全来源追加在后 |
| 失败降级 | 原生模块不可用时仅少掉最小化窗口，选择器仍可用 |

## 测试

### 单元测试

- 原生最小化窗口与 `desktopCapturer` 来源按 HWND 去重。
- 同一 HWND 已存在时不得重复添加。
- 合成 source ID 可被 `parseWindowSourceId` 严格解析。
- 非最小化/非法条目不进入补全结果。

### Windows 实机脚本

扩展 `scripts/verify-minimized-source-enumeration.mjs`：

1. 启动另一个 Electron 进程的最小化窗口，断言 `enumerateMinimizedWindows()` 返回该窗口的 HWND。
2. 断言补全后的候选列表包含该 HWND（来源 ID 可解析）。
3. 断言本应用自身的最小化窗口仍被排除，不进入候选。
4. 保留原有 Chromium 枚举诊断输出，便于下次对比 Electron 升级后的行为。

## 风险

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| EnumWindows 列出无关系统窗口 | 选择器出现噪音 | 只保留最小化、有标题、非工具窗口、非 owner、非 cloaked |
| 目标线程无响应导致枚举卡顿 | 主进程卡死 | SendMessageTimeout 50ms |
| 原生模块在主进程加载失败 | 最小化窗口仍不可见 | 降级为仅 `desktopCapturer`，记录一次告警 |
| 用户选择不可采集窗口 | 启动采集失败 | 沿用 `source_unavailable` 稳定错误码 |
## Comments

- 2026-12-11 实现与 Windows 实机验证完成。
  - `npx electron scripts/verify-minimized-source-enumeration.mjs` 退出码 0：`{"chromiumEnumerated":10,"chromiumMinimizedEnumerated":false,"nativeSupported":true,"nativeEnumerated":13,"externalMinimizedEnumerated":true,"mergedCandidateEnumerated":true,"ownWindowExcluded":true}`。
  - 通过远程 bridge 打开真实选择器：Chromium 枚举 9 个来源，原生补全 12 个最小化窗口，候选共 19 个；补全项显示「无预览」占位。
  - 应用自身的最小化窗口由原生层按当前进程过滤，未进入候选。
