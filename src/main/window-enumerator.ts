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

export interface NativeWindowEnumeration {
  supported: boolean
  windows: NativeWindowSource[]
}

interface NativeWindowModule {
  enumerateMinimizedWindows?: () => unknown
}

let loaded = false
let enumerate: (() => unknown) | null = null

// Chromium 的 WGC 枚举器不返回最小化窗口，desktopCapturer 因此永远漏掉它们。
// 这里懒加载既有原生模块做补充枚举；模块不可用时安静降级，主枚举路径不受影响。
export function enumerateMinimizedWindows(): NativeWindowEnumeration {
  const nativeEnumerate = loadEnumerator()
  if (!nativeEnumerate) return { supported: false, windows: [] }
  try {
    return { supported: true, windows: normalize(nativeEnumerate()) }
  } catch {
    return { supported: false, windows: [] }
  }
}

function loadEnumerator(): (() => unknown) | null {
  if (loaded) return enumerate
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
    const native = createRequire(import.meta.url)(nativePath) as NativeWindowModule
    if (typeof native.enumerateMinimizedWindows === 'function') {
      enumerate = native.enumerateMinimizedWindows.bind(native)
    }
  } catch {
    enumerate = null
  }
  return enumerate
}

function normalize(input: unknown): NativeWindowSource[] {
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
