export type MediaItem = {
  id: string
  uri: string
  kind: 'image' | 'video'
  name: string
  mime: string
  /** ms since epoch: capture time, else the time the file was added. */
  date: number
  /** ms since epoch: when the file reached this phone. Older builds of the list may not send it. */
  added?: number
  width: number
  height: number
  size: number
  duration: number
  /** MediaStore folder name and relative path. */
  bucket: string
  path: string
}
export type Access = 'full' | 'partial' | 'denied' | 'prompt' | 'unsupported'
export type Album = { id: string; name: string; items: string[]; cover?: string }
export type Trashed = { id: string; name: string; at: number }
export type Settings = {
  theme: 'system' | 'light' | 'dark'
  columns: number
  gap: number
  sort: 'newest' | 'oldest'
  grouping: boolean
  favSort: 'newest' | 'oldest'
  biometric: boolean
  groupBy: 'day' | 'month'
  reduceEffects: boolean
}
export type Meta = { favourites: string[]; albums: Album[]; trash: Trashed[]; hidden: string[]; recent: string[]; settings: Settings }
