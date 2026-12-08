import { useMemo, useState } from 'react'
import { GlassButton } from '@/components/liquid-glass'
import { inSmartAlbum, sortItems, type SmartAlbum } from '@/lib/logic'
import { createAlbum, useStore } from '@/lib/store'
import type { MediaItem } from '@/lib/types'
import { Empty, Prompt } from '@/ui/common'
import { Albums, EyeOff, Plus, Trash } from '@/ui/icons'
import { Thumb } from '@/ui/Thumb'

export type AlbumRef = { type: 'smart'; id: SmartAlbum | 'favourites' } | { type: 'custom'; id: string }
export const SMART: [SmartAlbum | 'favourites', string][] = [['all', 'All Photos'], ['recent', 'Recently Added'], ['camera', 'Camera'], ['screenshots', 'Screenshots'], ['downloads', 'Downloads'], ['videos', 'Videos'], ['gifs', 'GIFs'], ['large', 'Large Files'], ['edited', 'Edited in MOMENTO'], ['favourites', 'Favourites']]
/** These only appear once they have something in them. */
const OPTIONAL = new Set(['recent', 'gifs', 'large', 'edited'])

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
    <button className="text-left" onClick={onClick}>
      <div className="aspect-square overflow-hidden rounded-xl bg-surface">{cover ? <Thumb item={cover} /> : <div className="grid size-full place-items-center text-muted"><Albums /></div>}</div>
      <div className="mt-2 truncate text-sm font-medium">{name}</div>
      <div className="text-xs text-muted">{count.toLocaleString()}</div>
    </button>
  )
}

export function AlbumsScreen({ library, onOpen, onTrash, onHidden }: { library: MediaItem[]; onOpen: (ref: AlbumRef) => void; onTrash: () => void; onHidden: () => void }) {
  const meta = useStore((s) => s.meta)
  const [creating, setCreating] = useState(false)
  const newest = useMemo(() => sortItems(library, 'newest'), [library])
  const favs = new Set(meta.favourites)
  const byId = new Map(newest.map((i) => [i.id, i]))
  return (
    <div className="scroller h-full overflow-y-auto px-4 pt-[calc(var(--top)+16px)] pb-[calc(110px+var(--bottom))]">
      <h1 className="title">Albums</h1>
      <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-5 min-[600px]:grid-cols-4">
        {SMART.map(([id, name]) => {
          const list = newest.filter((i) => (id === 'favourites' ? favs.has(i.id) : inSmartAlbum(i, id)))
          if (OPTIONAL.has(id) && !list.length) return null
          return <Card key={id} name={name} count={list.length} cover={list[0]} onClick={() => onOpen({ type: 'smart', id })} />
        })}
      </div>
      <div className="mt-8 flex items-center justify-between">
        <h2 className="text-lg font-semibold">My albums</h2>
        <GlassButton material="tinted" className="bg-surface text-fg" icon={<Plus />} iconPosition="start" onClick={() => setCreating(true)}>New</GlassButton>
      </div>
      {meta.albums.length ? (
        <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-5 min-[600px]:grid-cols-4">
          {meta.albums.map((a) => {
            const present = a.items.filter((i) => byId.has(i))
            return <Card key={a.id} name={a.name} count={present.length} cover={byId.get(a.cover ?? '') ?? byId.get(present[present.length - 1])} onClick={() => onOpen({ type: 'custom', id: a.id })} />
          })}
        </div>
      ) : <Empty icon={<Albums />} title="No albums yet" text="Create one, then long-press photos to add them." />}
      <div className="mt-8">
        <button className="row gap-3" onClick={onHidden}><EyeOff /> Hidden</button>
        <button className="row gap-3" onClick={onTrash}><Trash /> Recently Deleted <span className="ml-auto text-muted">{meta.trash.length || ''}</span></button>
      </div>
      <Prompt open={creating} title="New Album" label="Album name" action="Create" onClose={() => setCreating(false)} onSubmit={(name) => { const id = createAlbum(name); setCreating(false); onOpen({ type: 'custom', id }) }} />
    </div>
  )
}
