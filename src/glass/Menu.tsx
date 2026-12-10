import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useBack } from '@/lib/back'
import { Glass } from './Glass'
import { SPRING, springTo } from './motion'

export type MenuItem = { label: string; icon?: ReactNode; danger?: boolean; checked?: boolean; run: () => void }
export type Anchor = { x: number; y: number; width: number; height: number }
export const anchorOf = (e: { currentTarget: Element }): Anchor => e.currentTarget.getBoundingClientRect()

/** A menu that grows out of the control (or the touch point) that opened it, and returns into it. */
export function GlassMenu({ anchor, items, label, dark, onClose }: { anchor: Anchor; items: MenuItem[]; label: string; dark?: boolean; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null)
  const closing = useRef(false)
  const from = useRef('')
  useLayoutEffect(() => {
    const el = panel.current!
    const w = el.offsetWidth, h = el.offsetHeight, pad = 12
    const cx = anchor.x + anchor.width / 2, cy = anchor.y + anchor.height / 2
    const above = cy > innerHeight / 2
    const left = Math.max(pad, Math.min(innerWidth - w - pad, cx - w / 2))
    const top = Math.max(pad, Math.min(innerHeight - h - pad, above ? anchor.y - h - 10 : anchor.y + anchor.height + 10))
    el.style.left = `${left}px`
    el.style.top = `${top}px`
    el.style.transformOrigin = `${cx - left}px ${above ? h : 0}px`
    from.current = `translateY(${above ? 14 : -14}px) scale(${Math.max(0.2, anchor.width / w)}, ${Math.max(0.12, anchor.height / h)})`
    springTo(el, [{ transform: from.current, opacity: 0.2, borderRadius: '999px' }, { transform: 'none', opacity: 1 }], SPRING.travel)
    el.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
  }, [])
  const close = (then?: () => void) => {
    if (closing.current) return
    closing.current = true
    const done = () => { onClose(); then?.() }
    const a = panel.current?.animate([{ transform: 'none', opacity: 1 }, { transform: from.current, opacity: 0 }], { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150, easing: 'ease-in', fill: 'forwards' })
    if (a) a.onfinish = done
    else done()
  }
  useBack(true, close)
  useEffect(() => {
    const prior = document.activeElement as HTMLElement | null
    return () => prior?.focus?.({ preventScroll: true })
  }, [])
  return createPortal(
    <div className="fixed inset-0 z-[60] text-fg" data-theme={dark ? 'dark' : undefined} onPointerDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); close() } }}>
      <div ref={panel} className="absolute">
        <Glass material="frost" role="menu" aria-label={label} className="menu">
          {items.map((it) => (
            <button key={it.label} type="button" role={it.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={it.checked} data-press="" className={`menu-item ${it.danger ? 'danger' : ''}`} onClick={() => close(it.run)}>
              <span className="min-w-0 flex-1 truncate">{it.label}</span>
              {it.checked ? <span aria-hidden className="menu-dot" /> : it.icon}
            </button>
          ))}
        </Glass>
      </div>
    </div>,
    document.body,
  )
}
