import { useMemo } from 'react'
import { useStore } from './store'

/** What the gallery shows: device media minus MOMENTO's own Recently Deleted and Hidden. */
export function useLibrary() {
  const items = useStore((s) => s.items)
  const trash = useStore((s) => s.meta.trash)
  const hidden = useStore((s) => s.meta.hidden)
  return useMemo(() => {
    const t = new Set(trash.map((x) => x.id)), h = new Set(hidden)
    return items.filter((i) => !i.trashed && !t.has(i.id) && !h.has(i.id))
  }, [items, trash, hidden])
}
