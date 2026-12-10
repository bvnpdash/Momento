import { useEffect, useLayoutEffect, useRef, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { tap } from '@/lib/haptics'
import { Glass, useLens } from './Glass'
import { createSpring, SPRING } from './motion'
import { paintTone, toneOf } from './tone'

export type NavItem<T extends string> = { value: T; label: string; icon: ReactNode }

/**
 * The floating navigation: a refracting pill with a lens that travels between destinations,
 * stretching with its speed. Drag along the bar to carry the lens; let go to choose.
 */
export function FloatingNav<T extends string>({ items, value, onChange }: { items: NavItem<T>[]; value: T; onChange: (v: T) => void }) {
  const bar = useRef<HTMLDivElement>(null)
  const lens = useRef<HTMLSpanElement>(null)
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const spring = useRef<ReturnType<typeof createSpring> | null>(null)
  const drag = useRef({ on: false, x: 0, moved: false, swallow: false })
  const index = Math.max(0, items.findIndex((i) => i.value === value))
  useLens(lens, { strength: 18, bezel: 14, dispersion: 0.18 })

  const slot = () => (bar.current ? (bar.current.clientWidth - 12) / items.length : 0)
  useLayoutEffect(() => {
    spring.current ??= createSpring(index * slot(), SPRING.travel, (x, v) => {
      const el = lens.current
      if (!el) return
      const stretch = Math.min(0.35, Math.abs(v) / 2400)
      el.style.transform = `translateX(${x}px) scale(${1 + stretch}, ${1 - stretch * 0.45})`
    })
    if (!lens.current!.style.transform) spring.current.jump(index * slot())
    else spring.current.set(index * slot())
  }, [index])
  useEffect(() => () => spring.current?.stop(), [])

  // Adaptive: the pill takes the tint of the photograph that is under it.
  useEffect(() => {
    let timer = 0
    const sample = () => {
      const el = bar.current
      if (!el) return
      const b = el.getBoundingClientRect()
      const img = document.elementsFromPoint(b.x + b.width / 2, b.y + b.height / 2).find((n) => !el.parentElement!.contains(n) && n.closest('.tile, .cover'))?.closest('.tile, .cover')?.querySelector('img')
      if (img) paintTone(el.parentElement, toneOf(img))
      else el.parentElement!.style.removeProperty('--adapt')
    }
    const later = () => { clearTimeout(timer); timer = window.setTimeout(sample, 140) }
    addEventListener('scroll', later, { capture: true, passive: true })
    timer = window.setTimeout(sample, 600)
    return () => { clearTimeout(timer); removeEventListener('scroll', later, { capture: true }) }
  }, [value])

  const at = (clientX: number) => {
    const b = bar.current!.getBoundingClientRect()
    return Math.min((items.length - 1) * slot(), Math.max(0, clientX - b.left - 6 - slot() / 2))
  }
  const down = (e: RPointerEvent) => { Object.assign(drag.current, { on: true, x: e.clientX, moved: false, swallow: false }) }
  const move = (e: RPointerEvent) => {
    const d = drag.current
    if (!d.on) return
    if (!d.moved && Math.abs(e.clientX - d.x) < 8) return
    if (!d.moved) { d.moved = true; bar.current!.setPointerCapture(e.pointerId); lens.current!.dataset.held = '1' }
    spring.current?.set(at(e.clientX))
  }
  const up = (e: RPointerEvent) => {
    const d = drag.current
    if (!d.on) return
    d.on = false
    delete lens.current!.dataset.held
    if (!d.moved) return
    d.swallow = true
    const next = Math.round(at(e.clientX) / slot())
    spring.current?.set(next * slot())
    if (items[next].value !== value) { tap(); onChange(items[next].value) }
  }

  return (
    <nav aria-label="Main" className="nav fixed bottom-[calc(var(--bottom)+10px)] left-1/2 z-10 -translate-x-1/2">
      <div ref={bar} className="relative flex touch-none p-1.5" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <Glass material="adaptive" aria-hidden className="!absolute inset-0 rounded-full" />
        {items.map((it, n) => (
          <button key={it.value} ref={(el) => { buttons.current[n] = el }} type="button" aria-current={it.value === value ? 'page' : undefined} className="nav-item"
            onClick={() => { if (drag.current.swallow) { drag.current.swallow = false; return } tap(); onChange(it.value) }}>
            {it.icon}
            <span>{it.label}</span>
          </button>
        ))}
        <span ref={lens} aria-hidden className="nav-lens" style={{ width: `calc((100% - 12px) / ${items.length})` }} />
      </div>
    </nav>
  )
}
