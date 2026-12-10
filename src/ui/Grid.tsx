import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { formatDuration, layoutRows, visibleRange, type Row } from '@/lib/logic'
import { update, useStore } from '@/lib/store'
import { tap } from '@/lib/haptics'
import type { MediaItem } from '@/lib/types'
import { Thumb } from './Thumb'
import { Glass } from '@/glass/Glass'
import { Heart } from './icons'

export type Selection = { ids: Set<string>; set: (ids: Set<string>) => void }
type Props = { items: MediaItem[]; selection: Selection; onOpen: (item: MediaItem, from: DOMRect) => void; header?: ReactNode; grouping?: boolean; onPosition?: (label: string, scrolled: boolean) => void }

/** A virtualized grid inside its own scroller: only the rows near the screen exist in the DOM. */
export function Grid({ items, selection, onOpen, header, grouping, onPosition }: Props) {
  const settings = useStore((s) => s.meta.settings)
  const favourites = useStore((s) => s.meta.favourites)
  const fav = useMemo(() => new Set(favourites), [favourites])
  const scroller = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ width: window.innerWidth, height: window.innerHeight, top: 0, offset: 0 })
  const measure = () => {
    const s = scroller.current, b = body.current
    if (!s || !b) return
    const next = { width: b.clientWidth, height: s.clientHeight, top: s.scrollTop, offset: b.offsetTop }
    // Re-render only when the window of rows can change, not on every scrolled pixel.
    setView((v) => (v.width === next.width && v.height === next.height && v.offset === next.offset && Math.abs(v.top - next.top) < 120 ? v : next))
  }
  useLayoutEffect(measure)
  useEffect(() => {
    const o = new ResizeObserver(measure)
    o.observe(scroller.current!)
    return () => o.disconnect()
  }, [])
  const layout = useMemo(() => layoutRows(items, { columns: settings.columns, gap: settings.gap, width: view.width, grouping: grouping ?? settings.grouping, groupBy: settings.groupBy }), [items, settings.columns, settings.gap, settings.grouping, settings.groupBy, view.width, grouping])
  const from = view.top - view.offset
  // Tells the header which date is at the top of the screen.
  useEffect(() => {
    if (!onPosition) return
    let label = ''
    for (const r of layout.rows) {
      if (r.top > from + 90) break
      if (r.type === 'header') label = r.label
    }
    onPosition(label, view.top > 56)
  }, [from, layout, view.top])
  const [start, end] = visibleRange(layout.rows, from - 600, from + view.height + 600)

  const press = useRef<{ timer: number; x: number; y: number; long: boolean }>({ timer: 0, x: 0, y: 0, long: false })
  const selecting = selection.ids.size > 0
  const flip = (ids: string[]) => {
    const next = new Set(selection.ids)
    const all = ids.every((i) => next.has(i))
    ids.forEach((i) => (all ? next.delete(i) : next.add(i)))
    selection.set(next)
  }
  const cancel = () => clearTimeout(press.current.timer)

  // Drag after a long press to select a run of photos; near the edge the list scrolls.
  const index = useMemo(() => new Map(items.map((it, n) => [it.id, n])), [items])
  const drag = useRef({ on: false, anchor: 0, base: new Set<string>(), y: 0 })
  const run = (to: number) => {
    const d = drag.current
    const [a, b] = d.anchor < to ? [d.anchor, to] : [to, d.anchor]
    selection.set(new Set([...d.base, ...items.slice(a, b + 1).map((i) => i.id)]))
  }
  useEffect(() => {
    const s = scroller.current!
    const stop = (e: TouchEvent) => { if (drag.current.on && e.cancelable) e.preventDefault() }
    s.addEventListener('touchmove', stop, { passive: false })
    const t = window.setInterval(() => { const d = drag.current; if (d.on && d.y) s.scrollTop += d.y }, 32)
    return () => { s.removeEventListener('touchmove', stop); clearInterval(t) }
  }, [])

  // Pinch to change the number of columns.
  const pinch = useRef(0)
  const gap2 = (t: React.TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)

  // Timeline scrubber: drag the right edge to jump through a large library; a label shows the date under the thumb.
  const [scrub, setScrub] = useState<{ f: number; label: string } | null>(null)
  const labelAt = (rows: readonly Row[], pos: number) => {
    let i = Math.min(rows.length - 1, visibleRange(rows, pos, pos)[0])
    while (i < rows.length - 1 && rows[i].type !== 'tiles') i++
    const r = rows[i]
    return r && r.type === 'tiles' ? new Date(r.items[0].date).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : ''
  }
  const scrubTo = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = scroller.current
    if (!s) return
    const box = e.currentTarget.getBoundingClientRect()
    const f = Math.min(1, Math.max(0, (e.clientY - box.top) / box.height))
    s.scrollTop = f * (s.scrollHeight - s.clientHeight)
    setScrub({ f, label: labelAt(layout.rows, f * layout.height) })
  }
  const canScrub = items.length > 80 && !selecting

  return (
    <div className="relative h-full">
    <div ref={scroller} onScroll={measure} className="scroller h-full overflow-x-clip overflow-y-auto overscroll-contain"
      onTouchStart={(e) => { if (e.touches.length === 2) { pinch.current = gap2(e.touches); cancel() } }}
      onTouchMove={(e) => {
        if (e.touches.length !== 2 || !pinch.current) return
        const r = gap2(e.touches) / pinch.current, c = settings.columns
        const next = r > 1.3 ? c - 1 : r < 0.77 ? c + 1 : c
        if (next !== c && next >= 2 && next <= 6) { pinch.current = gap2(e.touches); tap(); update((m) => ({ settings: { ...m.settings, columns: next } })) }
      }}
      onTouchEnd={() => { pinch.current = 0 }}>
      <div style={{ height: 'var(--page-top, 0px)' }} />
      {header}
      <div ref={body} className="relative" style={{ height: layout.height }}>
        {layout.rows.slice(start, end).map((row) =>
          row.type === 'header' ? (
            <div key={row.key} className="absolute inset-x-0 flex items-end justify-between px-4 pb-2" style={{ top: row.top, height: row.height }}>
              <h2 className="text-[13px] font-semibold tracking-wide">{row.label}</h2>
              {selecting && <button className="min-h-11 px-2 text-[13px] text-muted" onClick={() => flip(row.ids)}>{row.ids.every((i) => selection.ids.has(i)) ? 'Deselect' : 'Select'}</button>}
            </div>
          ) : (
            <div key={row.key} className="absolute inset-x-0 flex" style={{ top: row.top, gap: settings.gap }}>
              {row.items.map((item) => {
                const on = selection.ids.has(item.id)
                return (
                  <button
                    key={item.id}
                    data-id={item.id}
                    aria-label={`${item.kind === 'video' ? 'Video' : 'Photo'} ${item.name}`}
                    aria-pressed={selecting ? on : undefined}
                    className="tile relative shrink-0 overflow-hidden"
                    style={{ width: layout.tile, height: layout.tile, borderRadius: on ? 22 : settings.gap ? Math.min(14, 6 + settings.gap * 2) : 0 }}
                    onPointerDown={(e) => {
                      const p = press.current
                      cancel()
                      if (!e.isPrimary) return
                      Object.assign(p, { x: e.clientX, y: e.clientY, long: false })
                      p.timer = window.setTimeout(() => { p.long = true; tap(); drag.current = { on: true, anchor: index.get(item.id) ?? 0, base: new Set(selection.ids), y: 0 }; selection.set(new Set([...selection.ids, item.id])) }, 420)
                    }}
                    onPointerMove={(e) => {
                      const d = drag.current
                      if (d.on) {
                        const n = index.get(document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-id]')?.getAttribute('data-id') ?? '')
                        if (n !== undefined) run(n)
                        const box = scroller.current!.getBoundingClientRect()
                        d.y = e.clientY < box.top + 90 ? -14 : e.clientY > box.bottom - 120 ? 14 : 0
                        return
                      }
                      if (Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10) cancel()
                    }}
                    onPointerUp={() => { cancel(); drag.current.on = false; drag.current.y = 0 }}
                    onPointerCancel={() => { cancel(); drag.current.on = false; drag.current.y = 0 }}
                    onContextMenu={(e) => e.preventDefault()}
                    onClick={(e) => {
                      if (press.current.long) { press.current.long = false; return }
                      if (selecting) flip([item.id])
                      else onOpen(item, e.currentTarget.getBoundingClientRect())
                    }}
                  >
                    <div className={`size-full overflow-hidden transition-[scale,border-radius] duration-(--time-travel) ease-(--spring-travel) ${on ? 'scale-[0.88] rounded-[18px]' : ''}`}><Thumb item={item} /></div>
                    {item.kind === 'video' && <span className="absolute right-1.5 bottom-1 text-[11px] font-semibold text-white [text-shadow:0_0_4px_#000]">{formatDuration(item.duration)}</span>}
                    {fav.has(item.id) && !selecting && <span className="absolute bottom-1 left-1 scale-[0.6] text-white drop-shadow"><Heart filled /></span>}
                    {selecting && <span aria-hidden className={`pick ${on ? 'pick-on' : 'pick-off'}`} />}
                  </button>
                )
              })}
            </div>
          ),
        )}
      </div>
      <div className="h-[calc(96px+var(--bottom))]" />
    </div>
    {canScrub && (
      <div aria-hidden className="absolute top-[calc(var(--top)+84px)] right-0 bottom-[calc(var(--bottom)+96px)] z-10 w-8 touch-none"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); scrubTo(e) }} onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) scrubTo(e) }}
        onPointerUp={() => setScrub(null)} onPointerCancel={() => setScrub(null)}>
        <div className="absolute inset-y-0 right-1.5 w-1 rounded-full bg-muted/25" />
        {scrub && (
          <>
            <div className="absolute right-0 size-4 -translate-y-1/2 rounded-full bg-fg" style={{ top: `${scrub.f * 100}%` }} />
            <div className="absolute right-9 -translate-y-1/2" style={{ top: `${scrub.f * 100}%` }}><Glass material="crystal" className="rounded-full px-4 py-2 text-xs font-semibold whitespace-nowrap">{scrub.label}</Glass></div>
          </>
        )}
      </div>
    )}
    </div>
  )
}
