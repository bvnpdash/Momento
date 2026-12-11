import { useState } from 'react'
import { toast } from '@/components/liquid-glass/glass-toast'
import { native } from '@/lib/bridge'
import { addToAlbum, createAlbum, forget, markTrashed, restore, trash, useStore, importBackup } from '@/lib/store'
import type { MediaItem } from '@/lib/types'
import { Prompt, Sheet } from './common'
import { Plus } from './icons'

export const say = (title: string, extra: Record<string, unknown> = {}) => toast({ title, ...extra })

export async function shareItems(items: MediaItem[]) {
  const kinds = new Set(items.map((i) => i.kind))
  await native.share({ uris: items.map((i) => i.uri), mime: kinds.size > 1 ? '*/*' : `${items[0].kind}/*` }).catch(() => say('Could not open the share sheet'))
}

/** Undoable, so no dialog. On Android 11+ this uses Android's own trash; older versions keep MOMENTO's list. */
export async function moveToTrash(items: MediaItem[]) {
  const word = items.length === 1 ? 'Moved to Recently Deleted' : `${items.length} items moved to Recently Deleted`
  const r = await native.trash({ uris: items.map((i) => i.uri), on: true }).catch(() => null)
  if (r?.supported) {
    if (!r.done) return
    markTrashed(items.map((i) => i.id), true)
    say(word, { description: 'Android keeps these for 30 days.', action: { label: 'Undo', onClick: () => restoreItems(items.map((i) => ({ ...i, trashed: true }))) } })
    return
  }
  trash(items)
  say(word, { description: 'Still on your device and visible to other apps.', action: { label: 'Undo', onClick: () => restore(items.map((i) => i.id)) } })
}

export async function restoreItems(items: MediaItem[]) {
  const system = items.filter((i) => i.trashed)
  const own = items.filter((i) => !i.trashed)
  if (own.length) restore(own.map((i) => i.id))
  if (!system.length) return
  const r = await native.trash({ uris: system.map((i) => i.uri), on: false }).catch(() => null)
  if (r?.done) markTrashed(system.map((i) => i.id), false)
  else say('Could not restore')
}

export async function deleteForever(items: MediaItem[]) {
  try {
    const { deleted } = await native.remove({ uris: items.map((i) => i.uri) })
    if (!deleted) return say('Nothing was deleted')
    forget(items.map((i) => i.id))
    say('Permanently deleted')
  } catch {
    say('Android could not delete these files')
  }
}

export function AlbumPicker({ ids, from, dark, onClose }: { ids: string[]; from?: string; dark?: boolean; onClose: (done: boolean) => void }) {
  const albums = useStore((s) => s.meta.albums)
  const [creating, setCreating] = useState(false)
  const done = (name: string) => { say(`${from ? 'Moved' : 'Added'} to ${name}`); onClose(true) }
  return (
    <>
      <Sheet dark={dark} title={from ? 'Move to album' : 'Add to album'} onClose={() => onClose(false)}>
        <button className="row gap-3" onClick={() => setCreating(true)}><Plus /> New album</button>
        {albums.filter((a) => a.id !== from).map((a) => (
          <button key={a.id} className="row justify-between" onClick={() => { addToAlbum(a.id, ids, from); done(a.name) }}>
            <span className="truncate">{a.name}</span><span className="text-muted">{a.items.length}</span>
          </button>
        ))}
        <p className="pt-3 text-xs text-muted">Albums are kept by MOMENTO. Your files stay in their device folders.</p>
      </Sheet>
      <Prompt open={creating} title="New Album" label="Album name" action="Create" onClose={() => setCreating(false)} onSubmit={(name) => { const id = createAlbum(name); addToAlbum(id, ids, from); done(name) }} />
    </>
  )
}

export async function restoreBackup() {
  const r = await native.importBackup().catch(() => null)
  if (!r) return say('Available in the Android app')
  if (!r.text) return
  try { importBackup(r.text); say('Backup added') } catch { say('That file is not a MOMENTO backup') }
}
