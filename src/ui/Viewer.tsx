import { lazy, memo, Suspense, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { Glass, GlassKey } from '@/glass/Glass'
import { anchorOf, GlassMenu, type Anchor, type MenuItem } from '@/glass/Menu'
import { reducedMotion, springTo } from '@/glass/motion'
import { paintTone, toneOf } from '@/glass/tone'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { fileUrl, native } from '@/lib/bridge'
import { useBack } from '@/lib/back'
import { formatDuration, formatSize } from '@/lib/logic'
import { editAlbum, refresh, removeFromAlbum, setFavourite, setHidden, useStore } from '@/lib/store'
import { tap } from '@/lib/haptics'
import type { Exif, MediaItem } from '@/lib/types'
import { AlbumPicker, deleteForever, moveToTrash, restoreItems, say, shareItems } from './actions'
import { Confirm, Prompt, Sheet } from './common'
import { AddTo, Albums, Back, Close, Edit, EyeOff, Heart, Info, More, Mute, Pause, Photos, Play, Share, Trash, Volume } from './icons'
import { useThumb } from './Thumb'

export type ViewerContext = { album?: string; hidden?: boolean; trash?: boolean }
type Props = { list: MediaItem[]; start: string; from?: DOMRect; context: ViewerContext; onClose: () => void; onHide: (items: MediaItem[]) => void }

const Editor = lazy(() => import('./Editor'))

export function Viewer({ list, start, from, context, onClose, onHide }: Props) {
  const [id, setId] = useState(start)
  const lastIndex = useRef(0)
  let index = list.findIndex((i) => i.id === id)
  if (index < 0) index = Math.min(lastIndex.current, list.length - 1)
  lastIndex.current = index
  const item = list[index]
  const [chrome, setChrome] = useState(false)
  const [info, setInfo] = useState(false)
  const [picking, setPicking] = useState(false)
  const [erasing, setErasing] = useState(false)
  const [editing, setEditing] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [exif, setExif] = useState<Exif>({})
  const favourite = useStore((s) => Boolean(item) && s.meta.favourites.includes(item.id))
  const [burst, setBurst] = useState(0)
  const [show, setShow] = useState(false)
  const [menu, setMenu] = useState<Anchor | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const backdrop = useRef<HTMLDivElement>(null)
  const leaving = useRef(false)
  const thumb = useThumb(item)
  const stage = useRef<HTMLDivElement>(null)
  // The picture shrinks back into its thumbnail on the way out, when that thumbnail is on screen.
  const dismiss = () => {
    if (leaving.current) return
    const el = stage.current
    const tile = item && document.querySelector<HTMLElement>(`[data-id="${CSS.escape(item.id)}"]`)?.getBoundingClientRect()
    if (!el || reducedMotion()) return onClose()
    leaving.current = true
    setChrome(false)
    // The grid underneath takes touches again while the picture is still flying home.
    root.current!.style.pointerEvents = 'none'
    const target = tile ?? from
    const to = target
      ? `translate(${target.x + target.width / 2 - innerWidth / 2}px, ${target.y + target.height / 2 - innerHeight / 2}px) scale(${Math.max(target.width / innerWidth, target.height / innerHeight)})`
      : 'translateY(40%) scale(.7)'
    backdrop.current?.animate([{ opacity: backdrop.current.style.opacity || 1 }, { opacity: 0 }], { duration: 210, fill: 'forwards' })
    el.animate([{ transform: 'none', opacity: 1 }, { transform: to, opacity: 0.2 }], { duration: 210, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' })
    // A timer, not the animation's finish event: it fires even if frames are late.
    window.setTimeout(onClose, 220)
  }
  useBack(true, dismiss)
  // Focus once: sheets and menus live outside this element and must keep it while they are open.
  useEffect(() => { root.current?.focus({ preventScroll: true }) }, [])
  // The glass takes the colour of the photograph and darkens over a bright one.
  useEffect(() => {
    if (!thumb.src) return
    const img = new Image()
    img.onload = () => paintTone(root.current, toneOf(img))
    img.src = thumb.src
  }, [thumb.src])
  useEffect(() => { if (!item) onClose(); else if (item.id !== id) setId(item.id) }, [item?.id])

  useEffect(() => {
    if (!info || !item) return
    let live = true
    setExif({})
    native.details({ uri: item.uri }).then((x) => { if (live) setExif(x) }).catch(() => {})
    return () => { live = false }
  }, [info, item?.uri])

  // The photo grows out of the thumbnail that was tapped.
  useLayoutEffect(() => {
    const el = stage.current
    if (!el || !from) return
    const scale = Math.max(from.width / innerWidth, from.height / innerHeight)
    const x = from.x + from.width / 2 - innerWidth / 2, y = from.y + from.height / 2 - innerHeight / 2
    springTo(el, [{ transform: `translate(${x}px,${y}px) scale(${scale})`, opacity: 0.4 }, { transform: 'none', opacity: 1 }])
  }, [])

  // Slideshow: advances every 3 seconds through photos, and stops at the end or at a video.
  useEffect(() => {
    if (!show || !item) return
    if (item.kind === 'video' || index >= list.length - 1) { setShow(false); return }
    const t = window.setTimeout(() => setId(list[index + 1].id), 3000)
    return () => clearTimeout(t)
  }, [show, index, item?.id])

  if (!item) return null
  const erase = () => (context.trash || context.hidden ? setErasing(true) : moveToTrash([item]))
  const go = (step: number) => { const next = list[index + step]; if (next) setId(next.id) }

  const like = () => { tap(); setFavourite([item.id], !favourite); if (!favourite) setBurst((b) => b + 1) }
  const actions: MenuItem[] = ([
    ['Slideshow', true, <Play />, () => { setShow(true); setChrome(false) }],
    [context.album ? 'Move to album' : 'Add to album', !context.trash, <AddTo />, () => setPicking(true)],
    ['Use as cover', Boolean(context.album), <Albums />, () => { editAlbum(context.album!, { cover: item.id }); say('Album cover changed') }],
    ['Remove from album', Boolean(context.album), <Close />, () => removeFromAlbum(context.album!, [item.id])],
    ['Set as wallpaper', item.kind === 'image', <Photos />, () => native.setWallpaper({ uri: item.uri, mime: item.mime }).catch(() => say('No app can set this as wallpaper'))],
    [context.hidden ? 'Unhide' : 'Hide', !context.trash, <EyeOff />, () => (context.hidden ? setHidden([item.id], false) : onHide([item]))],
  ] as [string, boolean, ReactNode, () => void][]).filter((r) => r[1]).map(([label, , icon, run]) => ({ label, icon, run }))
  actions.push({ label: context.trash || context.hidden ? 'Delete permanently' : 'Delete', icon: <Trash />, danger: true, run: erase })
  // A long press offers everything, including what is normally on the bar.
  const quick: MenuItem[] = [
    { label: 'Share', icon: <Share />, run: () => shareItems([item]) },
    ...(context.trash ? [] : [{ label: favourite ? 'Unfavourite' : 'Favourite', icon: <Heart filled={favourite} />, run: like }]),
    { label: 'Info', icon: <Info />, run: () => setInfo(true) },
  ]
  // A menu opened from a touch point has no size; one opened from a control does.
  const longPress = menu?.width === 0
  const visible = chrome
  const when = new Date(item.date)

  return (
    <div ref={root} role="dialog" aria-modal aria-label={item.name} className="viewer fixed inset-0 z-30 text-white outline-none" data-theme="dark"
      onKeyDown={(e) => { if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); if (e.key === 'Enter' && e.target === e.currentTarget) setChrome(!chrome) }} tabIndex={-1}>
      <div ref={backdrop} aria-hidden className="fade absolute inset-0 bg-black" />
      <div ref={stage} className="absolute inset-0">
        <Pager list={list} index={index} onStep={(n) => { setShow(false); go(n) }} onTap={() => { setShow(false); setChrome((c) => !c) }} onDismiss={dismiss} controls={visible}
          onZoom={(z) => { if (z) setChrome(false) }} onLong={(x, y) => { tap(); setMenu({ x, y, width: 0, height: 0 }) }}
          onPull={(p) => { if (backdrop.current) backdrop.current.style.opacity = String(1 - p * 0.75) }} />
      </div>

      {visible && (
        <>
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 px-3 pt-[calc(var(--top)+8px)] [&>*]:pointer-events-auto">
            <GlassKey label="Back" round className="chip-in" onClick={dismiss}><Back /></GlassKey>
            <Glass material="crystal" className="chip-in flex min-h-12 min-w-0 flex-col justify-center rounded-full px-5">
              <p className="truncate text-[13px] leading-tight font-semibold">{when.toLocaleDateString(undefined, { dateStyle: 'medium' })}</p>
              <p className="text-[11px] leading-tight text-white/80">{when.toLocaleTimeString(undefined, { timeStyle: 'short' })} · {index + 1} of {list.length.toLocaleString()}</p>
            </Glass>
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-[calc(var(--bottom)+12px)] z-20 flex items-center justify-center gap-2 [&>*]:pointer-events-auto" role="toolbar" aria-label="Photo actions">
            <GlassKey label="Share" round className="bar-in" onClick={() => shareItems([item])}><Share /></GlassKey>
            <Glass material="adaptive" className="bar-in flex rounded-full">
              {!context.trash && <button type="button" data-press="" className="tool !min-h-12" aria-label={favourite ? 'Remove from favourites' : 'Add to favourites'} onClick={like}><span key={burst} className={favourite && burst ? 'pop' : ''}><Heart filled={favourite} /></span></button>}
              {item.kind === 'image' && !context.trash && <button type="button" data-press="" className="tool !min-h-12" aria-label="Edit" onClick={() => setEditing(true)}><Edit /></button>}
              <button type="button" data-press="" className="tool !min-h-12" aria-label="Details" onClick={() => setInfo(true)}><Info /></button>
              {context.trash && <button type="button" data-press="" className="tool !min-h-12 !basis-24 text-sm" aria-label="Restore" onClick={() => { restoreItems([item]); say('Restored') }}>Restore</button>}
            </Glass>
            <GlassKey label={context.trash || context.hidden ? 'Delete permanently' : 'Delete'} round className="bar-in" onClick={erase}><Trash /></GlassKey>
            <GlassKey label="More options" round className="bar-in" aria-haspopup="menu" onClick={(e) => setMenu(anchorOf(e))}><More /></GlassKey>
          </div>
        </>
      )}
      {menu && <GlassMenu dark label={longPress ? 'Photo menu' : 'More options'} anchor={menu} items={longPress ? [...quick, ...actions] : actions} onClose={() => setMenu(null)} />}

      {info && (
        <Sheet dark title="Details" onClose={() => setInfo(false)}>
          <dl className="panel grid grid-cols-2 gap-x-3 gap-y-4 p-4 text-sm">
            {([
              ['File name', item.name],
              ['Date and time', new Date(item.date).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' })],
              ['Dimensions', item.width && item.height ? `${item.width} × ${item.height}` : 'Unknown'],
              ['File size', formatSize(item.size)],
              ['Type', item.mime],
              ...(item.kind === 'video' ? [['Duration', formatDuration(item.duration)]] : []),
              ['Location', item.path ? item.path + item.name : 'Not available'],
              ...([['Camera', exif.camera], ['Lens', exif.lens], ['Aperture', exif.aperture], ['Shutter', exif.exposure], ['ISO', exif.iso], ['Focal length', exif.focal]] as [string, string | undefined][]).filter((r): r is [string, string] => Boolean(r[1])),
            ] as [string, string][]).map(([k, v]) => (
              <div key={k} className={k === 'File name' || k === 'Date and time' || k === 'Location' || k === 'Camera' || k === 'Lens' ? 'col-span-2' : ''}><dt className="text-xs text-muted">{k}</dt><dd className="break-all">{v}</dd></div>
            ))}
          </dl>
          {!context.trash && <GlassKey material="layered" className="mt-4" onClick={() => { setInfo(false); setRenaming(true) }}>Rename file</GlassKey>}
        </Sheet>
      )}
      <Confirm slide open={erasing} title="Permanently delete this item?" text="The file is removed from your device for every app. This can’t be undone." action="Delete" onClose={() => setErasing(false)} onConfirm={() => { setErasing(false); deleteForever([item]) }} />
      <Prompt open={renaming} title="Rename file" label="File name" action="Rename" initial={item.name} onClose={() => setRenaming(false)} onSubmit={async (value) => {
        const ext = item.name.match(/\.[A-Za-z0-9]+$/)?.[0] ?? ''
        const name = value.replace(/[\\/:*?"<>|]/g, '').trim()
        if (!name) return 'Enter a name.'
        const r = await native.rename({ uri: item.uri, name: /\.[A-Za-z0-9]+$/.test(name) ? name : name + ext }).catch(() => null)
        setRenaming(false)
        if (r?.done) { say('Renamed'); refresh() } else say('Could not rename')
      }} />
      {editing && <Suspense fallback={null}><Editor item={item} onClose={() => setEditing(false)} /></Suspense>}
      {picking && <AlbumPicker dark ids={[item.id]} from={context.album} onClose={() => setPicking(false)} />}
    </div>
  )
}

type Pointers = Map<number, { x: number; y: number }>
type PagerProps = { list: MediaItem[]; index: number; onStep: (n: number) => void; onTap: () => void; onDismiss: () => void; controls: boolean; onZoom: (zoomed: boolean) => void; onLong: (x: number, y: number) => void; onPull: (progress: number) => void }
function Pager({ list, index, onStep, onTap, onDismiss, controls, onZoom, onLong, onPull }: PagerProps) {
  const [zoom, setZoom] = useState({ s: 1, x: 0, y: 0 })
  const [drag, setDrag] = useState({ x: 0, y: 0 })
  const [moving, setMoving] = useState(false)
  const pointers = useRef<Pointers>(new Map())
  const g = useRef({ x: 0, y: 0, zoom, dist: 0, mid: { x: 0, y: 0 }, moved: false, axis: '', lastTap: 0, tapTimer: 0, long: 0 })
  const item = list[index]
  useEffect(() => { setZoom({ s: 1, x: 0, y: 0 }); setDrag({ x: 0, y: 0 }) }, [item.id])
  useEffect(() => () => { clearTimeout(g.current.tapTimer); clearTimeout(g.current.long) }, [])
  useEffect(() => onZoom(zoom.s > 1), [zoom.s > 1])
  useEffect(() => onPull(Math.min(1, drag.y / 360)), [drag.y])

  const clampZoom = (s: number, x: number, y: number) => {
    const scale = Math.min(8, Math.max(1, s))
    const mx = (innerWidth * (scale - 1)) / 2, my = (innerHeight * (scale - 1)) / 2
    return { s: scale, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) }
  }
  const center = (p: { x: number; y: number }) => ({ x: p.x - innerWidth / 2, y: p.y - innerHeight / 2 })
  const two = () => {
    const [a, b] = [...pointers.current.values()]
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: center({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) }
  }
  const down = (e: RPointerEvent) => {
    if ((e.target as Element).closest('[data-controls]')) return
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const s = g.current
    clearTimeout(s.long)
    if (pointers.current.size === 1) {
      Object.assign(s, { x: e.clientX, y: e.clientY, zoom, moved: false, axis: '' })
      const { clientX, clientY } = e
      s.long = window.setTimeout(() => { s.moved = true; clearTimeout(s.tapTimer); onLong(clientX, clientY) }, 480)
    }
    else if (pointers.current.size === 2) { Object.assign(s, two(), { zoom, moved: true }); setDrag({ x: 0, y: 0 }) }
    setMoving(true)
  }
  const move = (e: RPointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const s = g.current
    if (pointers.current.size >= 2) {
      if (item.kind === 'video') return
      const now = two(), k = Math.min(8, Math.max(1, s.zoom.s * (now.dist / s.dist))) / s.zoom.s
      // Keeps the point between the fingers under the fingers.
      setZoom(clampZoom(s.zoom.s * k, now.mid.x - (s.mid.x - s.zoom.x) * k, now.mid.y - (s.mid.y - s.zoom.y) * k))
      return
    }
    const dx = e.clientX - s.x, dy = e.clientY - s.y
    if (Math.hypot(dx, dy) > 8) { s.moved = true; clearTimeout(s.long) }
    if (!s.moved) return
    if (zoom.s > 1) setZoom(clampZoom(zoom.s, s.zoom.x + dx, s.zoom.y + dy))
    else {
      s.axis ||= Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
      const edge = (dx > 0 && index === 0) || (dx < 0 && index === list.length - 1)
      setDrag(s.axis === 'x' ? { x: edge ? dx * 0.3 : dx, y: 0 } : { x: 0, y: Math.max(0, dy) })
    }
  }
  const up = (e: RPointerEvent) => {
    if (!pointers.current.delete(e.pointerId)) return
    const s = g.current
    clearTimeout(s.long)
    if (pointers.current.size === 1) {
      const [p] = [...pointers.current.values()]
      Object.assign(s, { x: p.x, y: p.y, zoom, moved: true })
      return
    }
    setMoving(false)
    if (e.type === 'pointercancel') return setDrag({ x: 0, y: 0 })
    if (!s.moved) {
      const now = Date.now()
      clearTimeout(s.tapTimer)
      if (now - s.lastTap < 280 && item.kind === 'image') {
        s.lastTap = 0
        const c = center({ x: e.clientX, y: e.clientY })
        setZoom(zoom.s > 1 ? { s: 1, x: 0, y: 0 } : clampZoom(2.5, -c.x * 1.5, -c.y * 1.5))
      } else {
        s.lastTap = now
        s.tapTimer = window.setTimeout(onTap, item.kind === 'image' ? 280 : 0)
      }
    } else if (s.axis === 'x' && Math.abs(drag.x) > innerWidth * 0.18) onStep(drag.x < 0 ? 1 : -1)
    else if (s.axis === 'y' && drag.y > 120) onDismiss()
    setDrag({ x: 0, y: 0 })
  }

  return (
    <div data-testid="pager" className="absolute inset-0 touch-none overflow-hidden" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onContextMenu={(e) => e.preventDefault()}>
      {[-1, 0, 1].map((o) => {
        const it = list[index + o]
        if (!it) return null
        return (
          <div key={it.id} aria-hidden={o !== 0} className={`pane absolute inset-0 ${moving ? '' : 'transition-transform duration-(--time-panel) ease-(--spring-panel)'}`} style={{ transform: `translate(calc(${o * 100}% + ${o * 16 + drag.x}px), ${drag.y}px) scale(${o === 0 ? 1 - Math.min(0.28, drag.y / 1100) : 1})` }}>
            {it.kind === 'video'
              ? <Video item={it} active={o === 0} controls={controls} />
              : <Photo item={it} zoom={o === 0 ? zoom : undefined} moving={moving} />}
          </div>
        )
      })}
    </div>
  )
}

/** Thumbnail first, then a screen-sized copy, then the original once the viewer zooms in. */
const Photo = memo(function Photo({ item, zoom, moving }: { item: MediaItem; zoom?: { s: number; x: number; y: number }; moving: boolean }) {
  const thumb = useThumb(item)
  const [screen, setScreen] = useState('')
  const [full, setFull] = useState('')
  const [failed, setFailed] = useState(false)
  const zoomed = (zoom?.s ?? 1) > 1.4
  useEffect(() => {
    let live = true
    if (item.mime === 'image/gif') setScreen(fileUrl(item.uri))
    else native.preview({ uri: item.uri, size: Math.min(2560, Math.round(Math.max(innerWidth, innerHeight) * devicePixelRatio)) })
      .then(async ({ path }) => {
        // Decode before swapping, so the sharper copy never flashes in half-drawn.
        const im = new Image(); im.src = fileUrl(path); await im.decode().catch(() => {})
        if (live) setScreen(im.src)
      }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [item.uri])
  useEffect(() => {
    if (!zoomed || full || item.mime === 'image/gif') return
    let live = true
    // Capped at 4096 px: larger copies risk running a WebView out of texture memory.
    native.preview({ uri: item.uri, size: Math.min(4096, Math.max(item.width, item.height, 2560)) }).then(({ path }) => { if (live) setFull(fileUrl(path)) }).catch(() => {})
    return () => { live = false }
  }, [zoomed])
  if (failed) return <div className="grid size-full place-items-center px-8 text-center text-sm text-white/70">This photo can no longer be opened. It may have been moved or deleted.</div>
  return (
    <img src={(zoomed && full) || screen || thumb.src} alt={item.name} draggable={false}
      className={`size-full object-contain ${moving ? '' : 'transition-transform duration-200'}`}
      style={zoom && { transform: `translate(${zoom.x}px,${zoom.y}px) scale(${zoom.s})` }} />
  )
})

const Video = memo(function Video({ item, active, controls }: { item: MediaItem; active: boolean; controls: boolean }) {
  const thumb = useThumb(item)
  const ref = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(item.duration / 1000)
  const [volume, setVolume] = useState(100)
  const [failed, setFailed] = useState(false)
  useEffect(() => { if (!active) ref.current?.pause() }, [active])
  useEffect(() => { if (ref.current) { ref.current.volume = volume / 100; ref.current.muted = volume === 0 } }, [volume])
  useEffect(() => {
    const pause = () => { if (document.hidden) ref.current?.pause() }
    document.addEventListener('visibilitychange', pause)
    return () => document.removeEventListener('visibilitychange', pause)
  }, [])
  const toggle = () => { const v = ref.current!; if (v.paused) v.play().catch(() => setFailed(true)); else v.pause() }
  if (!active) return <img src={thumb.src} alt="" className="size-full object-contain" />
  return (
    <div className="relative size-full">
      <video ref={ref} src={fileUrl(item.uri)} poster={thumb.src} playsInline preload="metadata" className="size-full object-contain"
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => { if (isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration) }} onError={() => setFailed(true)} />
      {failed ? (
        <div data-controls className="absolute inset-x-0 bottom-24 text-center text-sm">
          <p>This video can’t be played here.</p>
          <button className="mt-2 min-h-11 underline" onClick={() => native.openWith({ uri: item.uri, mime: item.mime }).catch(() => say('No app can play this video'))}>Open in another app</button>
        </div>
      ) : !playing && (
        <div data-controls className="absolute top-1/2 left-1/2 -translate-1/2"><GlassKey material="refract" label="Play" round className="!size-20" onClick={toggle}><Play filled /></GlassKey></div>
      )}
      {controls && !failed && (
        <div data-controls className="absolute inset-x-3 bottom-[calc(var(--bottom)+76px)]">
          <Glass material="frost" className="bar-in p-3">
            <div className="flex items-center gap-3">
              <div role="group" aria-label="Playback" className="flex gap-2">
                <GlassKey round label={playing ? 'Pause' : 'Play'} onClick={toggle}>{playing ? <Pause /> : <Play />}</GlassKey>
                <GlassKey round label={volume ? 'Mute' : 'Unmute'} onClick={() => setVolume(volume ? 0 : 100)}>{volume ? <Volume /> : <Mute />}</GlassKey>
              </div>
              <span className="ml-auto text-xs tabular-nums">{formatDuration(time * 1000)} / {formatDuration(duration * 1000)}</span>
            </div>
            <div className="slider mt-2"><RangeSlider color="#d9d9de" label="Seek" min={0} max={Math.max(1, Math.round(duration * 10))} value={Math.round(time * 10)} onChange={(v) => { if (ref.current) ref.current.currentTime = v / 10; setTime(v / 10) }} /></div>
            <div className="slider mt-1"><RangeSlider color="#d9d9de" label="Volume" value={volume} onChange={setVolume} /></div>
          </Glass>
        </div>
      )}
    </div>
  )
})
