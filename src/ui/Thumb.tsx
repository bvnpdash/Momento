import { memo, useEffect, useState } from 'react'
import { fileUrl, native } from '@/lib/bridge'
import type { MediaItem } from '@/lib/types'

const cache = new Map<string, string>()
/** Images already painted once: remounting a row while scrolling must not fade them in again. */
const seen = new Set<string>()
let serial = 0

export function useThumb(item: MediaItem | undefined, size = 384) {
  const key = item ? `${item.id}:${item.date}:${item.size}:${size}` : ''
  const [, bump] = useState(0)
  const [failed, setFailed] = useState('')
  useEffect(() => {
    if (!item || cache.has(key)) return
    const requestId = `t${++serial}`
    let done = false, live = true
    native.thumbnail({ requestId, id: item.id, uri: item.uri, kind: item.kind, size })
      .then(({ path }) => {
        cache.set(key, fileUrl(path))
        if (cache.size > 2000) cache.delete(cache.keys().next().value!)
        if (live) bump((n) => n + 1)
      })
      .catch(() => { if (live) setFailed(key) })
      .finally(() => { done = true })
    return () => { live = false; if (!done) native.cancel({ requestId }) }
  }, [key])
  return { src: cache.get(key), failed: failed === key, drop: () => { cache.delete(key); setFailed(key) } }
}

export const Thumb = memo(function Thumb({ item, size }: { item?: MediaItem; size?: number }) {
  const { src, failed, drop } = useThumb(item, size)
  const [, setLoaded] = useState(false)
  if (!item) return <div className="size-full bg-surface" />
  if (failed) return <div className="grid size-full place-items-center bg-surface text-[10px] text-muted">Unavailable</div>
  return (
    <div className={`size-full bg-surface ${src ? '' : 'skeleton-glass'}`}>
      {src && <img src={src} alt="" decoding="async" draggable={false} onLoad={() => { seen.add(src); if (seen.size > 4000) seen.delete(seen.values().next().value!); setLoaded(true) }} onError={drop} className={`size-full object-cover ${seen.has(src) ? '' : 'fade'}`} />}
    </div>
  )
})
