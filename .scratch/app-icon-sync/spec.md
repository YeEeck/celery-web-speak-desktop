# app-icon-sync

把 Web 仓库最新应用图标同步到桌面仓库，替换旧的「深色底 + 芹菜气泡」图标。

真源：

- Web 仓库 `celery-web-speak` 的 `web/public/favicon.svg`（tag `v0.5.6`，图标提交 `94c5213`，版本提交 `ef8dcf2`）。
- 设计规范见该仓库 `docs/app-icon.md`：品牌绿 `#08D181` 圆角矩形（rx 115）、深黑 `#0E0F12` 对话气泡（整体 -2°、左下厚尾）、深绿 `#05623F` 硬阴影偏移 `(10, 12)`、白色 `c.` 字标；气泡、厚尾与阴影以 `(256, 380)` 为中心放大 1.15 倍，`c.` 字标保持原始尺寸。

## 目标

- `assets/icon-source.svg` 与 `src/renderer/icon.svg` 保持与 Web `v0.5.6` 的 `web/public/favicon.svg` 完全一致（字节级）。
- 用 `npm run icons` 重新生成 `build/icons` 下全部 PNG（16–1024）与 `icon.ico`、`icon.png`。
- `npm run build` 把 `src/renderer/icon.svg` 复制到 `dist/renderer/icon.svg`，标题栏与设置页使用新图标。
- 更新 `docs/architecture.md` 中「首期使用字母 C 品牌图标」的过时说明。

## 非目标

- 不重新设计图标，不改 SVG 图形。
- 不 bump 桌面版本号（保持 `0.2.23`）。
- 不制作安装包、不发布、不推送。

## 验收标准

1. `assets/icon-source.svg`、`src/renderer/icon.svg` 与 `git -C ../celery-web-speak show v0.5.6:web/public/favicon.svg` 的 SHA-256 一致。
2. `build/icons` 含 `16x16`、`32x32`、`48x48`、`64x64`、`128x128`、`256x256`、`512x512`、`1024x1024`、`icon.png`、`icon.ico`，均由新 SVG 生成。
3. `npm run build` 通过，`dist/renderer/icon.svg` 与源文件一致。
4. 视觉检查：各尺寸下品牌绿底、黑色气泡轮廓、白色 `c.` 与厚尾阴影成立；16px 仍可辨认，无裁切、发灰或错位。
5. 工作区干净，仅包含预期的图标资产、生成产物与文档变更。

## 验证记录

（实现后补记）
