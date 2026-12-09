import { useSyncExternalStore } from 'react'
import { native, isDevice } from './bridge'
import type { Access, MediaItem, Meta } from './types'
import type { VaultEntry } from './bridge'

export const defaults: Meta = {
  favourites: [], albums: [], trash: [], hidden: [], recent: [],
  settings: { theme: 'system', columns: 3, gap: 2, sort: 'newest', grouping: true, favSort: 'newest', biometric: true, groupBy: 'day', reduceEffects: false },
}
type State = { ready: boolean; access: Access; loading: boolean; error: string; items: MediaItem[]; meta: Meta; unlocked: boolean; vault: MediaItem[] }
let state: State = { ready: false, access: 'prompt', loading: true, error: '', items: [], meta: defaults, unlocked: false, vault: [] }
const listeners = new Set<() => void>()
export const getState = () => state
export function setState(patch: Partial<State>) {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l))
export const useStore = <T,>(select: (s: State) => T) => useSyncExternalStore(subscribe, () => select(state))

let db: Promise<IDBDatabase> | undefined
const open = () => (db ??= new Promise((ok, fail) => {
  const r = indexedDB.open('momento', 1)
  r.onupgradeneeded = () => r.result.createObjectStore('kv')
  r.onsuccess = () => ok(r.result)
  r.onerror = () => fail(r.error)
}))
async function loadMeta(): Promise<Meta> {
  const d = await open()
  return new Promise((ok, fail) => {
    const r = d.transaction('kv').objectStore('kv').get('meta')
    r.onsuccess = () => ok({ ...defaults, ...r.result, settings: { ...defaults.settings, ...r.result?.settings } })
    r.onerror = () => fail(r.error)
  })
}
export function update(change: (m: Meta) => Partial<Meta>) {
  const meta = { ...state.meta, ...change(state.meta) }
  setState({ meta })
  open().then((d) => d.transaction('kv', 'readwrite').objectStore('kv').put(meta, 'meta')).catch(() => setState({ error: 'Your change could not be saved.' }))
}

const PAGE = 500
let generation = 0
/** Reads the library in pages, so the first screen appears before a large library is fully indexed. */
export async function refresh() {
  const mine = ++generation
  if (!isDevice) return setState({ access: 'unsupported', loading: false })
  try {
    const { access } = await native.access()
    if (mine !== generation) return
    setState({ access, error: '' })
    if (access !== 'full' && access !== 'partial') return setState({ items: [], loading: false })
    const seen = new Map<string, MediaItem>()
    const first = !state.items.length
    for (let offset = 0; ; offset += PAGE) {
      const { items } = await native.list({ offset, limit: PAGE })
      if (mine !== generation) return
      for (const i of items) seen.set(i.id, i)
      const done = items.length < PAGE
      // The first load shows each page as it lands; a refresh swaps the list once, so nothing jumps.
      if (done || (first && offset % (PAGE * 4) === 0)) setState({ items: [...seen.values()], loading: !done })
      if (done) break
    }
  } catch (e) {
    if (mine === generation) setState({ loading: false, error: e instanceof Error ? e.message : 'Could not read your library.' })
  }
}

export async function boot() {
  const meta = await loadMeta().catch(() => defaults)
  setState({ meta, ready: true })
  await refresh()
  if (isDevice) {
    let timer = 0
    native.addListener('mediaChanged', () => { clearTimeout(timer); timer = window.setTimeout(refresh, 800) })
  }
}

const toggle = (list: string[], ids: string[], on: boolean) => (on ? [...new Set([...list, ...ids])] : list.filter((x) => !ids.includes(x)))
export const setFavourite = (ids: string[], on: boolean) => update((m) => ({ favourites: toggle(m.favourites, ids, on) }))
export const setHidden = (ids: string[], on: boolean) => update((m) => ({ hidden: toggle(m.hidden, ids, on) }))
export const createAlbum = (name: string, items: string[] = []) => {
  const id = 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)
  update((m) => ({ albums: [...m.albums, { id, name: name.trim(), items }] }))
  return id
}
export const editAlbum = (id: string, change: Partial<Meta['albums'][number]>) => update((m) => ({ albums: m.albums.map((a) => (a.id === id ? { ...a, ...change } : a)) }))
export const deleteAlbum = (id: string) => update((m) => ({ albums: m.albums.filter((a) => a.id !== id) }))
export const addToAlbum = (id: string, ids: string[], from?: string) =>
  update((m) => ({ albums: m.albums.map((a) => (a.id === id ? { ...a, items: toggle(a.items, ids, true) } : a.id === from ? { ...a, items: toggle(a.items, ids, false) } : a)) }))
export const removeFromAlbum = (id: string, ids: string[]) =>
  update((m) => ({ albums: m.albums.map((a) => (a.id === id ? { ...a, items: toggle(a.items, ids, false), cover: ids.includes(a.cover ?? '') ? undefined : a.cover } : a)) }))
export const trash = (items: MediaItem[]) =>
  update((m) => ({ trash: [...items.map((i) => ({ id: i.id, name: i.name, at: Date.now() })), ...m.trash.filter((t) => !items.some((i) => i.id === t.id))] }))
export const restore = (ids: string[]) => update((m) => ({ trash: m.trash.filter((t) => !ids.includes(t.id)) }))
/** Forgets everything MOMENTO knew about files Android has removed. */
export function forget(ids: string[]) {
  setState({ items: state.items.filter((i) => !ids.includes(i.id)) })
  update((m) => ({
    trash: m.trash.filter((t) => !ids.includes(t.id)), favourites: toggle(m.favourites, ids, false), hidden: toggle(m.hidden, ids, false),
    albums: m.albums.map((a) => ({ ...a, items: toggle(a.items, ids, false) })),
  }))
}

/** Vault items are addressed as `vault:<id>`, which no MediaStore item can be. */
export const isVault = (item: Pick<MediaItem, 'uri'>) => item.uri.startsWith('vault:')
export const vaultKey = (item: Pick<MediaItem, 'uri'>) => item.uri.slice('vault:'.length)
const fromVault = (e: VaultEntry): MediaItem => ({ id: 'vault:' + e.id, uri: 'vault:' + e.id, kind: e.kind, name: e.name, mime: e.mime, date: e.date, width: e.width, height: e.height, size: e.size, duration: e.duration, bucket: 'Vault', path: '' })
/** Reads the vault's contents. Only called after the person has unlocked; it is emptied again on lock. */
export async function refreshVault() {
  if (!isDevice) return
  try {
    const { items } = await native.vaultList()
    setState({ vault: items.map(fromVault) })
  } catch {
    setState({ error: 'The vault could not be read.' })
  }
}
