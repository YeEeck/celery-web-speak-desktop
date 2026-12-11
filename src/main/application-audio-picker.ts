import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, desktopCapturer, ipcMain, type WebContents } from 'electron'
import {
  APPLICATION_AUDIO_PICKER_CHANNELS,
  type ApplicationAudioPickerResult,
  type ApplicationAudioPickerSource,
} from '../shared/application-audio-api.js'
import {
  isSelectableWindowSource,
  mergeMinimizedWindowSources,
  parseWindowSourceId,
} from './application-audio-source.js'
import { classifyVisibility } from './window-visibility.js'
import { describeWindows, enumerateMinimizedWindows } from './window-enumerator.js'
import type { Logger } from './logger.js'

const currentDirectory = path.dirname(fileURLToPath(import.meta.url))

// 同一可执行文件的图标只需取一次；Promise 缓存同时合并并发请求。
const fileIconCache = new Map<string, Promise<string | null>>()

function fileIconDataUrl(executablePath: string | undefined): Promise<string | null> {
  const path = executablePath?.trim()
  if (!path) return Promise.resolve(null)
  const cached = fileIconCache.get(path)
  if (cached) return cached
  const loading = app.getFileIcon(path, { size: 'normal' })
    .then((icon) => (icon.isEmpty() ? null : icon.toDataURL()))
    .catch(() => null)
  fileIconCache.set(path, loading)
  return loading
}

export interface ApplicationAudioSelection {
  hwndDecimal: string
}

interface ActivePicker {
  window: BrowserWindow
  sourceIds: Map<string, string>
  refreshGeneration: number
  resolve(selection: ApplicationAudioSelection | null): void
}

export class ApplicationAudioPicker {
  private active: ActivePicker | null = null

  constructor(private readonly logger: Logger) {
    ipcMain.handle(APPLICATION_AUDIO_PICKER_CHANNELS.getSources, (event) => this.getSources(event.sender))
    ipcMain.handle(APPLICATION_AUDIO_PICKER_CHANNELS.choose, (event, token: unknown) => (
      this.choose(event.sender, token)
    ))
    ipcMain.handle(APPLICATION_AUDIO_PICKER_CHANNELS.cancel, (event) => {
      this.assertSender(event.sender)
      this.complete(null)
    })
  }

