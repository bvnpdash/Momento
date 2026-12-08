import { describe, expect, it } from 'vitest'
import { inSmartAlbum, layoutRows, searchItems, visibleRange } from './logic'
import type { MediaItem } from './types'

const item = (id: string, over: Partial<MediaItem> = {}): MediaItem => ({ id, uri: id, kind: 'image', name: `IMG_${id}.jpg`, mime: 'image/jpeg', date: new Date(2026, 2, 14, 12).getTime(), width: 1, height: 1, size: 1, duration: 0, bucket: 'Camera', path: 'DCIM/Camera/', ...over })

describe('search', () => {
  const list = [item('1'), item('2', { kind: 'video', name: 'trip.mp4', date: new Date(2025, 11, 2).getTime() })]
  const ids = (q: string, a?: Map<string, string[]>) => searchItems(list, q, a).map((i) => i.id)
  it('matches name, month, year, date, type and album', () => {
    expect(ids('trip')).toEqual(['2'])
    expect(ids('march 2026')).toEqual(['1'])
    expect(ids('2025')).toEqual(['2'])
    expect(ids('2026-03-14')).toEqual(['1'])
    expect(ids('videos')).toEqual(['2'])
    expect(ids('goa', new Map([['1', ['Goa']]]))).toEqual(['1'])
    expect(ids('')).toEqual([])
  })
})
describe('grid layout', () => {
  const many = Array.from({ length: 20000 }, (_, i) => item(String(i), { date: 1.7e12 - i * 3600000 }))
  it('keeps only nearby rows in the window for a large library', () => {
    const { rows } = layoutRows(many, { columns: 3, width: 360, gap: 2, grouping: true })
    expect(rows.flatMap((r) => (r.type === 'tiles' ? r.items : [])).length).toBe(20000)
    const [a, b] = visibleRange(rows, 50000, 51400)
    expect(b - a).toBeLessThan(20)
  })
})
describe('smart albums', () => {
  it('classifies folders', () => {
    expect(inSmartAlbum(item('1'), 'camera')).toBe(true)
    expect(inSmartAlbum(item('1', { path: 'Pictures/Screenshots/', bucket: 'Screenshots' }), 'screenshots')).toBe(true)
    expect(inSmartAlbum(item('1', { path: 'Download/', bucket: 'Download' }), 'downloads')).toBe(true)
  })
})

import { daysLeft, monthLabel } from './logic'
describe('trash expiry and month grouping', () => {
  it('counts down 30 days', () => {
    const now = Date.now()
    expect(daysLeft(now, now)).toBe(30)
    expect(daysLeft(now - 10 * 86400000, now)).toBe(20)
    expect(daysLeft(now - 45 * 86400000, now)).toBe(0)
  })
  it('groups by month', () => {
    const mk = (id: string, t: number) => ({ id, uri: id, kind: 'image' as const, name: id, mime: 'image/jpeg', date: t, width: 1, height: 1, size: 1, duration: 0, bucket: '', path: '' })
    const a = new Date(2026, 4, 3).getTime(), b = new Date(2026, 4, 20).getTime(), c = new Date(2026, 5, 1).getTime()
    const { rows } = layoutRows([mk('1', c), mk('2', b), mk('3', a)], { columns: 3, width: 360, gap: 2, grouping: true, groupBy: 'month' })
    expect(rows.filter((r) => r.type === 'header')).toHaveLength(2)
    expect(monthLabel(a)).toMatch(/May/)
  })
})
