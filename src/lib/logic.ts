import type { MediaItem } from './types'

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
      if (w === 'gif' || w === 'gifs') return item.mime === 'image/gif'
      if (/^(19|20)\d\d$/.test(w)) return d.getFullYear() === Number(w) || text.includes(w)
      if (/^\d{4}-\d\d(-\d\d)?$/.test(w)) return iso.startsWith(w) || text.includes(w)
      const m = MONTHS.findIndex((name) => w.length >= 3 && name.startsWith(w))
      if (m >= 0 && m === month) return true
      if (/^\d{1,2}$/.test(w) && d.getDate() === Number(w)) return true
      return text.includes(w)
    })
  })
}

export type SmartAlbum = 'all' | 'camera' | 'screenshots' | 'downloads' | 'videos' | 'recent' | 'gifs' | 'large' | 'edited'
export const RECENT_DAYS = 30
export const LARGE_BYTES = 20 * 1024 * 1024
export function inSmartAlbum(item: MediaItem, album: SmartAlbum, now = Date.now()) {
  const p = item.path.toLowerCase()
  switch (album) {
    case 'all': return true
    case 'videos': return item.kind === 'video'
    case 'screenshots': return /(^|\/)screenshots?\//.test(p) || item.bucket.toLowerCase().startsWith('screenshot')
    case 'camera': return /^dcim\/(camera|\d{3}[a-z_]+)\//.test(p) || item.bucket === 'Camera'
    case 'downloads': return /^downloads?\//.test(p) || item.bucket.toLowerCase() === 'download'
    case 'recent': return (item.added ?? item.date) >= now - RECENT_DAYS * 86400000
    case 'gifs': return item.mime === 'image/gif'
    case 'large': return item.size >= LARGE_BYTES
    case 'edited': return /^pictures\/momento\//.test(p)
  }
}

export type SearchFilter = 'photos' | 'videos' | 'favourites' | 'gifs' | 'large' | 'edited' | 'recent'
export const SEARCH_FILTERS: [SearchFilter, string][] = [['photos', 'Photos'], ['videos', 'Videos'], ['favourites', 'Favourites'], ['recent', 'Recently added'], ['gifs', 'GIFs'], ['large', 'Large files'], ['edited', 'Edited']]

/** Keeps only items that pass every active filter. */
export function applyFilters(items: readonly MediaItem[], filters: ReadonlySet<SearchFilter>, favourites: ReadonlySet<string>, now = Date.now()) {
  if (!filters.size) return [...items]
  return items.filter((item) => [...filters].every((f) => {
    if (f === 'photos') return item.kind === 'image'
    if (f === 'videos') return item.kind === 'video'
    if (f === 'favourites') return favourites.has(item.id)
    return inSmartAlbum(item, f, now)
  }))
}

export const formatSize = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`)
export function formatDuration(ms: number) {
  const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60
  return `${h ? h + ':' + String(m).padStart(2, '0') : m}:${String(s % 60).padStart(2, '0')}`
}
