# 05 — 所有候选都显示应用名称

Status: ready-for-agent

## 背景

当前应用名称来自原生最小化窗口枚举的附加值，因此只有最小化窗口卡片显示副标题；`desktopCapturer` 返回的可见窗口没有 `appName`，同一选择器里出现「有的有副标题、有的没有」的不一致。

窗口标题不足以稳定辨识应用（播放器标题会随歌曲变化），所有来源都应有统一的应用身份。

## 方案

### 1. 原生批量窗口身份查询

新增原生导出 `describeWindows(hwndDecimals: string[])`：

- 严格解析十进制 HWND，`IsWindow` 校验后读取 PID。
- 复用现有 `ProcessImagePath` / `ApplicationName`（FileDescription → ProductName → 文件名）读取应用名与可执行文件路径。
- 返回 `{ hwndDecimal, appName, executablePath }[]`，无法解析的 HWND 跳过。

### 2. 主进程补全所有候选的应用名

- 从 `desktopCapturer` 返回的 source ID 解析 HWND，调用一次 `describeWindows()` 批量查询。
- 所有候选统一写入 `appName`；原生补全项继续使用自身枚举结果，不重复查询。
- 应用图标保持现状：Electron 来源优先使用 `appIcon`，原生补全项用可执行文件图标。

## 不变量

| 项 | 约束 |
| --- | --- |
| 远程协议 | 不变 |
| 选择器 API | `appName` 字段已存在，不新增字段 |
| 日志 | 不记录应用名、路径、HWND、PID |
| 失败降级 | 查不到应用名时 `appName` 为 `null`，卡片仍显示标题与图标 |

## 测试

- Windows 实机验证：对可见的外部窗口调用 `describeWindows()`，应用名非空。
- 真实选择器检查：可见窗口与最小化窗口的卡片都应显示副标题（应用版本资源缺失时除外）。
## Comments

- 2026-12-12 实现与实机验证完成。选择器 19 项中 16 项显示副标题；QQ、PixPin、Clash Party 因应用名与窗口标题相同，按设计不重复显示。
