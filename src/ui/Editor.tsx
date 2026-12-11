import { useEffect, useRef, useState } from 'react'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { Glass, GlassKey } from '@/glass/Glass'
import { PeelButton } from '@/peel/peel'
import { Films } from '@/peel/films'
import { fileUrl, native } from '@/lib/bridge'
import { useBack } from '@/lib/back'
import { refresh } from '@/lib/store'
import type { MediaItem } from '@/lib/types'
import { say } from './actions'
import { Back, Compare, Contrast, Crop, Drop, Flip, Rotate, Sliders, Sun, Wand, Warmth } from './icons'
import { useThumb } from './Thumb'

type Edit = { turns: number; flip: boolean; aspect: number; brightness: number; contrast: number; saturation: number; warmth: number; look: string }
const START: Edit = { turns: 0, flip: false, aspect: 0, brightness: 0, contrast: 0, saturation: 0, warmth: 0, look: 'none' }
const ASPECTS: [string, number][] = [['Original', 0], ['1:1', 1], ['4:5', 0.8], ['4:3', 4 / 3], ['3:4', 0.75], ['16:9', 16 / 9], ['9:16', 9 / 16]]
const LOOKS: Record<string, [string, string]> = {
  none: ['Original', ''], vivid: ['Vivid', 'saturate(1.5) contrast(1.1)'], warm: ['Warm', 'sepia(.35) saturate(1.2)'], cool: ['Cool', 'hue-rotate(-12deg) saturate(1.1) brightness(1.03)'],
  fade: ['Fade', 'contrast(.85) brightness(1.1) saturate(.8)'], mono: ['Mono', 'grayscale(1) contrast(1.1)'], noir: ['Noir', 'grayscale(1) contrast(1.4) brightness(.9)'],
}
const MAX_SAVE = 4096

function draw(canvas: HTMLCanvasElement, img: HTMLImageElement, e: Edit, maxSide: number) {
  const turns = e.turns % 4, odd = turns % 2 === 1
  const sw = odd ? img.naturalHeight : img.naturalWidth, sh = odd ? img.naturalWidth : img.naturalHeight
  let cw = sw, ch = sh
  if (e.aspect) { if (sw / sh > e.aspect) cw = sh * e.aspect; else ch = sw / e.aspect }
  const scale = Math.min(1, maxSide / Math.max(cw, ch))
  canvas.width = Math.max(1, Math.round(cw * scale)); canvas.height = Math.max(1, Math.round(ch * scale))
  const ctx = canvas.getContext('2d')!
  ctx.save()
  ctx.filter = `brightness(${1 + e.brightness / 100}) contrast(${1 + e.contrast / 100}) saturate(${1 + e.saturation / 100}) ${LOOKS[e.look]?.[1] ?? ''}`
  ctx.scale(scale, scale)
  ctx.translate(-(sw - cw) / 2, -(sh - ch) / 2)
  ctx.translate(sw / 2, sh / 2)
  if (e.flip) ctx.scale(-1, 1)
  ctx.rotate((turns * Math.PI) / 2)
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2)
  ctx.restore()
  if (e.warmth) {
    ctx.globalCompositeOperation = 'soft-light'
    ctx.fillStyle = e.warmth > 0 ? `rgba(255,150,0,${(e.warmth / 100) * 0.6})` : `rgba(0,120,255,${(-e.warmth / 100) * 0.6})`
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.globalCompositeOperation = 'source-over'
  }
}

