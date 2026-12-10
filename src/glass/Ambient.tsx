import { memo, useEffect, useRef } from 'react'
import { useThumb } from '@/ui/Thumb'
import type { MediaItem } from '@/lib/types'

/**
 * A soft wash of the latest photograph behind the screens, so glass always has colour and shape to
 * work with. It is painted once into a tiny canvas that the GPU stretches: no filter, no repaint.
 */
export const Ambient = memo(function Ambient({ item }: { item?: MediaItem }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { src } = useThumb(item)
  useEffect(() => {
    const c = canvas.current
    if (!c || !src) return
    const img = new Image()
    img.onload = () => {
      const x = c.getContext('2d')!
      const small = document.createElement('canvas')
      small.width = small.height = 6
      small.getContext('2d')!.drawImage(img, 0, 0, 6, 6)
      x.imageSmoothingQuality = 'high'
      x.drawImage(small, 0, 0, c.width, c.height)
    }
    img.src = src
  }, [src])
  return <canvas ref={canvas} aria-hidden width={48} height={96} className="ambient" />
})
