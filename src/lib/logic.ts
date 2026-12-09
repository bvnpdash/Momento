import type { Album, MediaItem, Meta } from './types'

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

export function sortItems(items: readonly MediaItem[], order: 'newest' | 'oldest') {
  const d = order === 'newest' ? -1 : 1
  return [...items].sort((a, b) => d * (a.date - b.date) || d * a.id.localeCompare(b.id))
}

export function dayLabel(ms: number, now = Date.now()) {
  const d = new Date(ms)
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86400000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  const sameYear = d.getFullYear() === new Date(now).getFullYear()
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) })
}

export function monthLabel(ms: number, now = Date.now()) {
  const d = new Date(ms)
  const sameYear = d.getFullYear() === new Date(now).getFullYear()
  return d.toLocaleDateString(undefined, { month: 'long', ...(sameYear ? {} : { year: 'numeric' }) })
}

export const TRASH_DAYS = 30
export const daysLeft = (at: number, now = Date.now()) => Math.max(0, TRASH_DAYS - Math.floor((now - at) / 86400000))

export type Row = { type: 'header'; key: string; label: string; ids: string[]; top: number; height: number } | { type: 'tiles'; key: string; items: MediaItem[]; top: number; height: number }

/** Flattens a sorted list into positioned rows, so the grid can render only what is on screen. */
export function layoutRows(items: readonly MediaItem[], o: { columns: number; width: number; gap: number; grouping: boolean; groupBy?: 'day' | 'month' }) {
  const tile = (o.width - o.gap * (o.columns - 1)) / o.columns
  const rows: Row[] = []
  let top = 0
  const groups: MediaItem[][] = []
  let last = ''
  for (const item of items) {
    const d = new Date(item.date)
    const key = o.grouping ? (o.groupBy === 'month' ? `${d.getFullYear()}-${d.getMonth()}` : d.toDateString()) : 'all'
    if (key !== last) { groups.push([]); last = key }
    groups[groups.length - 1].push(item)
  }
  for (const group of groups) {
    if (o.grouping) {
      rows.push({ type: 'header', key: 'h' + group[0].id, label: o.groupBy === 'month' ? monthLabel(group[0].date) : dayLabel(group[0].date), ids: group.map((i) => i.id), top, height: 48 })
      top += 48
    }
    for (let i = 0; i < group.length; i += o.columns) {
      rows.push({ type: 'tiles', key: group[i].id, items: group.slice(i, i + o.columns), top, height: tile + o.gap })
      top += tile + o.gap
    }
  }
  return { rows, height: top, tile }
}

export function visibleRange(rows: readonly Row[], from: number, to: number): [number, number] {
  let lo = 0, hi = rows.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (rows[mid].top + rows[mid].height < from) lo = mid + 1
    else hi = mid
  }
  let end = lo
  while (end < rows.length && rows[end].top <= to) end++
  return [lo, end]
}

