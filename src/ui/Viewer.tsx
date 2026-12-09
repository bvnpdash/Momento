import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassCard } from '@/components/liquid-glass'
import { GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuTrigger } from '@/components/liquid-glass/glass-dropdown-menu'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { fileUrl, native } from '@/lib/bridge'
import { useBack } from '@/lib/back'
import { formatDuration, formatSize } from '@/lib/logic'
import { editAlbum, isVault, removeFromAlbum, setFavourite, setHidden, useStore, vaultKey } from '@/lib/store'
import { tap } from '@/lib/haptics'
import type { MediaItem } from '@/lib/types'
import { AlbumPicker, deleteForever, eraseFromVault, moveToTrash, restoreFromVault, say, shareItems } from './actions'
import { Confirm, IconButton, Sheet } from './common'
import { Back, Heart, Mute, Pause, Play, Share, Volume, More } from './icons'
import { useThumb } from './Thumb'

export type ViewerContext = { album?: string; hidden?: boolean; trash?: boolean; vault?: boolean }
type Props = { list: MediaItem[]; start: string; from?: DOMRect; context: ViewerContext; onClose: () => void; onPrivate: (items: MediaItem[]) => void }

const preview = (item: MediaItem, size: number) => (isVault(item) ? native.vaultPreview({ id: vaultKey(item), size }) : native.preview({ uri: item.uri, size }))

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function Viewer({ list, start, from, context, onClose, onPrivate }: Props) {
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
  const favourite = useStore((s) => Boolean(item) && s.meta.favourites.includes(item.id))
  const [burst, setBurst] = useState(0)
  const [show, setShow] = useState(false)
  const reduce = useStore((s) => s.meta.settings.reduceEffects)
  const stage = useRef<HTMLDivElement>(null)
  useBack(true, onClose)
  // Decrypted copies made for viewing are deleted as soon as the viewer closes.
  useEffect(() => () => { if (context.vault) native.vaultWipe().catch(() => {}) }, [])
  useEffect(() => { if (!item) onClose(); else if (item.id !== id) setId(item.id) }, [item?.id])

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
            <div className="flex gap-2">
              {!context.trash && !context.vault && (
                <IconButton label={favourite ? 'Remove from favourites' : 'Add to favourites'} onClick={() => { tap(); setFavourite([item.id], !favourite); if (!favourite) setBurst((b) => b + 1) }}>
                  <span key={burst} className={favourite && burst ? 'pop' : ''}><Heart filled={favourite} /></span>
                </IconButton>
              )}
              {!context.vault && <IconButton label="Share" onClick={() => shareItems([item])}><Share /></IconButton>}
              <GlassDropdownMenu>
                <GlassDropdownMenuTrigger asChild><GlassButton aria-label="More options" size="lg" className="w-12 !px-0"><More /></GlassButton></GlassDropdownMenuTrigger>
                <GlassDropdownMenuContent align="end">
                  <GlassDropdownMenuItem onSelect={() => { setShow(true); setChrome(false) }}>Slideshow</GlassDropdownMenuItem>
                  <GlassDropdownMenuItem onSelect={() => setInfo(true)}>View details</GlassDropdownMenuItem>
                  {!context.trash && !context.vault && <GlassDropdownMenuItem onSelect={() => setPicking(true)}>{context.album ? 'Move to album' : 'Add to album'}</GlassDropdownMenuItem>}
                  {context.album && <GlassDropdownMenuItem onSelect={() => { editAlbum(context.album!, { cover: item.id }); say('Album cover changed') }}>Use as cover</GlassDropdownMenuItem>}
                  {context.album && <GlassDropdownMenuItem onSelect={() => removeFromAlbum(context.album!, [item.id])}>Remove from album</GlassDropdownMenuItem>}
                  {item.kind === 'image' && !context.vault && <GlassDropdownMenuItem onSelect={() => native.setWallpaper({ uri: item.uri, mime: item.mime }).catch(() => say('No app can set this as wallpaper'))}>Set as wallpaper</GlassDropdownMenuItem>}
                  {context.vault && <GlassDropdownMenuItem onSelect={() => restoreFromVault([item])}>Move out of vault</GlassDropdownMenuItem>}
                  {!context.trash && !context.vault && <GlassDropdownMenuItem onSelect={() => (context.hidden ? setHidden([item.id], false) : onPrivate([item]))}>{context.hidden ? 'Unhide' : 'Make private'}</GlassDropdownMenuItem>}
                  <GlassDropdownMenuItem destructive onSelect={() => (context.trash || context.hidden || context.vault ? setErasing(true) : moveToTrash([item]))}>{context.trash || context.hidden || context.vault ? 'Delete permanently' : 'Delete'}</GlassDropdownMenuItem>
                </GlassDropdownMenuContent>
              </GlassDropdownMenu>
            </div>
          </div>
          {item.kind === 'image' && (
            <p className="fade pointer-events-none absolute inset-x-0 bottom-[calc(var(--bottom)+20px)] text-center text-xs text-white/80 [text-shadow:0_0_6px_#000]">
              {new Date(item.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
            </p>
          )}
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
              ['Location', context.vault ? 'Encrypted inside MOMENTO' : item.path ? item.path + item.name : 'Not available'],
            ] as [string, string][]).map(([k, v]) => (
              <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className="break-all">{v}</dd></div>
            ))}
          </dl>
        </Sheet>
      )}
      <Confirm slide open={erasing} title="Permanently delete this item?" text={context.vault ? 'The encrypted file is erased from MOMENTO. This can’t be undone.' : 'The file is removed from your device for every app. This can’t be undone.'} action="Delete" onClose={() => setErasing(false)} onConfirm={() => { setErasing(false); if (context.vault) eraseFromVault([item]); else deleteForever([item]) }} />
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
          <div key={it.id} aria-hidden={o !== 0} className={`absolute inset-0 ${moving ? '' : 'transition-transform duration-200'}`} style={{ transform: `translate(calc(${o * 100}% + ${o * 16 + drag.x}px), ${drag.y}px)` }}>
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
function Photo({ item, zoom, moving }: { item: MediaItem; zoom?: { s: number; x: number; y: number }; moving: boolean }) {
  const thumb = useThumb(item)
  const [screen, setScreen] = useState('')
  const [full, setFull] = useState('')
  const [failed, setFailed] = useState(false)
  const zoomed = (zoom?.s ?? 1) > 1.4
  useEffect(() => {
    let live = true
    if (item.mime === 'image/gif' && !isVault(item)) setScreen(fileUrl(item.uri))
    else if (item.mime === 'image/gif') native.vaultOpen({ id: vaultKey(item) }).then(({ path }) => { if (live) setScreen(fileUrl(path)) }).catch(() => { if (live) setFailed(true) })
    else preview(item, Math.min(2560, Math.round(Math.max(innerWidth, innerHeight) * devicePixelRatio)))
      .then(({ path }) => { if (live) setScreen(fileUrl(path)) }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [item.uri])
  useEffect(() => {
    if (!zoomed || full || item.mime === 'image/gif') return
    let live = true
    // Capped at 8192 px, above which a WebView runs out of texture and memory.
    preview(item, Math.min(8192, Math.max(item.width, item.height, 2560))).then(({ path }) => { if (live) setFull(fileUrl(path)) }).catch(() => {})
    return () => { live = false }
  }, [zoomed])
  if (failed) return <div className="grid size-full place-items-center px-8 text-center text-sm text-white/70">This photo can no longer be opened. It may have been moved or deleted.</div>
  return (
    <img src={(zoomed && full) || screen || thumb.src} alt={item.name} draggable={false}
      className={`size-full object-contain ${moving ? '' : 'transition-transform duration-200'}`}
      style={zoom && { transform: `translate(${zoom.x}px,${zoom.y}px) scale(${zoom.s})` }} />
  )
}

function Video({ item, active, controls }: { item: MediaItem; active: boolean; controls: boolean }) {
  const thumb = useThumb(item)
  const ref = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(item.duration / 1000)
  const [volume, setVolume] = useState(100)
  const reduce = useStore((s) => s.meta.settings.reduceEffects)
  const [failed, setFailed] = useState(false)
  // A vault video is decrypted to a private temporary file the first time it is played.
  const vault = isVault(item)
  const [src, setSrc] = useState(vault ? '' : fileUrl(item.uri))
  useEffect(() => {
    if (!vault || !active || src) return
    let live = true
    native.vaultOpen({ id: vaultKey(item) }).then(({ path }) => { if (live) setSrc(fileUrl(path)) }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [active])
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
      <video ref={ref} src={src || undefined} poster={thumb.src} playsInline preload="metadata" className="size-full object-contain"
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => { if (isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration) }} onError={() => setFailed(true)} />
      {failed ? (
        <div data-controls className="absolute inset-x-0 bottom-24 text-center text-sm">
          <p>This video can’t be played here.</p>
          {!vault && <button className="mt-2 min-h-11 underline" onClick={() => native.openWith({ uri: item.uri, mime: item.mime }).catch(() => say('No app can play this video'))}>Open in another app</button>}
        </div>
      ) : vault && !src ? (
        <p role="status" className="absolute inset-x-0 bottom-24 text-center text-sm text-white/80">Decrypting…</p>
      ) : !playing && (
        <button data-controls aria-label="Play" onClick={toggle} className="absolute top-1/2 left-1/2 grid size-16 -translate-1/2 place-items-center rounded-full bg-black/50"><Play filled /></button>
      )}
      {controls && !failed && (
        <div data-controls className="absolute inset-x-3 bottom-[calc(var(--bottom)+12px)]">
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
}
