import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { GlassButton } from '@/components/liquid-glass'
import { fileUrl, native } from '@/lib/bridge'
import { useBack } from '@/lib/back'
import { FILTERS, FULL, NO_ADJUST, coverScale, cropForRatio, dragCrop, filterCss, frameSize, type Adjust, type Crop, type Handle } from '@/lib/edit'
import { refresh } from '@/lib/store'
import type { MediaItem } from '@/lib/types'
import { say } from './actions'
import { Confirm, IconButton } from './common'
import { Close, FlipH, RotateL, RotateR } from './icons'

type Geo = { quarter: number; flip: boolean; angle: number }
type Ratio = number | 'orig' | null
const MAX = 4096
const RATIOS: [string, Ratio][] = [['Free', null], ['Original', 'orig'], ['1:1', 1], ['4:3', 4 / 3], ['3:4', 3 / 4], ['16:9', 16 / 9]]
const ADJUSTMENTS: [keyof Adjust, string][] = [['brightness', 'Brightness'], ['contrast', 'Contrast'], ['saturation', 'Saturation'], ['warmth', 'Warmth']]
const CORNERS: [Handle, string][] = [['tl', '-left-6 -top-6'], ['tr', '-right-6 -top-6'], ['bl', '-left-6 -bottom-6'], ['br', '-right-6 -bottom-6']]

/** Draws the picture turned, flipped and straightened into a frame of fw × fh. `k` converts picture pixels to frame pixels. */
function paint(ctx: CanvasRenderingContext2D, img: HTMLImageElement, fw: number, fh: number, g: Geo, k: number) {
  ctx.save()
  ctx.translate(fw / 2, fh / 2)
  ctx.rotate((g.angle * Math.PI) / 180)
  const s = coverScale(fw, fh, g.angle)
  ctx.scale(s * (g.flip ? -1 : 1), s)
  ctx.rotate((g.quarter * Math.PI) / 2)
  ctx.drawImage(img, (-img.naturalWidth * k) / 2, (-img.naturalHeight * k) / 2, img.naturalWidth * k, img.naturalHeight * k)
  ctx.restore()
}

function Slider({ label, value, min, max, step = 1, onChange }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-3 text-sm">
      <span className="w-24 shrink-0">{label}</span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-8 min-w-0 flex-1 accent-white" />
      <span className="w-10 text-right tabular-nums text-white/70">{value}</span>
    </label>
  )
}

const lockFor = (r: Ratio, f: { w: number; h: number }) => (r === null ? null : r === 'orig' ? f.w / f.h : r)
const freshCrop = (r: Ratio, f: { w: number; h: number }): Crop => { const l = lockFor(r, f); return l === null ? FULL : cropForRatio(f.w, f.h, l) }
const isFull = (c: Crop) => c.w > 0.999 && c.h > 0.999

const chip = (on: boolean) => `shrink-0 rounded-full border px-3.5 py-1.5 text-sm ${on ? 'border-white bg-white text-black' : 'border-white/30 text-white'}`

