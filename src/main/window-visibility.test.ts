import { describe, expect, it } from 'vitest'
import { classifyVisibility, type VisibilityProbe } from './window-visibility.js'

function probe(minimized: boolean, visible: boolean): VisibilityProbe {
  return { isMinimized: () => minimized, isVisible: () => visible }
}

describe('window visibility classification', () => {
  it('reports a shown, restored window as normal', () => {
    expect(classifyVisibility(probe(false, true))).toBe('normal')
  })

  it('reports a minimized window as minimized even when it is not visible', () => {
    expect(classifyVisibility(probe(true, false))).toBe('minimized')
  })

  it('prefers minimized over hidden when both are true', () => {
    expect(classifyVisibility(probe(true, true))).toBe('minimized')
  })

  it('reports a hidden but not minimized window as hidden', () => {
    expect(classifyVisibility(probe(false, false))).toBe('hidden')
  })

  it.each([null, undefined])('reports a missing window as unknown', (window) => {
    expect(classifyVisibility(window)).toBe('unknown')
  })

  it('reports unknown rather than throwing when the window was destroyed mid-probe', () => {
    const destroyed: VisibilityProbe = {
      isMinimized: () => { throw new Error('Object has been destroyed') },
      isVisible: () => true,
    }
    expect(classifyVisibility(destroyed)).toBe('unknown')
  })

  it('reports unknown when only the visibility check throws', () => {
    const destroyed: VisibilityProbe = {
      isMinimized: () => false,
      isVisible: () => { throw new Error('Object has been destroyed') },
    }
    expect(classifyVisibility(destroyed)).toBe('unknown')
  })
})
