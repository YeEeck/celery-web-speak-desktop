# 04 — 来源选择器不再展示缩略图

Status: ready-for-agent

## 背景

选择器当前为每个窗口请求 320×180 缩略图并占据卡片大部分面积，但最小化窗口在 Chromium 下没有像素，全部显示「无预览」占位，信息密度低且视觉噪音大。缩略图生成还会显著拖慢 `desktopCapturer.getSources`。

应用图标、窗口标题和应用名称已经足以辨识目标窗口。

## 范围

- 选择器卡片移除缩略图区域，改为单行「应用图标 + 标题 + 应用名称」。
- `desktopCapturer.getSources` 使用 `thumbnailSize: { width: 0, height: 0 }`，不再请求缩略图。
- 删除 `ApplicationAudioPickerSource.thumbnailDataUrl` 与来源候选中的 `thumbnailEmpty`。

不改变来源枚举、过滤、应用音频采集与远程协议。

## 不变量

| 项 | 约束 |
| --- | --- |
| 远程页面 | 不变 |
| 应用图标 | 保留，仍由 Electron 或可执行文件图标提供 |
| 标题与应用名 | 保留 |
| 日志 | 不新增任何身份字段 |

## 测试

- 单元测试更新：候选准入只依赖 source ID 与本地窗口排除，不再出现 thumbnail 字段。
- Windows 实机验证脚本使用 `thumbnailSize: {0,0}` 并断言选择器不渲染 `.thumbnail` 元素。
- `npm run typecheck`、`npm test` 通过。
## Comments

- 2026-12-12 实现与实机验证完成。选择器 19 项，`.thumbnail` / `.thumbnail-placeholder` 元素为 0，应用图标与应用名称保留；首屏从约 4 秒降到约 1.7 秒。
