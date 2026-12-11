import { useMemo, useState } from 'react'
import { Glass } from '@/glass/Glass'
import { inSmartAlbum, sortItems, type SmartAlbum } from '@/lib/logic'
import { LiquidPlus } from '@/liquid-plus/liquid-plus'
import { createAlbum, useStore } from '@/lib/store'
import type { MediaItem } from '@/lib/types'
import { restoreBackup } from '@/ui/actions'
import { Empty, Prompt } from '@/ui/common'
import { Albums, EyeOff, Storage, Trash } from '@/ui/icons'
import { Thumb } from '@/ui/Thumb'

export type AlbumRef = { type: 'smart'; id: SmartAlbum | 'favourites' } | { type: 'custom'; id: string }
export const SMART: [SmartAlbum | 'favourites', string][] = [['all', 'All Photos'], ['camera', 'Camera'], ['screenshots', 'Screenshots'], ['downloads', 'Downloads'], ['videos', 'Videos'], ['favourites', 'Favourites']]

export function useAlbumItems(library: MediaItem[], ref: AlbumRef | null) {
  const meta = useStore((s) => s.meta)
  return useMemo(() => {
    if (!ref) return []
    let list: MediaItem[]
    if (ref.type === 'custom') {
      const ids = new Set(meta.albums.find((a) => a.id === ref.id)?.items)
      list = library.filter((i) => ids.has(i.id))
    } else if (ref.id === 'favourites') {
      const ids = new Set(meta.favourites)
      list = library.filter((i) => ids.has(i.id))
    } else list = library.filter((i) => inSmartAlbum(i, ref.id as SmartAlbum))
    return sortItems(list, meta.settings.sort)
  }, [library, ref?.type, ref?.id, meta.albums, meta.favourites, meta.settings.sort])
}

function Card({ name, count, cover, onClick }: { name: string; count: number; cover?: MediaItem; onClick: () => void }) {
  return (
    <button data-press="" className="cover relative aspect-[4/5] overflow-hidden rounded-[28px] text-left [translate:var(--dx,0)_var(--dy,0)] transition-[scale,translate] duration-(--time-tap) ease-(--spring-tap)" onClick={onClick}>
      {cover ? <Thumb item={cover} /> : <div className="panel grid size-full place-items-center pb-14 text-muted"><Albums /></div>}
      {/* A caption on its own pane. No backdrop pass: there are many cards. */}
      <span className="caption absolute inset-x-2 bottom-2 flex items-baseline justify-between gap-2 rounded-[20px] px-3.5 py-2.5">
        <span className="truncate text-sm font-semibold">{name}</span>
        <span className="text-xs opacity-80">{count.toLocaleString()}</span>
      </span>
    </button>
  )
}

export function AlbumsScreen({ library, onOpen, onTrash, onHidden, onCleanup }: { library: MediaItem[]; onOpen: (ref: AlbumRef) => void; onTrash: () => void; onHidden: () => void; onCleanup: () => void }) {
  const meta = useStore((s) => s.meta)
  const systemTrash = useStore((s) => s.items.reduce((n, i) => n + (i.trashed ? 1 : 0), 0))
  const [creating, setCreating] = useState(false)
  const newest = useMemo(() => sortItems(library, 'newest'), [library])
  const favs = new Set(meta.favourites)
  // The pill takes the opposite tone to the page, so it stands out from it (black on black would vanish).
  const theme = meta.settings.theme
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  // In the order of the icons in `liquid-plus/shared.tsx`.
  const actions = [() => setCreating(true), restoreBackup, onCleanup, onTrash]
  const byId = new Map(newest.map((i) => [i.id, i]))
  return (
    <div className="scroller h-full overflow-y-auto px-4 pt-[calc(var(--top)+24px)] pb-[calc(110px+var(--bottom))]">
      <h1 className="title">Albums</h1>
      <div className="mt-4 grid grid-cols-2 gap-3 min-[600px]:grid-cols-4">
        {SMART.map(([id, name]) => {
          const list = newest.filter((i) => (id === 'favourites' ? favs.has(i.id) : inSmartAlbum(i, id)))
          return <Card key={id} name={name} count={list.length} cover={list[0]} onClick={() => onOpen({ type: 'smart', id })} />
        })}
      </div>
      <div className="relative mt-8 flex h-14 items-center">
        <h2 className="text-lg font-semibold">My albums</h2>
        {/* Centred, because the pill is wider than the button and would run off the screen from the edge. */}
        <div className="albums-plus"><LiquidPlus tone={dark ? 'light' : 'dark'} onAction={(i) => void actions[i]?.()} /></div>
      </div>
      {meta.albums.length ? (
        <div className="mt-4 grid grid-cols-2 gap-3 min-[600px]:grid-cols-4">
          {meta.albums.map((a) => {
            const present = a.items.filter((i) => byId.has(i))
            return <Card key={a.id} name={a.name} count={present.length} cover={byId.get(a.cover ?? '') ?? byId.get(present[present.length - 1])} onClick={() => onOpen({ type: 'custom', id: a.id })} />
          })}
        </div>
      ) : <Empty icon={<Albums />} title="No albums yet" text="Create one, then long-press photos to add them." />}
      <Glass material="layered" className="mt-8 px-2 py-2">
        <button data-press="" className="menu-item w-full" onClick={onCleanup}><Storage /><span className="flex-1">Free up space</span></button>
        <button data-press="" className="menu-item w-full" onClick={onHidden}><EyeOff /><span className="flex-1">Hidden</span></button>
        <button data-press="" className="menu-item w-full" onClick={onTrash}><Trash /><span className="flex-1">Recently Deleted</span><span className="text-muted">{meta.trash.length + systemTrash || ''}</span></button>
      </Glass>
      <Prompt open={creating} title="New Album" label="Album name" action="Create" onClose={() => setCreating(false)} onSubmit={(name) => { const id = createAlbum(name); setCreating(false); onOpen({ type: 'custom', id }) }} />
    </div>
  )
}
