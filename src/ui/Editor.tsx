import { useEffect, useRef, useState } from 'react'
import { GlassButton } from '@/components/liquid-glass'
import { fileUrl, native } from '@/lib/bridge'
import { useBack } from '@/lib/back'
import { refresh } from '@/lib/store'
import type { MediaItem } from '@/lib/types'
import { say } from './actions'
import { IconButton } from './common'
import { Back, Flip, Rotate } from './icons'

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
  <button {...p} aria-pressed={on} className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-medium ${on ? 'bg-white text-black' : 'bg-white/15 text-white'}`}>{children}</button>
)

/** Edits a copy: the original file is never touched. */
export default function Editor({ item, onClose }: { item: MediaItem; onClose: () => void }) {
  useBack(true, onClose)
  const [edit, setEdit] = useState<Edit>(START)
  const [tab, setTab] = useState<'crop' | 'adjust' | 'looks'>('crop')
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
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
    const id = requestAnimationFrame(() => draw(canvas.current!, img, edit, 1400))
    return () => cancelAnimationFrame(id)
  }, [img, edit])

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

  const slider = (label: string, key: 'brightness' | 'contrast' | 'saturation' | 'warmth') => (
    <label className="flex items-center gap-3 text-sm">
      <span className="w-24 shrink-0">{label}</span>
      <input type="range" min={-100} max={100} value={edit[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} className="h-11 min-w-0 flex-1 accent-white" aria-label={label} />
      <span className="w-9 text-right text-xs tabular-nums text-white/70">{edit[key]}</span>
    </label>
  )

  return (
    <div role="dialog" aria-modal aria-label="Edit photo" data-theme="dark" className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      <header className="flex items-center gap-3 px-3 pt-[calc(var(--top)+8px)] pb-2">
        <IconButton label="Close editor" onClick={onClose}><Back /></IconButton>
        <h1 className="flex-1 text-lg font-semibold">Edit</h1>
        {changed && <button className="min-h-11 px-3 text-sm text-white/70" onClick={() => setEdit(START)}>Reset</button>}
        <GlassButton size="lg" disabled={!img || !changed || saving} onClick={save}>{saving ? 'Saving…' : 'Save copy'}</GlassButton>
      </header>
      <div className="grid min-h-0 flex-1 place-items-center p-3">
        {failed ? <p className="text-sm text-white/70">This photo can’t be edited.</p>
          : img ? <canvas ref={canvas} aria-label="Preview" className="max-h-full max-w-full object-contain" />
          : <div className="skeleton size-40 rounded-xl bg-white/10" role="status" aria-label="Loading" />}
      </div>
      <div className="px-3 pb-[calc(var(--bottom)+12px)]">
        <div className="min-h-36 py-2">
          {tab === 'crop' && (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Chip aria-label="Rotate" onClick={() => set({ turns: (edit.turns + 3) % 4 })}><span className="flex items-center gap-1.5"><Rotate />Rotate</span></Chip>
                <Chip aria-label="Flip" on={edit.flip} onClick={() => set({ flip: !edit.flip })}><span className="flex items-center gap-1.5"><Flip />Flip</span></Chip>
              </div>
              <div className="scroller flex gap-2 overflow-x-auto" role="group" aria-label="Crop shape">
                {ASPECTS.map(([name, v]) => <Chip key={name} on={edit.aspect === v} onClick={() => set({ aspect: v })}>{name}</Chip>)}
              </div>
            </div>
          )}
          {tab === 'adjust' && <div>{slider('Brightness', 'brightness')}{slider('Contrast', 'contrast')}{slider('Saturation', 'saturation')}{slider('Warmth', 'warmth')}</div>}
          {tab === 'looks' && <div className="scroller flex gap-2 overflow-x-auto py-6" role="group" aria-label="Looks">{Object.entries(LOOKS).map(([k, [name]]) => <Chip key={k} on={edit.look === k} onClick={() => set({ look: k })}>{name}</Chip>)}</div>}
        </div>
        <div role="tablist" aria-label="Editing tools" className="flex justify-center gap-2">
          {([['crop', 'Crop'], ['adjust', 'Adjust'], ['looks', 'Looks']] as const).map(([k, name]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`min-h-11 flex-1 rounded-full text-sm font-semibold ${tab === k ? 'bg-white/20' : 'text-white/60'}`}>{name}</button>
          ))}
        </div>
      </div>
    </div>
  )
}
