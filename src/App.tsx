import { App as Native } from '@capacitor/app'
import { SystemBars, SystemBarsStyle } from '@capacitor/core'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { GlassBadge, GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassCard, GlassTabs } from '@/components/liquid-glass'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { GlassToaster } from '@/components/liquid-glass/glass-toast'
import { isDevice, native } from '@/lib/bridge'
import { useBack } from '@/lib/back'
import { tap } from '@/lib/haptics'
import { useLibrary } from '@/lib/library'
import { cleanupItems, daysLeft, formatSize, onThisDay, sortItems, type CleanupKind } from '@/lib/logic'
import { deleteAlbum, editAlbum, refresh, removeFromAlbum, restore, setFavourite, setHidden, setState, update, useStore } from '@/lib/store'
import type { MediaItem } from '@/lib/types'
import { AlbumPicker, deleteForever, moveToTrash, restoreItems, say, shareItems } from '@/ui/actions'
import { Thumb } from '@/ui/Thumb'
import { Confirm, Empty, IconButton, Page, Prompt } from '@/ui/common'
import { Grid, type Selection } from '@/ui/Grid'
import { Viewer, type ViewerContext } from '@/ui/Viewer'
import * as I from '@/ui/icons'
import { AlbumsScreen, SMART, useAlbumItems, type AlbumRef } from '@/screens/Albums'
import { SearchScreen } from '@/screens/Search'
import { SettingsScreen } from '@/screens/Settings'
import { Lock, type LockMode } from '@/screens/Lock'
import { autoCheck } from '@/lib/update'

type Tab = 'photos' | 'albums' | 'favourites' | 'search'
type Overlay = { type: 'album'; ref: AlbumRef } | { type: 'settings' } | { type: 'trash' } | { type: 'hidden' } | { type: 'cleanup' } | null
type Viewing = { ids: string[]; start: string; from?: DOMRect; context: ViewerContext } | null

function useTheme() {
  const theme = useStore((s) => s.meta.settings.theme)
  const amoled = useStore((s) => s.meta.settings.amoled)
  useEffect(() => { document.documentElement.dataset.amoled = amoled ? '1' : '' }, [amoled])
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches)
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
      if (isDevice) SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {})
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
}

function useReduceEffects() {
  const on = useStore((s) => s.meta.settings.reduceEffects)
  useEffect(() => { document.documentElement.dataset.reduce = on ? '1' : '' }, [on])
  return on
}

function Permission() {
  const access = useStore((s) => s.access)
  const ask = async () => { await native.requestAccess().catch(() => {}); refresh() }
  if (access === 'unsupported') return <Empty icon={<I.Photos />} title="Open MOMENTO on Android" text="Your photo library is read through Android, which a web browser cannot do." />
  return (
    <Empty icon={<I.Lock />} title={access === 'denied' ? 'Photo access is off' : 'See your moments'} text={access === 'denied' ? 'Allow photos and videos in Android settings to show your library.' : 'MOMENTO shows the photos and videos on this device. Nothing leaves it.'}>
      <GlassButton material="tinted" size="lg" className="bg-fg text-bg" onClick={ask}>Allow access</GlassButton>
      {access === 'denied' && <GlassButton onClick={() => native.openAppSettings()}>Open settings</GlassButton>}
    </Empty>
  )
}

