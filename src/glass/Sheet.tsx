import { useEffect, useRef, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useBack } from '@/lib/back'
import { Glass } from './Glass'
import { createSpring, SPRING, springTo } from './motion'

/**
 * A floating pane of glass. Its handle drags it: down moves it away, up stretches it a little
 * against resistance, and letting go springs it back or throws it off the screen.
 */
export function Sheet({ title, dark, onClose, children }: { title: string; dark?: boolean; onClose: () => void; children: ReactNode }) {
  const pane = useRef<HTMLDivElement>(null)
  const scrim = useRef<HTMLDivElement>(null)
  const closing = useRef(false)
  const drag = useRef({ on: false, y: 0, last: 0, at: 0, speed: 0, offset: 0 })
  const spring = useRef<ReturnType<typeof createSpring> | null>(null)
  const paint = (y: number) => {
    const el = pane.current
    if (!el) return
    drag.current.offset = y
    el.style.transform = y >= 0 ? `translateY(${y}px)` : `translateY(${y * 0.15}px) scale(${1 + y / 4000}, ${1 - y / 1600})`
    if (scrim.current) scrim.current.style.opacity = String(1 - Math.min(0.8, Math.max(0, y) / (el.offsetHeight || 1)))
  }
  const close = () => {
    if (closing.current) return
    closing.current = true
    spring.current?.stop()
    const el = pane.current!
    const a = el.animate([{ transform: el.style.transform || 'none' }, { transform: `translateY(${el.offsetHeight + 40}px)` }], { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' })
    scrim.current?.animate([{ opacity: scrim.current.style.opacity || 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' })
    a.onfinish = onClose
  }
  useBack(true, close)
  useEffect(() => {
    const prior = document.activeElement as HTMLElement | null
    spring.current = createSpring(0, SPRING.panel, paint)
    springTo(pane.current!, [{ transform: 'translateY(105%) scale(.94, 1.04)' }, { transform: 'none' }])
    pane.current!.focus({ preventScroll: true })
    return () => { spring.current?.stop(); prior?.focus?.({ preventScroll: true }) }
  }, [])
  const down = (e: RPointerEvent) => {
    if (!e.isPrimary) return
    e.currentTarget.setPointerCapture(e.pointerId)
    spring.current?.stop()
    Object.assign(drag.current, { on: true, y: e.clientY - drag.current.offset, last: e.clientY, at: e.timeStamp, speed: 0 })
  }
  const move = (e: RPointerEvent) => {
    const d = drag.current
    if (!d.on) return
    d.speed = (e.clientY - d.last) / Math.max(1, e.timeStamp - d.at)
    d.last = e.clientY; d.at = e.timeStamp
    paint(e.clientY - d.y)
  }
  const up = () => {
    const d = drag.current
    if (!d.on) return
    d.on = false
    if (d.offset > 130 || (d.speed > 0.6 && d.offset > 20)) return close()
    spring.current?.jump(d.offset)
    spring.current?.set(0)
  }
  return createPortal(
    <div className="fixed inset-0 z-[45] flex items-end text-fg" data-theme={dark ? 'dark' : undefined}>
      <div ref={scrim} aria-hidden className="scrim fade absolute inset-0" onClick={close} />
      <div ref={pane} tabIndex={-1} role="dialog" aria-modal aria-label={title} className="relative mx-2 mb-[calc(var(--bottom)+8px)] flex max-h-[78%] w-full outline-none" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close() } }}>
        <Glass material="frost" className="sheet-glass flex min-h-0 w-full flex-col">
          <div className="shrink-0 cursor-grab touch-none px-5 pt-2.5 pb-2" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
            <div aria-hidden className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-fg/30" />
            <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          </div>
          <div className="scroller min-h-0 overflow-y-auto overscroll-contain px-5 pb-5 select-text">{children}</div>
        </Glass>
      </div>
    </div>,
    document.body,
  )
}
