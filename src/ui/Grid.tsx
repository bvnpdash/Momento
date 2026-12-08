import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { formatDuration, layoutRows, visibleRange } from '@/lib/logic'
import { useStore } from '@/lib/store'
import { tap } from '@/lib/haptics'
import type { MediaItem } from '@/lib/types'
import { Thumb } from './Thumb'
import { Check, Heart } from './icons'

export type Selection = { ids: Set<string>; set: (ids: Set<string>) => void }
type Props = { items: MediaItem[]; selection: Selection; onOpen: (item: MediaItem, from: DOMRect) => void; header?: ReactNode; grouping?: boolean }

/** A virtualized grid inside its own scroller: only the rows near the screen exist in the DOM. */
export function Grid({ items, selection, onOpen, header, grouping }: Props) {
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

  return (
    <div ref={scroller} onScroll={measure} className="scroller h-full overflow-y-auto overscroll-contain">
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
                    style={{ width: layout.tile, height: layout.tile, borderRadius: settings.gap ? 4 : 0 }}
                    onPointerDown={(e) => {
                      const p = press.current
                      cancel()
                      Object.assign(p, { x: e.clientX, y: e.clientY, long: false })
                      p.timer = window.setTimeout(() => { p.long = true; tap(); selection.set(new Set([...selection.ids, item.id])) }, 420)
                    }}
                    onPointerMove={(e) => { if (Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10) cancel() }}
                    onPointerUp={cancel}
                    onPointerCancel={cancel}
                    onContextMenu={(e) => e.preventDefault()}
                    onClick={(e) => {
                      if (press.current.long) { press.current.long = false; return }
                      if (selecting) flip([item.id])
                      else onOpen(item, e.currentTarget.getBoundingClientRect())
                    }}
                  >
                    <div className={`size-full transition-transform duration-150 ${on ? 'scale-[0.86]' : ''}`}><Thumb item={item} /></div>
                    {item.kind === 'video' && <span className="absolute right-1.5 bottom-1 text-[11px] font-semibold text-white [text-shadow:0_0_4px_#000]">{formatDuration(item.duration)}</span>}
                    {fav.has(item.id) && !selecting && <span className="absolute bottom-1 left-1 scale-[0.6] text-white drop-shadow"><Heart filled /></span>}
                    {selecting && <span className={`absolute top-1.5 left-1.5 grid size-6 place-items-center rounded-full border border-white ${on ? 'bg-neutral-900 text-white' : 'bg-black/20'}`}>{on && <span className="scale-75"><Check /></span>}</span>}
                  </button>
                )
              })}
            </div>
          ),
        )}
      </div>
      <div className="h-[calc(96px+var(--bottom))]" />
    </div>
  )
}
