import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const currentDirectory = path.dirname(fileURLToPath(import.meta.url))

export interface NativeWindowSource {
  hwndDecimal: string
  title: string
  appName: string
  executablePath: string
}

export interface NativeWindowIdentity {
  hwndDecimal: string
  appName: string
  executablePath: string
}

export interface NativeWindowEnumeration {
  supported: boolean
  windows: NativeWindowSource[]
}

interface NativeWindowModule {
  enumerateMinimizedWindows?: () => unknown
  describeWindows?: (hwndDecimals: string[]) => unknown
}

let loaded = false
let nativeModule: NativeWindowModule | null = null

// Chromium 的 WGC 枚举器不返回最小化窗口，desktopCapturer 因此永远漏掉它们。
// 这里懒加载既有原生模块做补充枚举；模块不可用时安静降级，主枚举路径不受影响。
export function enumerateMinimizedWindows(): NativeWindowEnumeration {
  const enumerate = loadNativeModule()?.enumerateMinimizedWindows
  if (typeof enumerate !== 'function') return { supported: false, windows: [] }
  try {
    return { supported: true, windows: normalizeWindows(enumerate()) }
  } catch {
    return { supported: false, windows: [] }
  }
}

// 可见窗口来自 desktopCapturer，只有 HWND 没有应用名；批量补一次进程身份。
export function describeWindows(hwndDecimals: readonly string[]): NativeWindowIdentity[] {
  const describe = loadNativeModule()?.describeWindows
  if (typeof describe !== 'function') return []
  try {
    return normalizeIdentities(describe([...hwndDecimals]))
  } catch {
    return []
  }
}

function loadNativeModule(): NativeWindowModule | null {
  if (loaded) return nativeModule
  loaded = true
  if (process.platform !== 'win32' || process.arch !== 'x64') return null
  try {
    const nativePath = path.join(
      currentDirectory,
      '..',
      'native',
      'win32-x64',
      'application_audio.node',
    )
    nativeModule = createRequire(import.meta.url)(nativePath) as NativeWindowModule
  } catch {
    nativeModule = null
  }
  return nativeModule
}

function normalizeWindows(input: unknown): NativeWindowSource[] {
  if (!Array.isArray(input)) return []
  const windows: NativeWindowSource[] = []
  for (const entry of input) {
    if (!entry || typeof entry !== 'object') continue
    const hwnd = (entry as { hwndDecimal?: unknown }).hwndDecimal
    const title = (entry as { title?: unknown }).title
    if (typeof hwnd === 'string' && typeof title === 'string') {
      const appName = (entry as { appName?: unknown }).appName
      const executablePath = (entry as { executablePath?: unknown }).executablePath
      windows.push({
        hwndDecimal: hwnd,
        title,
        appName: typeof appName === 'string' ? appName : '',
        executablePath: typeof executablePath === 'string' ? executablePath : '',
      })
    }
  }
  return windows
}

function normalizeIdentities(input: unknown): NativeWindowIdentity[] {
  if (!Array.isArray(input)) return []
  const identities: NativeWindowIdentity[] = []
  for (const entry of input) {
    if (!entry || typeof entry !== 'object') continue
    const hwnd = (entry as { hwndDecimal?: unknown }).hwndDecimal
    if (typeof hwnd !== 'string') continue
    const appName = (entry as { appName?: unknown }).appName
    const executablePath = (entry as { executablePath?: unknown }).executablePath
    identities.push({
      hwndDecimal: hwnd,
      appName: typeof appName === 'string' ? appName : '',
      executablePath: typeof executablePath === 'string' ? executablePath : '',
    })
  }
  return identities
}
