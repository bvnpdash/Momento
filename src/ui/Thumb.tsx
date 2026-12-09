import { memo, useEffect, useState } from 'react'
import { fileUrl, native } from '@/lib/bridge'
import type { MediaItem } from '@/lib/types'

const cache = new Map<string, string>()
let serial = 0
/** Drops every decrypted vault thumbnail from memory. */
export function forgetVaultThumbs() { for (const k of [...cache.keys()]) if (k.startsWith('vault:')) cache.delete(k) }

export function useThumb(item: MediaItem | undefined, size = 384) {
  const key = item ? `${item.id}:${item.date}:${item.size}:${size}` : ''
  const [, bump] = useState(0)
  const [failed, setFailed] = useState('')
  useEffect(() => {
    if (!item || cache.has(key)) return
    const requestId = `t${++serial}`
    let done = false, live = true
    const vault = item.uri.startsWith('vault:')
    // Vault thumbnails come back decrypted in memory as data URLs, never as files.
    const request = vault ? native.vaultThumb({ id: item.uri.slice(6) }).then(({ data }) => ({ path: data })) : native.thumbnail({ requestId, id: item.id, uri: item.uri, kind: item.kind, size })
    request
      .then(({ path }) => {
        cache.set(key, fileUrl(path))
        if (cache.size > 2000) cache.delete(cache.keys().next().value!)
        if (live) bump((n) => n + 1)
      })
      .catch(() => { if (live) setFailed(key) })
      .finally(() => { done = true })
    return () => { live = false; if (!done && !item.uri.startsWith('vault:')) native.cancel({ requestId }) }
  }, [key])
  return { src: cache.get(key), failed: failed === key, drop: () => { cache.delete(key); setFailed(key) } }
}

export const Thumb = memo(function Thumb({ item, size }: { item?: MediaItem; size?: number }) {
  const { src, failed, drop } = useThumb(item, size)
  const [loaded, setLoaded] = useState(false)
  if (!item) return <div className="size-full bg-surface" />
  if (failed) return <div className="grid size-full place-items-center bg-surface text-[10px] text-muted">Unavailable</div>
  return (
    <div className={`size-full bg-surface ${src ? '' : 'skeleton'}`}>
      {src && <img src={src} alt="" decoding="async" draggable={false} onLoad={() => setLoaded(true)} onError={drop} className={`size-full object-cover transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'}`} />}
    </div>
  )
})