export function Editor({ item, onClose }: { item: MediaItem; onClose: () => void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [failed, setFailed] = useState(false)
  const [geo, setGeo] = useState<Geo>({ quarter: 0, flip: false, angle: 0 })
  const [crop, setCrop] = useState<Crop>(FULL)
  const [ratio, setRatio] = useState<Ratio>(null)
  const [tab, setTab] = useState<'crop' | 'adjust' | 'filters'>('crop')
  const [adjust, setAdjust] = useState<Adjust>(NO_ADJUST)
  const [filter, setFilter] = useState('None')
  const [saving, setSaving] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [room, setRoom] = useState({ w: 300, h: 400 })
  const area = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ handle: Handle; x: number; y: number; crop: Crop } | null>(null)

  const fr = img ? frameSize(img.naturalWidth, img.naturalHeight, geo.quarter) : { w: 4, h: 3 }
  const d = Math.min(room.w / fr.w, room.h / fr.h)
  const dw = Math.max(1, Math.floor(fr.w * d)), dh = Math.max(1, Math.floor(fr.h * d))
  const lock = lockFor(ratio, fr)
  const dirty = geo.quarter !== 0 || geo.flip || geo.angle !== 0 || !isFull(crop) || filter !== 'None' || ADJUSTMENTS.some(([key]) => adjust[key] !== 0)

  useEffect(() => {
    let live = true
    native.preview({ uri: item.uri, size: MAX }).then(({ path }) => {
      const im = new Image()
      im.onload = () => live && setImg(im)
      im.onerror = () => live && setFailed(true)
      im.src = fileUrl(path)
    }).catch(() => live && setFailed(true))
    return () => { live = false }
  }, [item.uri])

  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    const measure = () => setRoom({ w: Math.max(80, el.clientWidth - 24), h: Math.max(80, el.clientHeight - 16) })
    measure()
    const watcher = new ResizeObserver(measure)
    watcher.observe(el)
    return () => watcher.disconnect()
  }, [])

  useEffect(() => {
    const c = canvas.current
    if (!c || !img) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    c.width = Math.round(dw * dpr); c.height = Math.round(dh * dpr)
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, c.width, c.height)
    paint(ctx, img, c.width, c.height, geo, c.width / fr.w)
  }, [img, geo, dw, dh]) // eslint-disable-line react-hooks/exhaustive-deps

  const requestClose = () => (dirty && !saving ? setLeaving(true) : onClose())
  useBack(true, requestClose)

  const grab = (handle: Handle) => (e: RPointerEvent) => {
    e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { handle, x: e.clientX, y: e.clientY, crop }
  }
  const move = (e: RPointerEvent) => {
    const g = drag.current
    if (g) setCrop(dragCrop(g.crop, g.handle, (e.clientX - g.x) / dw, (e.clientY - g.y) / dh, lock, fr.w, fr.h))
  }
  const release = () => { drag.current = null }

  const reset = () => { setGeo({ quarter: 0, flip: false, angle: 0 }); setAdjust(NO_ADJUST); setFilter('None'); setRatio(null); setCrop(FULL) }
  // A new frame shape or ratio starts a fresh crop, set here so the box never lags a render behind.
  const turn = (by: number) => {
    if (!img) return
    const quarter = (geo.quarter + by + 4) % 4
    setGeo((g) => ({ ...g, quarter }))
    setCrop(freshCrop(ratio, frameSize(img.naturalWidth, img.naturalHeight, quarter)))
  }
  const chooseRatio = (r: Ratio) => { setRatio(r); setCrop(freshCrop(r, fr)) }

  async function save() {
    if (!img || saving) return
    setSaving(true)
    try {
      const cw = Math.max(1, Math.round(crop.w * fr.w)), ch = Math.max(1, Math.round(crop.h * fr.h))
      const out = document.createElement('canvas')
      out.width = cw; out.height = ch
      const ctx = out.getContext('2d')
      if (!ctx) throw new Error('canvas')
      ctx.filter = filterCss(filter, adjust)
      ctx.translate(-crop.x * fr.w, -crop.y * fr.h)
      paint(ctx, img, fr.w, fr.h, geo, 1)
      const blob = await new Promise<Blob>((ok, no) => out.toBlob((b) => (b ? ok(b) : no(new Error('encode'))), 'image/jpeg', 0.92))
      const data = await new Promise<string>((ok, no) => {
        const reader = new FileReader()
        reader.onload = () => ok(String(reader.result).split(',')[1] ?? '')
        reader.onerror = () => no(reader.error)
        reader.readAsDataURL(blob)
      })
      const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14)
      await native.saveImage({ data, name: `${item.name.replace(/\.[^.]+$/, '')}-edited-${stamp}.jpg` })
      say('Saved a copy to Pictures/MOMENTO')
      refresh()
      onClose()
    } catch {
      say("Couldn't save the edit")
      setSaving(false)
    }
  }

  const box = { left: crop.x * dw, top: crop.y * dh, width: crop.w * dw, height: crop.h * dh }
  return (
    <div role="dialog" aria-modal="true" aria-label="Edit photo" className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      <header className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2 pt-[max(env(safe-area-inset-top),12px)]">
        <IconButton label="Cancel" onClick={requestClose}><Close /></IconButton>
        <button className="text-sm text-white/70 disabled:opacity-30" disabled={!dirty} onClick={reset}>Reset</button>
        <GlassButton size="lg" aria-label="Save copy" disabled={!img || saving || !dirty} onClick={save}>{saving ? 'Saving…' : 'Save copy'}</GlassButton>
      </header>

      <div ref={area} className="flex min-h-0 flex-1 items-center justify-center">
        {failed ? <p className="px-8 text-center text-white/80">This photo can't be edited here.</p> : !img ? <p className="text-white/60" role="status">Loading…</p> : (
          <div className="relative" style={{ width: dw, height: dh }}>
            <div className="absolute inset-0 overflow-hidden">
              <canvas ref={canvas} aria-label="Photo preview" style={{ width: dw, height: dh, filter: filterCss(filter, adjust) }} />
              <div className="pointer-events-none absolute border border-white" style={{ ...box, boxShadow: '0 0 0 9999px rgba(0,0,0,0.55)' }} />
            </div>
            {tab === 'crop' && (
              <div data-testid="crop-box" className="absolute touch-none" style={box} onPointerDown={grab('move')} onPointerMove={move} onPointerUp={release} onPointerCancel={release}>
                {CORNERS.map(([handle, place]) => (
                  <div key={handle} className={`absolute h-12 w-12 touch-none ${place}`} onPointerDown={grab(handle)} onPointerMove={move} onPointerUp={release} onPointerCancel={release}>
                    <span className="absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-sm bg-white" />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="shrink-0 space-y-3 px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-3">
        <div className="min-h-[7.5rem] space-y-3">
          {tab === 'crop' && (
            <>
              <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Crop shape">
                {RATIOS.map(([label, value]) => <button key={label} aria-pressed={ratio === value} className={chip(ratio === value)} onClick={() => chooseRatio(value)}>{label}</button>)}
              </div>
              <div className="flex items-center gap-3">
                <IconButton label="Rotate left" onClick={() => turn(-1)}><RotateL /></IconButton>
                <IconButton label="Rotate right" onClick={() => turn(1)}><RotateR /></IconButton>
                <IconButton label="Flip horizontally" onClick={() => setGeo((g) => ({ ...g, flip: !g.flip }))}><FlipH /></IconButton>
                <div className="min-w-0 flex-1"><Slider label="Straighten" min={-45} max={45} step={0.5} value={geo.angle} onChange={(angle) => setGeo((g) => ({ ...g, angle }))} /></div>
              </div>
            </>
          )}
          {tab === 'adjust' && ADJUSTMENTS.map(([key, label]) => <Slider key={key} label={label} min={-100} max={100} value={adjust[key]} onChange={(v) => setAdjust((a) => ({ ...a, [key]: v }))} />)}
          {tab === 'filters' && (
            <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filters">
              {Object.keys(FILTERS).map((name) => <button key={name} aria-pressed={filter === name} className={chip(filter === name)} onClick={() => setFilter(name)}>{name}</button>)}
            </div>
          )}
        </div>
        <div role="tablist" aria-label="Editing tools" className="flex justify-center gap-2">
          {(['crop', 'adjust', 'filters'] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={`${chip(tab === t)} capitalize`} onClick={() => setTab(t)}>{t}</button>)}
        </div>
      </div>

      <Confirm open={leaving} title="Discard your edits?" text="Nothing has been saved yet." action="Discard" onClose={() => setLeaving(false)} onConfirm={() => { setLeaving(false); onClose() }} />
    </div>
  )
}
