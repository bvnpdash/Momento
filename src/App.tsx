import { App as Native } from '@capacitor/app'
import { SystemBars, SystemBarsStyle } from '@capacitor/core'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { GlassTabs } from '@/components/liquid-glass'
import { Glass, GlassKey } from '@/glass/Glass'
import { FloatingNav } from '@/glass/Nav'
import { Ambient } from '@/glass/Ambient'
import { anchorOf, GlassMenu, type Anchor } from '@/glass/Menu'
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
type Viewing = { key: number; ids: string[]; start: string; from?: DOMRect; context: ViewerContext } | null

// Each opening gets its own viewer, so one that is still closing can never close the next.
let opened = 0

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
      <GlassKey className="key-solid" onClick={ask}>Allow access</GlassKey>
      {access === 'denied' && <GlassKey onClick={() => native.openAppSettings()}>Open settings</GlassKey>}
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
  const [viewMenu, setViewMenu] = useState<Anchor | null>(null)
  const [place, setPlace] = useState({ label: '', scrolled: false })
  const onPosition = useCallback((label: string, scrolled: boolean) => setPlace((p) => (p.label === label && p.scrolled === scrolled ? p : { label, scrolled })), [])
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
  const open = (list: MediaItem[], context: ViewerContext = {}) => (item: MediaItem, from: DOMRect) => setViewing({ key: ++opened, ids: list.map((i) => i.id), start: item.id, from, context })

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

  const skeleton = <div className="grid grid-cols-3 gap-0.5" aria-label="Loading" role="status">{Array.from({ length: 18 }, (_, i) => <div key={i} className="skeleton-glass aspect-square rounded-[10px]" />)}</div>

  // Floats over the grid: the wordmark and actions stay, and the date on screen joins them on scroll.
  const homeBar = (
    <>
      <div aria-hidden className={`edge-top transition-opacity duration-300 ${place.scrolled ? '' : 'opacity-0'}`} />
      <header className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 px-3 pt-[calc(var(--top)+8px)] [&>*]:pointer-events-auto">
        <span className={`wordmark flex min-h-12 shrink-0 items-center !pointer-events-none pl-2 text-[15px] ${place.scrolled && place.label ? 'tracking-[0.18em]!' : ''}`}>MOMENTO</span>
        {place.scrolled && place.label && <span className="fade ml-3 min-w-0 truncate text-[13px] font-medium text-muted !pointer-events-none">{place.label}</span>}
        <div className="!pointer-events-none ml-auto flex gap-2 [&>*]:pointer-events-auto">
          {readable && <GlassKey round label="View options" aria-haspopup="menu" onClick={(e) => setViewMenu(anchorOf(e))}><I.Layout /></GlassKey>}
          <IconButton label="Search" onClick={() => setTab('search')}><I.Search /></IconButton>
        </div>
      </header>
    </>
  )
  const settings = meta.settings
  const setSettings = (patch: Partial<typeof settings>) => update((m) => ({ settings: { ...m.settings, ...patch } }))

  const home = (
    <div className="px-4 pt-[calc(var(--top)+68px)]">
      <h1 className="title mt-2">Photos</h1>
      {readable && <p className="mt-1 text-[13px] text-muted">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })} · {library.length.toLocaleString()}{loading ? '…' : ''} {library.length === 1 ? 'moment' : 'moments'}</p>}
      {readable && memories.length > 0 && (
        <section aria-label="On this day" className="mt-5">
          <h2 className="text-[13px] font-semibold tracking-wide">On this day</h2>
          <div className="scroller -mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 py-2">
            {memories.slice(0, 20).map((i) => {
              const years = new Date().getFullYear() - new Date(i.date).getFullYear()
              return (
                <button key={i.id} data-press="" aria-label={`${new Date(i.date).getFullYear()} ${i.name}`} className="cover relative h-52 w-40 shrink-0 snap-start overflow-hidden rounded-[26px] [translate:var(--dx,0)_var(--dy,0)] transition-[scale,translate] duration-(--time-tap) ease-(--spring-tap)" onClick={(e) => open(memories)(i, e.currentTarget.getBoundingClientRect())}>
                  <Thumb item={i} />
                  {/* Plain lettering on a soft shade, so it reads on any photo without looking like a control. */}
                  <span className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/75 via-black/45 to-transparent px-3.5 pt-10 pb-3 text-left text-white">
                    <span className="block text-[17px] leading-tight font-semibold">{new Date(i.date).getFullYear()}</span>
                    <span className="block text-[11px] text-white/85">{years === 1 ? '1 year ago' : `${years} years ago`}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      )}
      {access === 'partial' && <button className="row text-xs text-muted" onClick={async () => { await native.requestAccess(); refresh() }}>Showing the photos you selected. Manage access</button>}
      {error && <div role="alert" className="mt-2 text-sm">{error} <button className="min-h-11 underline" onClick={refresh}>Try again</button></div>}
    </div>
  )

  const favHeader = (
    <div className="px-4 pt-[calc(var(--top)+24px)] pb-2">
      <h1 className="title">Favourites</h1>
      {favourites.length > 0 && <div className="mt-2"><span className="count">{`${favourites.length} favourite${favourites.length === 1 ? '' : 's'}`}</span></div>}
      <GlassTabs aria-label="Sort favourites" className="mt-3" value={meta.settings.favSort} onValueChange={(favSort) => update((m) => ({ settings: { ...m.settings, favSort } }))} options={[{ value: 'newest', label: 'Newest' }, { value: 'oldest', label: 'Oldest' }]} />
      {!favourites.length && <Empty icon={<I.Heart />} title="No favourites yet" text="Tap the heart on a photo to keep it here." />}
    </div>
  )

  const tool = (label: string, icon: ReactNode, run: () => void, short = label) => (
    <button type="button" data-press="" aria-label={label} className="tool" onClick={run}>{icon}<span aria-hidden>{short}</span></button>
  )
  const toolbar = ids.size > 0 && (
    <div className="selection pointer-events-none fixed inset-x-0 bottom-[calc(var(--bottom)+12px)] z-30 flex flex-col items-center gap-2 px-2">
      <Glass material="crystal" role="status" className="chip-in rounded-full px-4 py-1.5 text-xs font-semibold">{ids.size} selected</Glass>
      <Glass material="adaptive" role="toolbar" aria-label="Selection actions" className="bar-in pointer-events-auto flex max-w-full justify-center rounded-full p-1.5">
        {tool('Cancel selection', <I.Close />, clear, 'Cancel')}
        {overlay?.type === 'trash' ? (
          <>
            {tool('Restore', <I.Rotate />, () => { restoreItems(selected); clear(); say('Restored') })}
            {tool('Delete permanently', <I.Trash />, () => setErasing(selected), 'Delete')}
          </>
        ) : (
          <>
            {tool('Share', <I.Share />, () => shareItems(selected))}
            {tool('Favourite', <I.Heart />, () => { const on = !selected.every((i) => meta.favourites.includes(i.id)); tap(); setFavourite([...ids], on); clear() }, 'Like')}
            {tool('Add to album', <I.AddTo />, () => setPicking(true), 'Album')}
            {overlay?.type === 'hidden' ? tool('Unhide', <I.EyeOff />, () => { setHidden([...ids], false); clear(); say('Unhidden') }) : tool('Hide', <I.EyeOff />, () => hide(selected))}
            {album && tool('Remove', <I.Albums />, () => { removeFromAlbum(album.id, [...ids]); clear() })}
            {tool('Delete', <I.Trash />, () => { if (overlay?.type === 'hidden') setErasing(selected); else { moveToTrash(selected); clear() } })}
          </>
        )}
      </Glass>
    </div>
  )

  return (
    <main className="isolate h-full">
      <Ambient item={photos[0]} />
      {/* Stays mounted under pages, so coming back keeps the scroll position. */}
      {(
        <div key={tab} inert={Boolean(overlay)} aria-hidden={Boolean(overlay)} className={`screen relative h-full ${overlay ? 'invisible' : ''}`}>
          {!readable && tab !== 'albums' ? <>{home}<Permission /></>
            : tab === 'photos' ? <Grid items={photos} selection={selection} onOpen={open(photos)} onPosition={onPosition} header={<>{home}{!photos.length && (loading ? skeleton : <Empty icon={<I.Photos />} title="No photos yet" text="Pictures and videos on this device will appear here." />)}</>} />
            : tab === 'albums' ? <AlbumsScreen library={library} onOpen={(ref) => show({ type: 'album', ref })} onTrash={() => show({ type: 'trash' })} onHidden={openHidden} onCleanup={() => show({ type: 'cleanup' })} />
            : tab === 'favourites' ? <Grid items={favourites} selection={selection} onOpen={open(favourites)} header={favHeader} />
            : <SearchScreen onBack={() => setTab('photos')} library={library} selection={selection} query={query} setQuery={setQuery} onOpen={(list, item, from) => open(list)(item, from)} />}
          {(tab === 'photos' || (!readable && tab !== 'albums')) && homeBar}
        </div>
      )}

      {!overlay && tab !== 'search' && ids.size === 0 && (
        <FloatingNav value={tab} onChange={(t: Tab | 'settings') => { if (t === 'settings') show({ type: 'settings' }); else setTab(t) }}
          items={[{ value: 'photos', label: 'Photos', icon: <I.Photos /> }, { value: 'albums', label: 'Albums', icon: <I.Albums /> }, { value: 'favourites', label: 'Favourites', icon: <I.Heart /> }, { value: 'settings', label: 'Settings', icon: <I.Gear /> }]} />
      )}
      {viewMenu && (
        <GlassMenu label="View options" anchor={viewMenu} onClose={() => setViewMenu(null)} items={[
          { label: 'Newest first', checked: settings.sort === 'newest', run: () => setSettings({ sort: 'newest' }) },
          { label: 'Oldest first', checked: settings.sort === 'oldest', run: () => setSettings({ sort: 'oldest' }) },
          { label: 'Large tiles', checked: settings.columns === 2, run: () => setSettings({ columns: 2 }) },
          { label: 'Comfortable', checked: settings.columns === 3, run: () => setSettings({ columns: 3 }) },
          { label: 'Compact', checked: settings.columns === 5, run: () => setSettings({ columns: 5 }) },
        ]} />
      )}

      {overlay?.type === 'settings' && <SettingsScreen onBack={() => setOverlay(null)} onChangePin={() => setLock({ mode: 'change', then: () => say('PIN saved') })} />}

      {overlay?.type === 'album' && (
        <Page title={albumName} onBack={() => (ids.size ? clear() : setOverlay(null))} actions={album && (
          <>
            <IconButton label="Add photos" onClick={() => setAdding(true)}><I.Plus /></IconButton>
            <IconButton label="Rename album" onClick={() => setRenaming(true)}><I.Pencil /></IconButton>
            <IconButton label="Delete album" onClick={() => setRemoving(true)}><I.Trash /></IconButton>
          </>
        )}>
          <Grid items={albumItems} selection={selection} onOpen={open(albumItems, { album: album?.id })} header={albumItems.length ? undefined : <Empty icon={<I.Albums />} title="Nothing here yet" text={album ? 'Use + to add photos to this album.' : 'Matching items will appear here.'} />} />
        </Page>
      )}

      {overlay?.type === 'trash' && (
        <Page title="Recently Deleted" onBack={() => (ids.size ? clear() : setOverlay(null))}>
          <Grid grouping={false} items={trashed} selection={selection} onOpen={open(trashed, { trash: true })} header={
            <div className="px-4 pb-3">
              <p className="text-xs text-muted">Deleted items wait here for 30 days. On Android 11 and newer this is Android’s own trash and Android removes them when time is up. On older versions this is MOMENTO’s list and the files stay visible to other apps until you delete them permanently. Long-press to restore.</p>
              {trashed.length > 0 && <div className="mt-2"><span className="count">{`Kept 30 days · fewest left ${Math.min(...trashed.map((i) => leftBy.get(i.id) ?? 30))}`}</span></div>}
              {expired.length > 0 && (
                <div className="mt-3 panel p-4 text-xs">
                  {expired.length} item{expired.length === 1 ? ' has' : 's have'} been here over 30 days.
                  <button className="ml-2 min-h-11 underline" onClick={() => setErasing(expired)}>Delete them permanently</button>
                </div>
              )}
              {!trashed.length && <Empty icon={<I.Trash />} title="Nothing recently deleted" text="Items you delete in MOMENTO wait here." />}
              {missing.length > 0 && (
                <div className="mt-3 panel p-4 text-xs">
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
              <GlassTabs aria-label="What to review" className="panel w-full justify-between !rounded-full" value={cleanKind} onValueChange={(k) => { clear(); setCleanKind(k) }}
                options={[{ value: 'videos', label: 'Big videos' }, { value: 'screenshots', label: 'Old screenshots' }, { value: 'duplicates', label: 'Duplicates' }]} />
              <p className="mt-2 text-xs text-muted">{cleanKind === 'videos' ? 'Videos of 50 MB or more, largest first.' : cleanKind === 'screenshots' ? 'Screenshots older than 30 days.' : 'Files with the same size and dimensions. Open each to check before deleting.'} Long-press to select; deleting moves them to Recently Deleted.</p>
              {cleanup.length > 0 && <div className="mt-2"><span className="count">{`${cleanup.length} items · ${formatSize(cleanup.reduce((n, i) => n + i.size, 0))}`}</span></div>}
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
      {viewing && viewList.length > 0 && <Viewer key={viewing.key} list={viewList} start={viewing.start} from={viewing.from} context={viewing.context} onClose={() => setViewing((v) => (v?.key === viewing.key ? null : v))} onHide={hide} />}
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
    <Page title="Add photos" onBack={onClose} actions={<GlassKey disabled={!chosen.size} onClick={() => onAdd([...chosen])}>Add {chosen.size || ''}</GlassKey>}>
      <Grid items={items} selection={{ ids: chosen, set: setChosen }}
        onOpen={(item) => setChosen(new Set([item.id]))}
        header={<div className="px-4 py-2">{items.length ? <Checkbox label="Select all" checked={all} onChange={(on) => { setAll(on); setChosen(new Set(on ? items.map((i) => i.id) : [])) }} /> : <Empty icon={<I.Photos />} title="Nothing to add" text="Every item is already in this album." />}</div>} />
    </Page>
  )
}
