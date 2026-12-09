import { describe, expect, it } from 'vitest'
import { cleanupItems, mergeBackup, onThisDay, reconcile } from './logic'
import { defaults } from './store'
import type { MediaItem, Meta } from './types'

const item = (id: string, o: Partial<MediaItem> = {}): MediaItem => ({ id, uri: 'c://' + id, kind: 'image', name: `IMG_${id}.jpg`, mime: 'image/jpeg', date: Date.UTC(2024, 4, 5), width: 4000, height: 3000, size: 1000 + Number(id), duration: 0, bucket: 'Camera', path: 'DCIM/Camera/', ...o })
const meta = (o: Partial<Meta> = {}): Meta => ({ ...defaults, ...o })

describe('reconcile', () => {
  it('records fingerprints, then follows a file to a new id', () => {
    const first = reconcile(meta({ favourites: ['1'] }), [item('1')])!
    expect(first.prints['1']).toBe('IMG_1.jpg|1001')
    const moved = reconcile(first, [item('9', { name: 'IMG_1.jpg', size: 1001 })])!
    expect(moved.favourites).toEqual(['9'])
  })
  it('does not guess between identical candidates', () => {
    const m = meta({ favourites: ['1'], prints: { '1': 'a.jpg|5' } })
    const twin = (id: string) => item(id, { name: 'a.jpg', size: 5 })
    expect(reconcile(m, [twin('7'), twin('8')])).toBeNull()
  })
  it('does nothing when nothing is referenced', () => expect(reconcile(meta(), [item('1')])).toBeNull())
})

describe('mergeBackup', () => {
  const backup = (b: object) => JSON.stringify({ app: 'momento', version: 1, meta: b })
  it('adds without removing', () => {
    const m = meta({ favourites: ['1'], hidden: ['2'], albums: [{ id: 'a', name: 'Goa', items: ['1'] }] })
    const out = mergeBackup(m, backup({ favourites: ['3'], hidden: [], albums: [{ id: 'a', name: 'Goa', items: ['4'] }, { id: 'b', name: 'New', items: [] }], prints: {} }))
    expect(out.favourites.sort()).toEqual(['1', '3'])
    expect(out.hidden).toEqual(['2'])
    expect(out.albums.find((a) => a.id === 'a')!.items.sort()).toEqual(['1', '4'])
    expect(out.albums).toHaveLength(2)
  })
  it('rejects other files', () => {
    expect(() => mergeBackup(meta(), '{"x":1}')).toThrow()
    expect(() => mergeBackup(meta(), 'nope')).toThrow()
    expect(() => mergeBackup(meta(), backup({ favourites: 'x', hidden: [], albums: [] }))).toThrow()
  })
})

describe('memories and cleanup', () => {
  const now = Date.UTC(2026, 4, 5, 12)
  it('finds this day in earlier years only', () => {
    const list = [item('1'), item('2', { date: Date.UTC(2026, 4, 5) }), item('3', { date: Date.UTC(2024, 4, 6) })]
    expect(onThisDay(list, now).map((i) => i.id)).toEqual(['1'])
  })
  it('lists big videos, old screenshots and duplicates', () => {
    const big = item('1', { kind: 'video', size: 80e6 }), small = item('2', { kind: 'video', size: 1e6 })
    expect(cleanupItems([small, big], 'videos').map((i) => i.id)).toEqual(['1'])
    const old = item('3', { bucket: 'Screenshots', path: 'Pictures/Screenshots/', date: now - 40 * 86400000 })
    const fresh = item('4', { bucket: 'Screenshots', path: 'Pictures/Screenshots/', date: now - 86400000 })
    expect(cleanupItems([old, fresh], 'screenshots', now).map((i) => i.id)).toEqual(['3'])
    const a = item('5', { size: 7 }), b = item('6', { size: 7 }), c = item('7', { size: 8 })
    expect(cleanupItems([a, b, c], 'duplicates').map((i) => i.id).sort()).toEqual(['5', '6'])
  })
})
