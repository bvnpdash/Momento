import { useState } from 'react'
import { toast } from '@/components/liquid-glass/glass-toast'
import { native } from '@/lib/bridge'
import { addToAlbum, createAlbum, forget, refresh, refreshVault, restore, setState, trash, useStore, vaultKey } from '@/lib/store'
import type { MediaItem } from '@/lib/types'
import { Prompt, Sheet } from './common'
import { forgetVaultThumbs } from './Thumb'
import { Plus } from './icons'

export const say = (title: string, extra: Record<string, unknown> = {}) => toast({ title, ...extra })

export async function shareItems(items: MediaItem[]) {
  const kinds = new Set(items.map((i) => i.kind))
  await native.share({ uris: items.map((i) => i.uri), mime: kinds.size > 1 ? '*/*' : `${items[0].kind}/*` }).catch(() => say('Could not open the share sheet'))
}

/** Undoable, so no dialog: the files stay on the device until deleted from Recently Deleted. */
export function moveToTrash(items: MediaItem[]) {
  trash(items)
  say(items.length === 1 ? 'Moved to Recently Deleted' : `${items.length} items moved to Recently Deleted`, {
    description: 'Still on your device and visible to other apps.',
    action: { label: 'Undo', onClick: () => restore(items.map((i) => i.id)) },
  })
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

export function AlbumPicker({ ids, from, onClose }: { ids: string[]; from?: string; onClose: (done: boolean) => void }) {
  const albums = useStore((s) => s.meta.albums)
  const [creating, setCreating] = useState(false)
  const done = (name: string) => { say(`${from ? 'Moved' : 'Added'} to ${name}`); onClose(true) }
  return (
    <>
      <Sheet title={from ? 'Move to album' : 'Add to album'} onClose={() => onClose(false)}>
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

const plural = (n: number) => (n === 1 ? '1 item' : `${n} items`)

/** Encrypts items into the vault, then asks Android to delete the originals so nothing stays visible to other apps. */
export async function moveToVault(items: MediaItem[]): Promise<boolean> {
  say(`Encrypting ${plural(items.length)}…`)
  try {
    const { added, failed } = await native.vaultAdd({ items: items.map(({ id, uri, kind, name, mime, date, width, height, duration }) => ({ id, uri, kind, name, mime, date, width, height, duration })) })
    if (!added.length) { say('Nothing was encrypted', { description: 'The files could not be read.' }); return false }
    const uris = added.map((a) => a.uri)
    const { deleted } = await native.remove({ uris }).catch(() => ({ deleted: false }))
    if (deleted) {
      forget(items.filter((i) => uris.includes(i.uri)).map((i) => i.id))
      say(`${plural(added.length)} moved to the vault`, { description: failed ? `${plural(failed)} could not be encrypted and stayed where they were.` : 'Encrypted, and the originals were deleted from your gallery.' })
    } else {
      say('Encrypted, but the originals are still in your gallery', { description: 'Other apps can see them until you delete them. Moving them again would make a second copy.' })
    }
    await refreshVault()
    return true
  } catch {
    say('Could not encrypt these files')
    return false
  }
}

export async function restoreFromVault(items: MediaItem[]) {
  try {
    const { restored, failed } = await native.vaultRestore({ ids: items.map(vaultKey) })
    await refreshVault()
    refresh()
    say(restored.length ? `${plural(restored.length)} back in your gallery` : 'Nothing was restored', { description: failed ? `${plural(failed)} could not be restored and stay encrypted.` : 'Saved in Pictures or Movies › MOMENTO. Other apps can see them again.' })
  } catch (e) {
    say('Could not restore', { description: e instanceof Error ? e.message : undefined })
  }
}

export async function eraseFromVault(items: MediaItem[]) {
  try {
    await native.vaultDelete({ ids: items.map(vaultKey) })
    await refreshVault()
    say('Permanently deleted')
  } catch {
    say('Could not delete these files')
  }
}

/** Empties everything decrypted: the list, thumbnails in memory, and temporary files on disk. */
export function lockVault() {
  setState({ vault: [] })
  forgetVaultThumbs()
  native.vaultWipe().catch(() => {})
}

export function PrivateSheet({ onVault, onHide, onClose }: { onVault: () => void; onHide: () => void; onClose: () => void }) {
  return (
    <Sheet title="Make private" onClose={onClose}>
      <button className="row flex-col !items-start py-2" onClick={onVault}>
        <span className="font-medium">Move to the encrypted vault</span>
        <span className="mt-0.5 text-xs text-muted">Encrypted with a key held in Android Keystore, and removed from your gallery so other apps can’t see it. Android asks you to confirm deleting the originals.</span>
      </button>
      <button className="row flex-col !items-start py-2" onClick={onHide}>
        <span className="font-medium">Hide in MOMENTO only</span>
        <span className="mt-0.5 text-xs text-muted">Not encrypted. Files stay where they are, and other gallery apps can still show them.</span>
      </button>
    </Sheet>
  )
}
