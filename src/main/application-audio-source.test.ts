import { describe, expect, it } from 'vitest'
import {
  isSelectableWindowSource,
  mergeMinimizedWindowSources,
  parseWindowSourceId,
} from './application-audio-source.js'

describe('application audio window sources', () => {
  it.each([
    ['window:42:0', '42'],
    ['window:18446744073709551615:7', '18446744073709551615'],
  ])('parses HWND without converting it to a JavaScript number', (sourceId, expected) => {
    expect(parseWindowSourceId(sourceId)).toBe(expected)
  })

  it.each([
    'screen:42:0',
    'window:0:0',
    'window:-1:0',
    'window:01:0',
    'window:1:',
    'window:1.5:0',
    'window: 1:0',
  ])('rejects malformed source ID %s', (sourceId) => {
    expect(parseWindowSourceId(sourceId)).toBeNull()
  })

  it('filters local windows by media source ID rather than title', () => {
    const localIds = new Set(['window:10:0'])
    expect(isSelectableWindowSource({
      id: 'window:10:0',
      title: 'Unrelated title',
      thumbnailEmpty: false,
    }, localIds)).toBe(false)
    expect(isSelectableWindowSource({
      id: 'window:11:0',
      title: 'Celery Web Speak',
      thumbnailEmpty: false,
    }, localIds)).toBe(true)
  })

  // 最小化窗口在 Chromium 下拿不到缩略图。标题与缩略图都是展示字段，不能参与准入，
  // 否则最小化窗口会被静默丢弃——这正是本票据要修复的缺陷。
  it('keeps candidates whose title and thumbnail are both empty', () => {
    expect(isSelectableWindowSource({
      id: 'window:11:0',
      title: '   ',
      thumbnailEmpty: true,
    }, new Set())).toBe(true)
  })

  it('keeps a minimized window that has no thumbnail but a title', () => {
    expect(isSelectableWindowSource({
      id: 'window:12:0',
      title: 'Media Player',
      thumbnailEmpty: true,
    }, new Set())).toBe(true)
  })

  it('keeps a minimized window that has no title but a thumbnail', () => {
    expect(isSelectableWindowSource({
      id: 'window:13:0',
      title: '',
      thumbnailEmpty: false,
    }, new Set())).toBe(true)
  })

  it('still rejects local windows regardless of title and thumbnail', () => {
    expect(isSelectableWindowSource({
      id: 'window:11:0',
      title: '',
      thumbnailEmpty: true,
    }, new Set(['window:11:0']))).toBe(false)
  })

  it('appends native minimized windows missing from desktopCapturer results', () => {
    const merged = mergeMinimizedWindowSources(
      [{ id: 'window:10:0', title: 'Visible', thumbnailEmpty: false }],
      [
        { hwndDecimal: '10', title: 'Visible but minimized' },
        {
          hwndDecimal: '11',
          title: 'Flower of Life - 発熱巫女~ず',
          appName: 'NetEase Cloud Music',
          executablePath: 'C:\\Program Files (x86)\\NetEase\\CloudMusic\\cloudmusic.exe',
        },
      ],
    )
    expect(merged).toHaveLength(1)
    expect(merged[0]).toEqual({
      id: 'window:11:Flower of Life - 発熱巫女~ず',
      title: 'Flower of Life - 発熱巫女~ず',
      thumbnailEmpty: true,
      appName: 'NetEase Cloud Music',
      executablePath: 'C:\\Program Files (x86)\\NetEase\\CloudMusic\\cloudmusic.exe',
    })
    expect(parseWindowSourceId(merged[0]!.id)).toBe('11')
  })

  it('ignores native entries with an invalid HWND or blank title', () => {
    expect(mergeMinimizedWindowSources([], [
      { hwndDecimal: '0', title: 'Zero HWND' },
      { hwndDecimal: '01', title: 'Leading zero' },
      { hwndDecimal: '12', title: '   ' },
    ])).toEqual([])
  })

  it('still rejects sources whose ID cannot be parsed', () => {
    for (const id of ['screen:11:0', 'window:0:0', 'window:01:0', 'window:11:']) {
      expect(isSelectableWindowSource({
        id,
        title: 'Looks Selectable',
        thumbnailEmpty: false,
      }, new Set())).toBe(false)
    }
  })
})