const Chip = ({ on, children, ...p }: { on?: boolean; children: React.ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="button" data-press="" {...p} aria-pressed={on} className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-medium transition-[background-color,color,scale] duration-(--time-tap) ease-(--spring-tap) ${on ? 'bg-white text-black' : 'bg-white/12 text-white shadow-[inset_1px_1px_0_-.4px_rgb(255_255_255/.35)]'}`}>{children}</button>
)

type Key = 'brightness' | 'contrast' | 'saturation' | 'warmth'
const TOOLS: [Key, string, () => React.ReactNode][] = [['brightness', 'Brightness', () => <Sun />], ['contrast', 'Contrast', () => <Contrast />], ['saturation', 'Saturation', () => <Drop />], ['warmth', 'Warmth', () => <Warmth />]]
const TABS = [['crop', 'Crop', () => <Crop />], ['adjust', 'Adjust', () => <Sliders />], ['looks', 'Looks', () => <Wand />]] as const

/** Edits a copy: the original file is never touched. */
export default function Editor({ item, onClose }: { item: MediaItem; onClose: () => void }) {
  useBack(true, onClose)
  const [edit, setEdit] = useState<Edit>(START)
  const [tab, setTab] = useState<'crop' | 'adjust' | 'looks'>('crop')
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [tool, setTool] = useState<Key>('brightness')
  const [comparing, setComparing] = useState(false)
  const thumb = useThumb(item)
  const set = (patch: Partial<Edit>) => setEdit((e) => ({ ...e, ...patch }))
  const changed = JSON.stringify(edit) !== JSON.stringify(START)

  useEffect(() => {
    let live = true
    native.preview({ uri: item.uri, size: Math.min(MAX_SAVE, Math.max(item.width, item.height, 2048)) })
      .then(async ({ path }) => {
        const im = new Image()
        im.src = fileUrl(path)
        await im.decode()
        if (live) setImg(im)
      })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [item.uri])

  useEffect(() => {
    if (!img || !canvas.current) return
    // Comparing keeps the crop and rotation, so only the look changes under the finger.
    const shown = comparing ? { ...START, turns: edit.turns, flip: edit.flip, aspect: edit.aspect } : edit
    const id = requestAnimationFrame(() => draw(canvas.current!, img, shown, 1400))
    return () => cancelAnimationFrame(id)
  }, [img, edit, comparing])

  const save = async () => {
    if (!img || saving) return
    setSaving(true)
    try {
      const out = document.createElement('canvas')
      draw(out, img, edit, MAX_SAVE)
      const blob = await new Promise<Blob>((ok, no) => out.toBlob((b) => (b ? ok(b) : no(new Error('encode'))), 'image/jpeg', 0.92))
      const data = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => no(r.error); r.readAsDataURL(blob) })
      await native.saveImage({ data, name: `${item.name.replace(/\.[^.]+$/, '')}_edited.jpg` })
      say('Saved a copy', { description: 'The original is unchanged. Copies go to Pictures/Momento.' })
      refresh()
      onClose()
    } catch {
      say('Could not save the copy')
      setSaving(false)
    }
  }

  const active = TOOLS.find((t) => t[0] === tool)!
  const at = TABS.findIndex((t) => t[0] === tab)

  return (
    <div role="dialog" aria-modal aria-label="Edit photo" data-theme="dark" className="screen fixed inset-0 z-50 flex flex-col bg-black text-white">
      <Films>
      <header className="flex items-center gap-2 px-3 pt-[calc(var(--top)+8px)] pb-2">
        <GlassKey label="Close editor" round onClick={onClose}><Back /></GlassKey>
        <h1 className="flex-1 truncate pl-1 text-lg font-semibold">Edit</h1>
        {changed && <GlassKey className="chip-in !px-4" onClick={() => setEdit(START)}>Reset</GlassKey>}
      </header>
      <div className="relative grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] place-items-center p-3">
        {failed ? <p className="text-sm text-white/70">This photo can’t be edited.</p>
          : img ? <canvas ref={canvas} aria-label="Preview" className="max-h-full max-w-full rounded-2xl object-contain" />
          : <div className="skeleton-glass size-40 rounded-[32px]" role="status" aria-label="Loading" />}
        {comparing && <Glass material="crystal" className="chip-in !absolute top-5 rounded-full px-4 py-1.5 text-xs font-semibold">Before</Glass>}
        {changed && (
          <div className="absolute right-4 bottom-4">
            <GlassKey material="refract" round label="Hold to compare with the original" aria-pressed={comparing} className="chip-in touch-none"
              onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setComparing(true) }} onPointerUp={() => setComparing(false)} onPointerCancel={() => setComparing(false)}
              onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') setComparing(true) }} onKeyUp={() => setComparing(false)} onContextMenu={(e) => e.preventDefault()}><Compare /></GlassKey>
          </div>
        )}
      </div>
      <div className="flex flex-col items-center gap-2 px-3 pb-[calc(var(--bottom)+12px)]">
        <Glass material="frost" className="w-full max-w-md px-3 py-3">
          <div className="flex min-h-36 flex-col justify-center">
            {tab === 'crop' && (
              <div key="crop" className="chip-in space-y-2">
                <div className="flex items-center justify-center gap-2">
                  <Chip aria-label="Rotate" onClick={() => set({ turns: (edit.turns + 3) % 4 })}><Rotate />Rotate</Chip>
                  <Chip aria-label="Flip" on={edit.flip} onClick={() => set({ flip: !edit.flip })}><Flip />Flip</Chip>
                </div>
                <div className="scroller flex gap-2 overflow-x-auto py-1" role="group" aria-label="Crop shape">
                  {ASPECTS.map(([name, v]) => <Chip key={name} on={edit.aspect === v} onClick={() => set({ aspect: v })}>{name}</Chip>)}
                </div>
              </div>
            )}
            {tab === 'adjust' && (
              <div key="adjust" className="chip-in space-y-3">
                <div className="flex justify-around" role="group" aria-label="Adjustment">
                  {TOOLS.map(([k, name, icon]) => (
                    <button key={k} type="button" data-press="" aria-pressed={tool === k} onClick={() => setTool(k)} className="flex min-w-16 flex-col items-center gap-1 text-[11px] font-medium">
                      <span className={`grid size-11 place-items-center rounded-full transition-[background-color,color,scale] duration-(--time-travel) ease-(--spring-travel) ${tool === k ? 'scale-110 bg-white text-black' : 'bg-white/12 shadow-[inset_1px_1px_0_-.4px_rgb(255_255_255/.4)]'}`}>{icon()}</span>
                      <span className={edit[k] ? 'underline underline-offset-4' : 'text-white/75'}>{name}</span>
                    </button>
                  ))}
                </div>
                <div className="slider px-1"><RangeSlider key={tool} label={active[1]} min={-100} max={100} value={edit[tool]} onChange={(v) => set({ [tool]: v })} color="#d9d9de" /></div>
              </div>
            )}
            {tab === 'looks' && (
              <div key="looks" className="chip-in scroller flex gap-3 overflow-x-auto py-1" role="group" aria-label="Looks">
                {Object.entries(LOOKS).map(([k, [name, filter]]) => (
                  <button key={k} type="button" data-press="" aria-label={name} aria-pressed={edit.look === k} onClick={() => set({ look: k })} className="flex shrink-0 flex-col items-center gap-1.5 text-xs transition-[scale] duration-(--time-tap) ease-(--spring-tap)">
                    <span className={`relative block size-[72px] overflow-hidden rounded-[22px] ${edit.look === k ? 'ring-2 ring-white ring-offset-2 ring-offset-black/40' : ''}`}>
                      {thumb.src && <img src={thumb.src} alt="" className="size-full object-cover" style={{ filter }} />}
                      <span aria-hidden className="absolute inset-0 rounded-[inherit] shadow-[inset_1px_1px_0_-.3px_rgb(255_255_255/.7),inset_0_10px_16px_-12px_#fff]" />
                    </span>
                    {name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </Glass>
        <Glass material="adaptive" role="tablist" aria-label="Editing tools" className="flex w-full max-w-xs rounded-full p-1.5">
          <span aria-hidden className="absolute inset-y-1.5 left-1.5 w-[calc((100%-12px)/3)] rounded-full bg-white/18 shadow-[inset_1px_1px_0_-.4px_rgb(255_255_255/.6),inset_0_0_10px_-4px_#fff] transition-transform duration-(--time-travel) ease-(--spring-travel)" style={{ transform: `translateX(${at * 100}%)` }} />
          {TABS.map(([k, name, icon]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`relative flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-full text-sm font-semibold ${tab === k ? 'text-white' : 'text-white/70'}`}>{icon()}{name}</button>
          ))}
        </Glass>
        {/* Brand-new button: it wears a protective film that can be peeled off by its tab. */}
        {/* A disabled fieldset disables the button inside it, so the button's own source needs no change. */}
        <fieldset className="peel-save" disabled={!img || !changed || saving}><PeelButton label={saving ? 'Saving…' : 'Save copy'} onPress={save} /></fieldset>
      </div>
      </Films>
    </div>
  )
}