/** Every word of the query must match the file name, folder, an album, the date or the media type. */
export function searchItems(items: readonly MediaItem[], query: string, albumsOf: ReadonlyMap<string, string[]> = new Map()) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return items.filter((item) => {
    const d = new Date(item.date)
    const month = d.getMonth()
    const iso = `${d.getFullYear()}-${String(month + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const text = [item.name, item.bucket, ...(albumsOf.get(item.id) ?? [])].join(' ').toLowerCase()
    return words.every((w) => {
      if (/^(photo|photos|image|images)$/.test(w)) return item.kind === 'image'
      if (/^(video|videos)$/.test(w)) return item.kind === 'video'
      if (/^(19|20)\d\d$/.test(w)) return d.getFullYear() === Number(w) || text.includes(w)
      if (/^\d{4}-\d\d(-\d\d)?$/.test(w)) return iso.startsWith(w) || text.includes(w)
      const m = MONTHS.findIndex((name) => w.length >= 3 && name.startsWith(w))
      if (m >= 0 && m === month) return true
      if (/^\d{1,2}$/.test(w) && d.getDate() === Number(w)) return true
      return text.includes(w)
    })
  })
}

export type SmartAlbum = 'all' | 'camera' | 'screenshots' | 'downloads' | 'videos'
export function inSmartAlbum(item: MediaItem, album: SmartAlbum) {
  const p = item.path.toLowerCase()
  switch (album) {
    case 'all': return true
    case 'videos': return item.kind === 'video'
    case 'screenshots': return /(^|\/)screenshots?\//.test(p) || item.bucket.toLowerCase().startsWith('screenshot')
    case 'camera': return /^dcim\/(camera|\d{3}[a-z_]+)\//.test(p) || item.bucket === 'Camera'
    case 'downloads': return /^downloads?\//.test(p) || item.bucket.toLowerCase() === 'download'
  }
}

export const formatSize = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`)
export function formatDuration(ms: number) {
  const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60
  return `${h ? h + ':' + String(m).padStart(2, '0') : m}:${String(s % 60).padStart(2, '0')}`
}

/** Recognises a file again if Android gives it a new id. */
export const fingerprint = (i: MediaItem) => `${i.name}|${i.size}`

const referenced = (m: Meta) => new Set([...m.favourites, ...m.hidden, ...m.trash.map((t) => t.id), ...m.albums.flatMap((a) => a.items)])

/** Moves favourites, albums, Hidden and the delete list onto new ids, and records fingerprints for next time. */
export function reconcile(m: Meta, items: readonly MediaItem[]): Meta | null {
  const used = referenced(m)
  if (!used.size) return null
  const byId = new Map(items.map((i) => [i.id, i]))
  const byPrint = new Map<string, MediaItem[]>()
  for (const i of items) if (!used.has(i.id)) byPrint.set(fingerprint(i), [...(byPrint.get(fingerprint(i)) ?? []), i])
  const moved = new Map<string, string>()
  const prints: Record<string, string> = {}
  for (const id of used) {
    const item = byId.get(id)
    if (item) { prints[id] = fingerprint(item); continue }
    const print = m.prints[id]
    if (!print) continue
    const matches = byPrint.get(print)
    // Two identical candidates: leave it alone rather than guess.
    if (matches?.length === 1) { moved.set(id, matches[0].id); prints[matches[0].id] = print; byPrint.delete(print) }
    else prints[id] = print
  }
  const same = !moved.size && Object.keys(prints).length === Object.keys(m.prints).length && Object.entries(prints).every(([k, v]) => m.prints[k] === v)
  if (same) return null
  const to = (id: string) => moved.get(id) ?? id
  return { ...m, prints, favourites: m.favourites.map(to), hidden: m.hidden.map(to), trash: m.trash.map((t) => ({ ...t, id: to(t.id) })), albums: m.albums.map((a) => ({ ...a, items: a.items.map(to), cover: a.cover && to(a.cover) })) }
}

/** Adds a backup to what is already there. Nothing is removed, so importing can never unhide a photo. */
export function mergeBackup(m: Meta, text: string): Meta {
  const data = JSON.parse(text)
  const b = data?.meta
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')
  if (data?.app !== 'momento' || !b || !strings(b.favourites) || !strings(b.hidden) || !Array.isArray(b.albums) || !b.albums.every((a: Album) => typeof a?.id === 'string' && typeof a.name === 'string' && strings(a.items))) throw new Error('Not a MOMENTO backup')
  const union = (x: string[], y: string[]) => [...new Set([...x, ...y])]
  const albums = new Map(m.albums.map((a) => [a.id, a]))
  for (const a of b.albums as Album[]) albums.set(a.id, { ...a, items: union(albums.get(a.id)?.items ?? [], a.items) })
  return { ...m, favourites: union(m.favourites, b.favourites), hidden: union(m.hidden, b.hidden), albums: [...albums.values()], prints: { ...b.prints, ...m.prints } }
}

export function onThisDay(items: readonly MediaItem[], now = Date.now()) {
  const n = new Date(now)
  return items.filter((i) => { const d = new Date(i.date); return d.getMonth() === n.getMonth() && d.getDate() === n.getDate() && d.getFullYear() < n.getFullYear() })
}

export type CleanupKind = 'videos' | 'screenshots' | 'duplicates'
export function cleanupItems(items: readonly MediaItem[], kind: CleanupKind, now = Date.now()): MediaItem[] {
  if (kind === 'videos') return items.filter((i) => i.kind === 'video' && i.size >= 50e6).sort((a, b) => b.size - a.size)
  if (kind === 'screenshots') return sortItems(items.filter((i) => inSmartAlbum(i, 'screenshots') && now - i.date > 30 * 86400000), 'oldest')
  const groups = new Map<string, MediaItem[]>()
  for (const i of items) { const key = `${i.kind}|${i.size}|${i.width}x${i.height}|${i.duration}`; groups.set(key, [...(groups.get(key) ?? []), i]) }
  return [...groups.values()].filter((g) => g.length > 1).sort((a, b) => b[0].size - a[0].size).flat()
}
