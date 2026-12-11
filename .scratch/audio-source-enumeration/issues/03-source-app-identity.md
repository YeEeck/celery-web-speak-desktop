# 03 — 选择器补充应用身份信息

Status: ready-for-agent

## 背景

最小化窗口改由原生枚举补全后，这些候选没有缩略图，也没有应用图标，只剩窗口标题。网易云音乐的窗口标题会随播放歌曲变化（如「Flower of Life - 発熱巫女~ず」），用户无法从候选里判断这是网易云音乐。

原生枚举已经拿到 HWND 与 PID，可以进一步读取进程可执行文件路径和版本资源里的应用名称，为补全候选提供稳定的应用身份。

## 范围

只增强本地选择器的展示信息，不改变来源选择、采集流程或远程协议。

## 方案

### 1. 原生枚举返回应用身份

`EnumeratedWindow` 增加：

- `app_name`：可执行文件版本资源 `FileDescription`，回退 `ProductName`，再回退可执行文件名（不含扩展名）。
- `executable_path`：`QueryFullProcessImageNameW` 取得的完整路径，用于主进程取图标。

拿不到时返回空字符串，不影响窗口仍作为候选。

### 2. 主进程取应用图标

- `ApplicationAudioPicker` 对每个原生补全候选调用 `app.getFileIcon(executablePath, { size: 'normal' })`，转为 data URL 填入 `appIconDataUrl`。
- 按可执行文件路径缓存，同一应用多个窗口只取一次。
- 取图标失败保持 `null`，沿用现有占位样式。

### 3. 选择器展示应用名

- `ApplicationAudioPickerSource` 增加 `appName: string | null`。
- 候选标题下方增加次要行显示应用名；应用名与窗口标题相同则不重复显示。
- 应用图标仍显示在标题左侧，最小化窗口获得真实图标后不再使用灰色占位。

## 不变量

| 项 | 约束 |
| --- | --- |
| 远程页面 | 不新增任何字段 |
| 日志 | 不记录窗口标题、应用名、可执行文件路径、HWND、PID |
| 选择器数据 | 仍只进入本地 picker renderer |
| 失败降级 | 取不到应用名或图标时照常显示窗口标题 |

## 测试

- 单元测试：`mergeMinimizedWindowSources` 保留 `appName` 与 `executablePath`。
- Windows 实机验证：最小化外部应用窗口，候选携带非空 `appName`，且 `app.getFileIcon` 能返回非空图标。
## Comments

- 2026-12-12 实现与实机验证完成。选择器共 19 项，其中 13 项由原生补全；网易云音乐条目的窗口标题仍为歌曲名，但副标题显示 `NetEase Cloud Music`，且应用图标非空。
