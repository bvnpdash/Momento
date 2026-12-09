import { lazy, memo, Suspense, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { GlassButtonGroup, GlassButtonGroupItem, GlassCard } from '@/components/liquid-glass'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { fileUrl, native } from '@/lib/bridge'
import { useBack } from '@/lib/back'
import { formatDuration, formatSize } from '@/lib/logic'
import { editAlbum, refresh, removeFromAlbum, setFavourite, setHidden, useStore } from '@/lib/store'
import { tap } from '@/lib/haptics'
import type { Exif, MediaItem } from '@/lib/types'
import { AlbumPicker, deleteForever, moveToTrash, restoreItems, say, shareItems } from './actions'
import { Confirm, IconButton, Prompt, Sheet } from './common'
import { Back, Trash, Edit, Heart, Info, Mute, Pause, Play, Share, Volume, More } from './icons'
import { useThumb } from './Thumb'

export type ViewerContext = { album?: string; hidden?: boolean; trash?: boolean }
type Props = { list: MediaItem[]; start: string; from?: DOMRect; context: ViewerContext; onClose: () => void; onHide: (items: MediaItem[]) => void }

const Editor = lazy(() => import('./Editor'))
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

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
  const [menu, setMenu] = useState(false)
  const reduce = useStore((s) => s.meta.settings.reduceEffects)
  const stage = useRef<HTMLDivElement>(null)
  useBack(true, onClose)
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
    if (!el || !from || reduced()) return
    const scale = Math.max(from.width / innerWidth, from.height / innerHeight)
    const x = from.x + from.width / 2 - innerWidth / 2, y = from.y + from.height / 2 - innerHeight / 2
    el.animate([{ transform: `translate(${x}px,${y}px) scale(${scale})`, opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' })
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

  return (
    <div role="dialog" aria-modal aria-label={item.name} className="fixed inset-0 z-30 bg-black text-white" data-theme="dark"
      onKeyDown={(e) => { if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); if (e.key === 'Enter' && e.target === e.currentTarget) setChrome(!chrome) }} tabIndex={-1} ref={(el) => { if (el && !el.contains(document.activeElement)) el.focus() }}>
      <div ref={stage} className="absolute inset-0">
        <Pager list={list} index={index} onStep={(n) => { setShow(false); go(n) }} onTap={() => { setShow(false); setChrome((c) => !c) }} onDismiss={onClose} controls={chrome} />
      </div>

      {chrome && (
        <>
          <div className="fade absolute inset-x-0 top-0 flex items-center justify-between px-3 pt-[calc(var(--top)+8px)]">
            <IconButton label="Back" onClick={onClose}><Back /></IconButton>
          </div>
          {item.kind === 'image' && (
            <p className="fade pointer-events-none absolute inset-x-0 bottom-[calc(var(--bottom)+84px)] text-center text-xs text-white/80 [text-shadow:0_0_6px_#000]">
              {new Date(item.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
            </p>
          )}
          {menu && (
            <>
              <button aria-label="Close menu" className="absolute inset-0 z-10 cursor-default" onClick={() => setMenu(false)} />
              <div role="menu" className="fade absolute right-3 bottom-[calc(var(--bottom)+84px)] z-20 min-w-52 overflow-hidden rounded-2xl bg-[#1c1c1e] py-1 text-white shadow-2xl ring-1 ring-white/10">
                {([
                  ['Slideshow', true, () => { setShow(true); setChrome(false) }],
                  [context.album ? 'Move to album' : 'Add to album', !context.trash, () => setPicking(true)],
                  ['Use as cover', Boolean(context.album), () => { editAlbum(context.album!, { cover: item.id }); say('Album cover changed') }],
                  ['Remove from album', Boolean(context.album), () => removeFromAlbum(context.album!, [item.id])],
                  ['Set as wallpaper', item.kind === 'image', () => native.setWallpaper({ uri: item.uri, mime: item.mime }).catch(() => say('No app can set this as wallpaper'))],
                  [context.hidden ? 'Unhide' : 'Hide', !context.trash, () => (context.hidden ? setHidden([item.id], false) : onHide([item]))],
                ] as [string, boolean, () => void][]).filter((r) => r[1]).map(([label, , run]) => (
                  <button key={label} role="menuitem" className="block min-h-12 w-full px-5 text-left text-[15px] active:bg-white/10" onClick={() => { setMenu(false); run() }}>{label}</button>
                ))}
                <button role="menuitem" className="block min-h-12 w-full px-5 text-left text-[15px] text-red-500 active:bg-white/10" onClick={() => { setMenu(false); erase() }}>{context.trash || context.hidden ? 'Delete permanently' : 'Delete'}</button>
              </div>
            </>
          )}
          <div className="fade absolute inset-x-0 bottom-[calc(var(--bottom)+12px)] z-20 flex justify-center">
            <GlassButtonGroup aria-label="Photo actions" size="lg">
              {!context.trash && <GlassButtonGroupItem aria-label={favourite ? 'Remove from favourites' : 'Add to favourites'} onClick={() => { tap(); setFavourite([item.id], !favourite); if (!favourite) setBurst((b) => b + 1) }}><span key={burst} className={favourite && burst ? 'pop' : ''}><Heart filled={favourite} /></span></GlassButtonGroupItem>}
              <GlassButtonGroupItem aria-label="Share" onClick={() => shareItems([item])}><Share /></GlassButtonGroupItem>
              {item.kind === 'image' && !context.trash && <GlassButtonGroupItem aria-label="Edit" onClick={() => setEditing(true)}><Edit /></GlassButtonGroupItem>}
              <GlassButtonGroupItem aria-label="Details" onClick={() => setInfo(true)}><Info /></GlassButtonGroupItem>
              {context.trash && <GlassButtonGroupItem aria-label="Restore" onClick={() => { restoreItems([item]); say('Restored') }}>Restore</GlassButtonGroupItem>}
              <GlassButtonGroupItem aria-label={context.trash || context.hidden ? 'Delete permanently' : 'Delete'} onClick={erase}><Trash /></GlassButtonGroupItem>
              <GlassButtonGroupItem aria-label="More options" onClick={() => setMenu((m) => !m)}><More /></GlassButtonGroupItem>
            </GlassButtonGroup>
          </div>
        </>
      )}

      {info && (
        <Sheet title="Details" onClose={() => setInfo(false)}>
          <dl className="space-y-3 text-sm">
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
              <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className="break-all">{v}</dd></div>
            ))}
          </dl>
          {!context.trash && <button className="mt-4 min-h-11 rounded-full bg-surface px-5 text-sm font-semibold" onClick={() => { setInfo(false); setRenaming(true) }}>Rename file</button>}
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
      {picking && <AlbumPicker ids={[item.id]} from={context.album} onClose={() => setPicking(false)} />}
    </div>
  )
}

type Pointers = Map<number, { x: number; y: number }>
function Pager({ list, index, onStep, onTap, onDismiss, controls }: { list: MediaItem[]; index: number; onStep: (n: number) => void; onTap: () => void; onDismiss: () => void; controls: boolean }) {
  const [zoom, setZoom] = useState({ s: 1, x: 0, y: 0 })
  const [drag, setDrag] = useState({ x: 0, y: 0 })
  const [moving, setMoving] = useState(false)
  const pointers = useRef<Pointers>(new Map())
  const g = useRef({ x: 0, y: 0, zoom, dist: 0, mid: { x: 0, y: 0 }, moved: false, axis: '', lastTap: 0, tapTimer: 0 })
  const item = list[index]
  useEffect(() => { setZoom({ s: 1, x: 0, y: 0 }); setDrag({ x: 0, y: 0 }) }, [item.id])
  useEffect(() => () => clearTimeout(g.current.tapTimer), [])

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
    if (pointers.current.size === 1) Object.assign(s, { x: e.clientX, y: e.clientY, zoom, moved: false, axis: '' })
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
    if (Math.hypot(dx, dy) > 8) s.moved = true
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
    <div data-testid="pager" className="absolute inset-0 touch-none overflow-hidden" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} style={{ opacity: 1 - Math.min(0.6, drag.y / 400) }}>
      {[-1, 0, 1].map((o) => {
        const it = list[index + o]
        if (!it) return null
        return (
          <div key={it.id} aria-hidden={o !== 0} className={`pane absolute inset-0 ${moving ? '' : 'transition-transform duration-200'}`} style={{ transform: `translate(calc(${o * 100}% + ${o * 16 + drag.x}px), ${drag.y}px)` }}>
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
  const reduce = useStore((s) => s.meta.settings.reduceEffects)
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
        <button data-controls aria-label="Play" onClick={toggle} className="absolute top-1/2 left-1/2 grid size-16 -translate-1/2 place-items-center rounded-full bg-black/50"><Play filled /></button>
      )}
      {controls && !failed && (
        <div data-controls className="absolute inset-x-3 bottom-[calc(var(--bottom)+84px)]">
          <GlassCard live={!reduce} className="!rounded-3xl !p-3">
            <div className="flex items-center gap-3">
              <GlassButtonGroup aria-label="Playback">
                <GlassButtonGroupItem aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>{playing ? <Pause /> : <Play />}</GlassButtonGroupItem>
                <GlassButtonGroupItem aria-label={volume ? 'Mute' : 'Unmute'} onClick={() => setVolume(volume ? 0 : 100)}>{volume ? <Volume /> : <Mute />}</GlassButtonGroupItem>
              </GlassButtonGroup>
              <span className="ml-auto text-xs tabular-nums">{formatDuration(time * 1000)} / {formatDuration(duration * 1000)}</span>
            </div>
            <div className="slider mt-2"><RangeSlider label="Seek" min={0} max={Math.max(1, Math.round(duration * 10))} value={Math.round(time * 10)} onChange={(v) => { if (ref.current) ref.current.currentTime = v / 10; setTime(v / 10) }} /></div>
            <div className="slider mt-1"><RangeSlider label="Volume" value={volume} onChange={setVolume} /></div>
          </GlassCard>
        </div>
      )}
    </div>
  )
})
