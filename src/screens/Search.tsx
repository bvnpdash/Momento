import { useDeferredValue, useMemo, useState } from 'react'
import { GlassButton } from '@/components/liquid-glass'
import { GlassSearch, type GlassSearchLayer } from '@/components/liquid-glass/glass-search'
import { GlassDateReel } from '@/components/liquid-glass/glass-date-reel'
import { SEARCH_FILTERS, applyFilters, searchItems, sortItems, type SearchFilter } from '@/lib/logic'
import { update, useStore } from '@/lib/store'
import type { MediaItem } from '@/lib/types'
import { Empty } from '@/ui/common'
import { Grid, type Selection } from '@/ui/Grid'
import { Albums, Back, Calendar, Close, Photos, Search } from '@/ui/icons'
import { IconButton } from '@/ui/common'

export function SearchScreen({ library, selection, onOpen, query, setQuery, onBack }: { onBack: () => void; library: MediaItem[]; selection: Selection; onOpen: (list: MediaItem[], item: MediaItem, from: DOMRect) => void; query: string; setQuery: (q: string) => void }) {
  const meta = useStore((s) => s.meta)
  const [reel, setReel] = useState(false)
  const [date, setDate] = useState(() => new Date().toLocaleDateString('en-CA'))
  const albumsOf = useMemo(() => {
    const map = new Map<string, string[]>()
    for (const a of meta.albums) for (const id of a.items) map.set(id, [...(map.get(id) ?? []), a.name])
    return map
  }, [meta.albums])
  const [filters, setFilters] = useState<ReadonlySet<SearchFilter>>(new Set())
  const deferred = useDeferredValue(query)
  const favs = useMemo(() => new Set(meta.favourites), [meta.favourites])
  const active = Boolean(query) || filters.size > 0
  const results = useMemo(() => {
    const base = deferred.trim() ? searchItems(library, deferred, albumsOf) : filters.size ? library : []
    return sortItems(applyFilters(base, filters, favs), meta.settings.sort)
  }, [library, deferred, albumsOf, filters, favs, meta.settings.sort])
  const toggle = (f: SearchFilter) => setFilters((cur) => {
    const next = new Set(cur)
    if (next.has(f)) next.delete(f)
    else { next.add(f); if (f === 'photos') next.delete('videos'); if (f === 'videos') next.delete('photos') }
    return next
  })

  const run = (q: string) => {
    setQuery(q)
    if (q) update((m) => ({ recent: [q, ...m.recent.filter((r) => r !== q)].slice(0, 8) }))
  }
  const layers = useMemo<GlassSearchLayer[]>(() => {
    const months = new Map<string, string>()
    for (const i of sortItems(library, 'newest')) {
      const d = new Date(i.date)
      months.set(`${d.toLocaleString('en', { month: 'long' })} ${d.getFullYear()}`, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
    }
    return [
      { value: 'all', label: 'Matches', icon: <Search />, search: async (q) => { const n = searchItems(library, q, albumsOf).length; return n ? [{ value: q, label: `Show ${n} result${n === 1 ? '' : 's'} for “${q}”` }] : [] } },
      { value: 'albums', label: 'Albums', icon: <Albums />, items: [...meta.albums.map((a) => a.name), ...new Set(library.map((i) => i.bucket).filter(Boolean))].map((n) => ({ value: n, label: n })) },
      { value: 'dates', label: 'Dates', icon: <Calendar />, items: [...months].map(([label, value]) => ({ value, label })) },
      { value: 'types', label: 'Types', icon: <Photos />, items: [{ value: 'photos', label: 'Photos' }, { value: 'videos', label: 'Videos' }] },
    ]
  }, [library, albumsOf, meta.albums])

  const header = (
    <div className="px-4 pt-[calc(var(--top)+16px)] pb-3">
      <div className="flex items-center gap-3"><IconButton label="Close search" onClick={onBack}><Back /></IconButton><h1 className="title">Search</h1></div>
      <div className="relative z-20 mt-4">
        <GlassSearch label="Search your library" placeholder="Name, album, month, year…" className="w-full" layers={layers} onAction={(item) => run(item.value)} />
      </div>
      <div role="group" aria-label="Filters" className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1">
        {SEARCH_FILTERS.map(([f, label]) => <button key={f} aria-pressed={filters.has(f)} onClick={() => toggle(f)} className={`min-h-9 shrink-0 rounded-full border px-3.5 text-sm ${filters.has(f) ? 'border-fg bg-fg text-bg' : 'border-fg/20'}`}>{label}</button>)}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <GlassButton material="tinted" className="bg-surface text-fg" icon={<Calendar />} iconPosition="start" aria-expanded={reel} onClick={() => setReel(!reel)}>By date</GlassButton>
        {query && <GlassButton material="tinted" className="bg-surface text-fg" icon={<Close />} onClick={() => setQuery('')} aria-label="Clear search">{query}</GlassButton>}
      </div>
      {reel && (
        <div className="mt-3 flex flex-col items-center gap-3 rounded-2xl bg-surface p-3">
          <GlassDateReel mode="date" aria-label="Date" value={date} onValueChange={(v: string | null) => { if (v) setDate(v) }} />
          <GlassButton material="tinted" className="bg-fg text-bg" onClick={() => { run(date); setReel(false) }}>Show this day</GlassButton>
        </div>
      )}
      {active ? <p role="status" className="mt-4 text-xs text-muted">{results.length.toLocaleString()} result{results.length === 1 ? '' : 's'}</p> : (
        meta.recent.length > 0 && (
          <div className="mt-6">
            <div className="flex items-center justify-between"><h2 className="text-sm font-semibold">Recent searches</h2><button className="min-h-11 text-xs text-muted" onClick={() => update(() => ({ recent: [] }))}>Clear</button></div>
            {meta.recent.map((r) => <button key={r} className="row gap-3" onClick={() => run(r)}><Search /> {r}</button>)}
          </div>
        )
      )}
      {active && !results.length && <Empty icon={<Search />} title="No results" text="Try a file name, an album, a month, a year, or loosen a filter." />}
      {!active && !meta.recent.length && <Empty icon={<Search />} title="Find a moment" text="Search by file name, album, date or media type. MOMENTO does not analyse what is in your pictures." />}
    </div>
  )
  return <Grid items={active ? results : []} selection={selection} onOpen={(item, from) => onOpen(results, item, from)} header={header} />
}