export function App() {
  useTheme()
  const reduce = useReduceEffects()
  const { ready, access, loading, error, unlocked } = {
    ready: useStore((s) => s.ready), access: useStore((s) => s.access), loading: useStore((s) => s.loading), error: useStore((s) => s.error), unlocked: useStore((s) => s.unlocked),
  }
  const meta = useStore((s) => s.meta)
  const items = useStore((s) => s.items)
  const library = useLibrary()
  const autoUpdate = useStore((s) => s.meta.settings.autoUpdate)
  const [tab, setTab] = useState<Tab>('photos')
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [viewing, setViewing] = useState<Viewing>(null)
  const [ids, setIds] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [picking, setPicking] = useState(false)
  const [adding, setAdding] = useState(false)
  const [renaming, setRenaming] = useState(false)
  useEffect(() => {
    if (!ready || !isDevice) return
    autoCheck(autoUpdate).then((info) => {
      if (info) say(`MOMENTO ${info.versionName} is available`, { description: info.notes || 'A new version is ready to install.', action: { label: 'Update', onClick: () => setOverlay({ type: 'settings' }) } })
    })
    // once per app open, after settings have loaded
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])
  const [cleanKind, setCleanKind] = useState<CleanupKind>('videos')
  const [removing, setRemoving] = useState(false)
  const [erasing, setErasing] = useState<MediaItem[] | null>(null)
  const [lock, setLock] = useState<{ mode: LockMode; then: () => void } | null>(null)
  const selection = useMemo<Selection>(() => ({ ids, set: setIds }), [ids])
  const clear = useCallback(() => setIds(new Set()), [])

  useBack(tab !== 'photos', () => setTab('photos'))
  useBack(ids.size > 0, clear)

  const albumRef = overlay?.type === 'album' ? overlay.ref : null
  const albumItems = useAlbumItems(library, albumRef)
  const album = albumRef?.type === 'custom' ? meta.albums.find((a) => a.id === albumRef.id) : undefined
  const albumName = album?.name ?? SMART.find(([id]) => id === albumRef?.id)?.[1] ?? ''
  const photos = useMemo(() => sortItems(library, meta.settings.sort), [library, meta.settings.sort])
  const favourites = useMemo(() => { const f = new Set(meta.favourites); return sortItems(library.filter((i) => f.has(i.id)), meta.settings.favSort) }, [library, meta.favourites, meta.settings.favSort])
  // MOMENTO's own list (older Android) plus whatever Android itself has in its trash (11+).
  const trashed = useMemo(() => { const by = new Map(items.map((i) => [i.id, i])); const own = meta.trash.flatMap((t) => by.get(t.id) ?? []); const seen = new Set(own.map((i) => i.id)); return [...own, ...items.filter((i) => i.trashed && !seen.has(i.id))] }, [items, meta.trash])
  const memories = useMemo(() => sortItems(onThisDay(library), 'newest'), [library])
  const cleanup = useMemo(() => (overlay?.type === 'cleanup' ? cleanupItems(library, cleanKind) : []), [overlay?.type, library, cleanKind])
  const hidden = useMemo(() => { const h = new Set(meta.hidden), t = new Set(meta.trash.map((x) => x.id)); return sortItems(items.filter((i) => h.has(i.id) && !t.has(i.id) && !i.trashed), meta.settings.sort) }, [items, meta.hidden, meta.trash, meta.settings.sort])
  const expired = useMemo(() => { const old = new Set(meta.trash.filter((t) => daysLeft(t.at) === 0).map((t) => t.id)); return trashed.filter((i) => old.has(i.id)) }, [trashed, meta.trash])
  const leftBy = useMemo(() => { const m = new Map(meta.trash.map((t) => [t.id, daysLeft(t.at)])); for (const i of items) if (i.trashed) m.set(i.id, i.expires ? Math.max(0, Math.ceil((i.expires - Date.now()) / 86400000)) : 30); return m }, [items, meta.trash])
  const missing = meta.trash.filter((t) => !items.some((i) => i.id === t.id))

  const show = (next: Overlay) => { clear(); setOverlay(next) }
  const open = (list: MediaItem[], context: ViewerContext = {}) => (item: MediaItem, from: DOMRect) => setViewing({ ids: list.map((i) => i.id), start: item.id, from, context })

  // The viewer follows live lists, so deleting or unfavouriting moves it on.
  const viewList = useMemo(() => {
    if (!viewing) return []
    const inAlbum = viewing.context.album ? new Set(meta.albums.find((a) => a.id === viewing.context.album)?.items) : null
    const source = viewing.context.trash ? trashed : viewing.context.hidden ? hidden : inAlbum ? library.filter((i) => inAlbum.has(i.id)) : library
    const by = new Map(source.map((i) => [i.id, i]))
    return viewing.ids.flatMap((id) => by.get(id) ?? [])
  }, [viewing, trashed, hidden, library, meta.albums])

  const openHidden = () => setLock({ mode: 'unlock', then: () => show({ type: 'hidden' }) })
  const hide = async (list: MediaItem[]) => {
    const status = await native.pinStatus().catch(() => null)
    if (!status) return say('Available in the Android app')
    const run = () => { setHidden(list.map((i) => i.id), true); clear(); say('Moved to Hidden', { description: 'Hidden in MOMENTO only. Other apps can still see the files.' }) }
    if (status.hasPin) run()
    else setLock({ mode: 'unlock', then: run })
  }

  useEffect(() => {
    if (!isDevice) return
    const sub = Native.addListener('appStateChange', ({ isActive }) => {
      if (isActive) return void refresh()
      // Lock as soon as the app leaves the screen.
      setState({ unlocked: false })
      setLock(null)
      setOverlay((o) => (o?.type === 'hidden' ? null : o))
      setViewing((v) => (v?.context.hidden ? null : v))
    })
    return () => void sub.then((s) => s.remove())
  }, [])
  useEffect(() => { if (isDevice) native.setSecure({ secure: overlay?.type === 'hidden' }).catch(() => {}) }, [overlay?.type])

  if (!ready) return <div className="grid h-full place-items-center"><span className="wordmark text-xl">MOMENTO</span></div>

  const readable = access === 'full' || access === 'partial'
  const current = overlay?.type === 'cleanup' ? cleanup : overlay?.type === 'album' ? albumItems : overlay?.type === 'hidden' ? hidden : overlay?.type === 'trash' ? trashed : tab === 'favourites' ? favourites : library
  const selected = current.filter((i) => ids.has(i.id))

  const skeleton = <div className="grid grid-cols-3 gap-0.5" aria-label="Loading" role="status">{Array.from({ length: 18 }, (_, i) => <div key={i} className="skeleton aspect-square rounded bg-surface" />)}</div>

  const home = (
    <div className="px-4 pt-[calc(var(--top)+8px)]">
      <div className="flex items-center gap-2">
        <span className="wordmark text-[15px]">MOMENTO</span>
        {readable && <span className="text-xs text-muted">{library.length.toLocaleString()}{loading ? '…' : ''}</span>}
        <div className="ml-auto flex gap-2">
          <IconButton label="Search" onClick={() => setTab('search')}><I.Search /></IconButton>
        </div>
      </div>
      <h1 className="title mt-5 pb-1">Photos</h1>
      {readable && memories.length > 0 && (
        <section aria-label="On this day" className="mt-3 pb-2">
          <h2 className="text-[13px] font-semibold tracking-wide">On this day</h2>
          <div className="scroller -mx-4 mt-2 flex gap-2 overflow-x-auto px-4">
            {memories.slice(0, 20).map((i) => (
              <button key={i.id} aria-label={`${new Date(i.date).getFullYear()} ${i.name}`} className="relative size-24 shrink-0 overflow-hidden rounded-xl" onClick={(e) => open(memories)(i, e.currentTarget.getBoundingClientRect())}>
                <Thumb item={i} />
                <span className="absolute bottom-1 left-2 text-[11px] font-semibold text-white [text-shadow:0_0_4px_#000]">{new Date(i.date).getFullYear()}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {access === 'partial' && <button className="row text-xs text-muted" onClick={async () => { await native.requestAccess(); refresh() }}>Showing the photos you selected. Manage access</button>}
      {error && <div role="alert" className="mt-2 text-sm">{error} <button className="min-h-11 underline" onClick={refresh}>Try again</button></div>}
    </div>
  )

  const favHeader = (
    <div className="px-4 pt-[calc(var(--top)+16px)]">
      <h1 className="title">Favourites</h1>
      {favourites.length > 0 && <div className="mt-2"><GlassBadge>{`${favourites.length} favourite${favourites.length === 1 ? '' : 's'}`}</GlassBadge></div>}
      <GlassTabs aria-label="Sort favourites" className="mt-3" value={meta.settings.favSort} onValueChange={(favSort) => update((m) => ({ settings: { ...m.settings, favSort } }))} options={[{ value: 'newest', label: 'Newest' }, { value: 'oldest', label: 'Oldest' }]} />
      {!favourites.length && <Empty icon={<I.Heart />} title="No favourites yet" text="Tap the heart on a photo to keep it here." />}
    </div>
  )

  const toolbar = ids.size > 0 && (
    <div className="selection fixed inset-x-0 bottom-[calc(var(--bottom)+12px)] z-30 flex flex-col items-center gap-2">
      <span role="status" className="rounded-full bg-raised px-3 py-1 text-xs font-semibold shadow">{ids.size} selected</span>
      <GlassButtonGroup aria-label="Selection actions" size="lg">
        <GlassButtonGroupItem aria-label="Cancel selection" onClick={clear}><I.Close /></GlassButtonGroupItem>
        {overlay?.type === 'trash' ? (
          <>
            <GlassButtonGroupItem onClick={() => { restoreItems(selected); clear(); say('Restored') }}>Restore</GlassButtonGroupItem>
            <GlassButtonGroupItem aria-label="Delete permanently" onClick={() => setErasing(selected)}><I.Trash /></GlassButtonGroupItem>
          </>
        ) : (
          <>
            <GlassButtonGroupItem aria-label="Share" onClick={() => shareItems(selected)}><I.Share /></GlassButtonGroupItem>
            <GlassButtonGroupItem aria-label="Favourite" onClick={() => { const on = !selected.every((i) => meta.favourites.includes(i.id)); tap(); setFavourite([...ids], on); clear() }}><I.Heart /></GlassButtonGroupItem>
            <GlassButtonGroupItem aria-label="Add to album" onClick={() => setPicking(true)}><I.AddTo /></GlassButtonGroupItem>
            {overlay?.type === 'hidden'
              ? <GlassButtonGroupItem onClick={() => { setHidden([...ids], false); clear(); say('Unhidden') }}>Unhide</GlassButtonGroupItem>
              : <GlassButtonGroupItem aria-label="Hide" onClick={() => hide(selected)}><I.EyeOff /></GlassButtonGroupItem>}
            {album && <GlassButtonGroupItem onClick={() => { removeFromAlbum(album.id, [...ids]); clear() }}>Remove</GlassButtonGroupItem>}
            <GlassButtonGroupItem aria-label="Delete" onClick={() => { if (overlay?.type === 'hidden') setErasing(selected); else { moveToTrash(selected); clear() } }}><I.Trash /></GlassButtonGroupItem>
          </>
        )}
      </GlassButtonGroup>
    </div>
  )

  return (
    <main className="h-full">
      {/* Stays mounted under pages, so coming back keeps the scroll position. */}
      {(
        <div key={tab} inert={Boolean(overlay)} aria-hidden={Boolean(overlay)} className={`screen h-full ${overlay ? 'invisible' : ''}`}>
          {!readable && tab !== 'albums' ? <>{home}<Permission /></>
            : tab === 'photos' ? <Grid items={photos} selection={selection} onOpen={open(photos)} header={<>{home}{!photos.length && (loading ? skeleton : <Empty icon={<I.Photos />} title="No photos yet" text="Pictures and videos on this device will appear here." />)}</>} />
            : tab === 'albums' ? <AlbumsScreen library={library} onOpen={(ref) => show({ type: 'album', ref })} onTrash={() => show({ type: 'trash' })} onHidden={openHidden} onCleanup={() => show({ type: 'cleanup' })} />
            : tab === 'favourites' ? <Grid items={favourites} selection={selection} onOpen={open(favourites)} header={favHeader} />
            : <SearchScreen onBack={() => setTab('photos')} library={library} selection={selection} query={query} setQuery={setQuery} onOpen={(list, item, from) => open(list)(item, from)} />}
        </div>
      )}

      {!overlay && tab !== 'search' && ids.size === 0 && (
        <nav aria-label="Main" className="fixed bottom-[calc(var(--bottom)+10px)] left-1/2 z-10 -translate-x-1/2">
          <GlassCard live={false} className="nav-card !rounded-full !p-0">
            <GlassTabs aria-label="Sections" size="lg" className="!bg-transparent" value={tab} onValueChange={(t) => { tap(); if (t === 'settings') show({ type: 'settings' }); else setTab(t) }}
              options={([['photos', 'Photos', I.Photos], ['albums', 'Albums', I.Albums], ['favourites', 'Favourites', I.Heart], ['settings', 'Settings', I.Gear]] as const).map(([value, name, Icon]) => ({ value, label: <span className="flex flex-col items-center gap-px text-[10px] leading-3 [&_svg]:size-[18px]"><Icon />{name}</span> }))} />
          </GlassCard>
        </nav>
      )}

      {overlay?.type === 'settings' && <SettingsScreen onBack={() => setOverlay(null)} onChangePin={() => setLock({ mode: 'change', then: () => say('PIN saved') })} />}

      {overlay?.type === 'album' && (
        <Page title={albumName} onBack={() => (ids.size ? clear() : setOverlay(null))} actions={album && (
          <GlassButtonGroup aria-label="Album actions" size="lg">
            <GlassButtonGroupItem aria-label="Add photos" onClick={() => setAdding(true)}><I.Plus /></GlassButtonGroupItem>
            <GlassButtonGroupItem aria-label="Rename album" onClick={() => setRenaming(true)}><I.Pencil /></GlassButtonGroupItem>
            <GlassButtonGroupItem aria-label="Delete album" onClick={() => setRemoving(true)}><I.Trash /></GlassButtonGroupItem>
          </GlassButtonGroup>
        )}>
          <Grid items={albumItems} selection={selection} onOpen={open(albumItems, { album: album?.id })} header={albumItems.length ? undefined : <Empty icon={<I.Albums />} title="Nothing here yet" text={album ? 'Use + to add photos to this album.' : 'Matching items will appear here.'} />} />
        </Page>
      )}

      {overlay?.type === 'trash' && (
        <Page title="Recently Deleted" onBack={() => (ids.size ? clear() : setOverlay(null))}>
          <Grid grouping={false} items={trashed} selection={selection} onOpen={open(trashed, { trash: true })} header={
            <div className="px-4 pb-3">
              <p className="text-xs text-muted">Deleted items wait here for 30 days. On Android 11 and newer this is Android’s own trash and Android removes them when time is up. On older versions this is MOMENTO’s list and the files stay visible to other apps until you delete them permanently. Long-press to restore.</p>
              {trashed.length > 0 && <div className="mt-2"><GlassBadge>{`Kept 30 days · fewest left ${Math.min(...trashed.map((i) => leftBy.get(i.id) ?? 30))}`}</GlassBadge></div>}
              {expired.length > 0 && (
                <div className="mt-3 rounded-xl bg-surface p-3 text-xs">
                  {expired.length} item{expired.length === 1 ? ' has' : 's have'} been here over 30 days.
                  <button className="ml-2 min-h-11 underline" onClick={() => setErasing(expired)}>Delete them permanently</button>
                </div>
              )}
              {!trashed.length && <Empty icon={<I.Trash />} title="Nothing recently deleted" text="Items you delete in MOMENTO wait here." />}
              {missing.length > 0 && (
                <div className="mt-3 rounded-xl bg-surface p-3 text-xs">
                  {missing.length} item{missing.length === 1 ? ' is' : 's are'} no longer {access === 'partial' ? 'accessible to MOMENTO' : 'on this device and can’t be restored'}.
                  {access === 'full' && !loading && <button className="ml-2 min-h-11 underline" onClick={() => update((m) => ({ trash: m.trash.filter((t) => !missing.includes(t)) }))}>Clear from list</button>}
                </div>
              )}
            </div>
          } />
        </Page>
      )}

      {overlay?.type === 'cleanup' && (
        <Page title="Free up space" onBack={() => (ids.size ? clear() : setOverlay(null))}>
          <Grid grouping={false} items={cleanup} selection={selection} onOpen={open(cleanup)} header={
            <div className="px-4 pb-3">
              <GlassTabs aria-label="What to review" className="w-full justify-between" value={cleanKind} onValueChange={(k) => { clear(); setCleanKind(k) }}
                options={[{ value: 'videos', label: 'Big videos' }, { value: 'screenshots', label: 'Old screenshots' }, { value: 'duplicates', label: 'Duplicates' }]} />
              <p className="mt-2 text-xs text-muted">{cleanKind === 'videos' ? 'Videos of 50 MB or more, largest first.' : cleanKind === 'screenshots' ? 'Screenshots older than 30 days.' : 'Files with the same size and dimensions. Open each to check before deleting.'} Long-press to select; deleting moves them to Recently Deleted.</p>
              {cleanup.length > 0 && <div className="mt-2"><GlassBadge>{`${cleanup.length} items · ${formatSize(cleanup.reduce((n, i) => n + i.size, 0))}`}</GlassBadge></div>}
              {!cleanup.length && <Empty icon={<I.Storage />} title="Nothing to review" text="Nothing here matches right now." />}
            </div>
          } />
        </Page>
      )}

      {overlay?.type === 'hidden' && unlocked && (
        <Page title="Hidden" onBack={() => (ids.size ? clear() : (setOverlay(null), setState({ unlocked: false })))}>
          <Grid items={hidden} selection={selection} onOpen={open(hidden, { hidden: true })} header={
            <div className="px-4 pb-3"><p className="text-xs text-muted">Locked inside MOMENTO only. These files are not encrypted, and other gallery apps can still show them.</p>{!hidden.length && <Empty icon={<I.EyeOff />} title="Nothing hidden" text="Long-press photos and choose Hide." />}</div>
          } />
        </Page>
      )}

      {adding && album && <PhotoPicker items={photos.filter((i) => !album.items.includes(i.id))} onClose={() => setAdding(false)} onAdd={(list) => { editAlbum(album.id, { items: [...album.items, ...list] }); setAdding(false) }} />}
      {viewing && viewList.length > 0 && <Viewer list={viewList} start={viewing.start} from={viewing.from} context={viewing.context} onClose={() => setViewing(null)} onHide={hide} />}
      {toolbar}
      {picking && <AlbumPicker ids={[...ids]} onClose={(done) => { setPicking(false); if (done) clear() }} />}
      <Prompt open={renaming} title="Rename Album" label="Album name" action="Rename" initial={album?.name} onClose={() => setRenaming(false)} onSubmit={(name) => { if (album) editAlbum(album.id, { name }); setRenaming(false) }} />
      <Confirm open={removing} title={`Delete “${album?.name ?? ''}”?`} text="The album is removed. Its photos stay on your device." action="Delete Album" onClose={() => setRemoving(false)} onConfirm={() => { setRemoving(false); setOverlay(null); if (album) deleteAlbum(album.id) }} />
      <Confirm slide open={Boolean(erasing)} title={`Permanently delete ${erasing?.length ?? 0} item${erasing?.length === 1 ? '' : 's'}?`} text="The files are removed from your device for every app. This can’t be undone." action="Delete" onClose={() => setErasing(null)} onConfirm={() => { const list = erasing!; setErasing(null); clear(); deleteForever(list) }} />
      {lock && <Lock mode={lock.mode} onClose={() => setLock(null)} onDone={() => { const then = lock.then; setLock(null); then() }} />}
      <GlassToaster side="bottom" align="center" gather={false} offset={96} />
    </main>
  )
}

function PhotoPicker({ items, onAdd, onClose }: { items: MediaItem[]; onAdd: (ids: string[]) => void; onClose: () => void }) {
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [all, setAll] = useState(false)
  return (
    <Page title="Add photos" onBack={onClose} actions={<GlassButton size="lg" disabled={!chosen.size} onClick={() => onAdd([...chosen])}>Add {chosen.size || ''}</GlassButton>}>
      <Grid items={items} selection={{ ids: chosen, set: setChosen }}
        onOpen={(item) => setChosen(new Set([item.id]))}
        header={<div className="px-4 py-2">{items.length ? <Checkbox label="Select all" checked={all} onChange={(on) => { setAll(on); setChosen(new Set(on ? items.map((i) => i.id) : [])) }} /> : <Empty icon={<I.Photos />} title="Nothing to add" text="Every item is already in this album." />}</div>} />
    </Page>
  )
}