  open(parent: BrowserWindow): Promise<ApplicationAudioSelection | null> {
    if (this.active) {
      this.active.window.show()
      this.active.window.focus()
      throw new Error('Application audio picker is already open')
    }

    const window = new BrowserWindow({
      parent,
      modal: true,
      title: '选择应用音频',
      width: 820,
      height: 600,
      minWidth: 640,
      minHeight: 480,
      show: false,
      frame: false,
      backgroundColor: '#17191f',
      webPreferences: {
        preload: path.join(currentDirectory, '..', 'preload', 'application-audio-picker.cjs'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
      },
    })

    // 记录宿主窗口可见性，用于解释「选择器打开时看不到目标窗口」的成因。
    // 这只是一个诊断事实，不参与任何准入或停止判定。
    this.logger.info('application_audio_picker_opened', {
      hostVisibility: classifyVisibility(parent),
    })

    const result = new Promise<ApplicationAudioSelection | null>((resolve) => {
      this.active = { window, sourceIds: new Map(), refreshGeneration: 0, resolve }
    })
    window.once('ready-to-show', () => window.show())
    window.on('closed', () => this.complete(null, false))
    void window.loadFile(path.join(currentDirectory, '..', 'renderer', 'application-audio-picker.html'))
    return result
  }

  close(): void {
    this.complete(null)
  }

  private async getSources(sender: WebContents): Promise<ApplicationAudioPickerResult> {
    const active = this.assertSender(sender)
    const generation = ++active.refreshGeneration
    const [sources, native] = await Promise.all([
      desktopCapturer.getSources({
        types: ['window'],
        fetchWindowIcons: true,
        thumbnailSize: { width: 0, height: 0 },
      }),
      Promise.resolve(enumerateMinimizedWindows()),
    ])
    if (this.active !== active || generation !== active.refreshGeneration) {
      return { sources: [], enumerated: 0 }
    }

    const localWindowSourceIds = localMediaSourceIds()
    const sourceHwnds: string[] = []
    for (const source of sources) {
      const hwnd = parseWindowSourceId(source.id)
      if (hwnd) sourceHwnds.push(hwnd)
    }
    const identityByHwnd = new Map(
      describeWindows(sourceHwnds).map((identity) => [identity.hwndDecimal, identity]),
    )

    const sourceIds = new Map<string, string>()
    const candidates: ApplicationAudioPickerSource[] = []
    let droppedUnparsableId = 0
    let droppedLocalWindow = 0
    let titleEmpty = 0
    for (const source of sources) {
      if (source.name.trim().length === 0) ++titleEmpty

      if (!isSelectableWindowSource({
        id: source.id,
        title: source.name,
      }, localWindowSourceIds)) {
        if (localWindowSourceIds.has(source.id)) ++droppedLocalWindow
        else ++droppedUnparsableId
        continue
      }

      const token = randomUUID()
      sourceIds.set(token, source.id)
      const hwnd = parseWindowSourceId(source.id)
      const identity = hwnd ? identityByHwnd.get(hwnd) : undefined
      candidates.push({
        token,
        title: source.name.trim() || '未命名窗口',
        appName: identity?.appName.trim() || null,
        appIconDataUrl: source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.toDataURL() : null,
      })
    }

    // Chromium 的 WGC 枚举器不返回最小化窗口，原生 EnumWindows 只补这一部分。
    // 合并按 HWND 去重，图标由可执行文件路径单独获取。
    const nativeCandidates = mergeMinimizedWindowSources(
      sources.map((source) => ({
        id: source.id,
        title: source.name,
      })),
      native.windows,
    )
    const nativeIcons = await Promise.all(
      nativeCandidates.map((source) => fileIconDataUrl(source.executablePath)),
    )
    for (const [index, source] of nativeCandidates.entries()) {
      if (!isSelectableWindowSource(source, localWindowSourceIds)) {
        ++droppedUnparsableId
        continue
      }
      const token = randomUUID()
      sourceIds.set(token, source.id)
      candidates.push({
        token,
        title: source.title,
        appName: source.appName?.trim() || null,
        appIconDataUrl: nativeIcons[index] ?? null,
      })
    }
    active.sourceIds = sourceIds

    // 聚合计数，不含窗口标题、HWND、PID 或可执行文件路径。enumerated 只统计
    // Chromium 结果，nativeEnumerated/nativeAdded 说明原生补全的规模与可用性。
    this.logger.info('application_audio_picker_sources', {
      enumerated: sources.length,
      nativeSupported: native.supported,
      nativeEnumerated: native.windows.length,
      nativeAdded: nativeCandidates.length,
      selectable: candidates.length,
      droppedUnparsableId,
      droppedLocalWindow,
      titleEmpty,
      localWindows: localWindowSourceIds.size,
    })
    return { sources: candidates, enumerated: sources.length }
  }

  private choose(sender: WebContents, token: unknown): void {
    const active = this.assertSender(sender)
    if (typeof token !== 'string') throw new Error('Invalid application audio source token')
    const sourceId = active.sourceIds.get(token)
    const hwndDecimal = sourceId ? parseWindowSourceId(sourceId) : null
    if (!hwndDecimal) throw new Error('Application audio source is no longer available')
    this.complete({ hwndDecimal })
  }

  private assertSender(sender: WebContents): ActivePicker {
    if (!this.active || this.active.window.isDestroyed() || sender !== this.active.window.webContents) {
      throw new Error('Application audio picker IPC is only available to the active picker')
    }
    return this.active
  }

  private complete(selection: ApplicationAudioSelection | null, destroy = true): void {
    const active = this.active
    if (!active) return
    this.active = null
    active.sourceIds.clear()
    active.resolve(selection)
    if (destroy && !active.window.isDestroyed()) active.window.destroy()
  }
}

// 自身窗口排除的唯一依据是 media source ID，绝不比较窗口标题：同名窗口会让标题判据
// 误放本应用窗口，或误杀第三方窗口。
//
// BrowserWindow.getAllWindows() 已覆盖含 WebContentsView 的窗口——view 不是独立的
// BrowserWindow，同属宿主窗口，实测宿主 getMediaSourceId() 返回唯一 window: 条目。
// 不要改用 WebContents.getMediaSourceId(dest)：那是 tab 捕获令牌（形如
// "4cVtzSvibBBO+6vMAzpwAQ=="，仅 10 秒有效），与 window: 格式不同源，加进来只会污染集合。
function localMediaSourceIds(): Set<string> {
  const ids = new Set<string>()
  for (const localWindow of BrowserWindow.getAllWindows()) {
    if (localWindow.isDestroyed()) continue
    try {
      ids.add(localWindow.getMediaSourceId())
    } catch {
      // A window can disappear between enumeration and source ID lookup.
    }
  }
  return ids
}

