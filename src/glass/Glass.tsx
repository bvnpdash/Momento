import { useLayoutEffect, useRef, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode, type RefObject } from 'react'
import { useStore } from '@/lib/store'
import { acquireLens, deviceTier, type Lens } from './optics'

/** The six materials. Their colours and frost live in glass.css; their bend lives here. */
export type Material = 'crystal' | 'frost' | 'refract' | 'smoked' | 'adaptive' | 'layered'
const LENS: Partial<Record<Material, Lens>> = {
  crystal: { strength: 22, bezel: 14 },
  refract: { strength: 46, bezel: 20, dispersion: 0.12 },
  smoked: { strength: 18, bezel: 14 },
  adaptive: { strength: 34, bezel: 20 },
  layered: { strength: 26, bezel: 22 },
}
const tier = typeof window === 'undefined' ? 'lite' : deviceTier()

/** Bends the backdrop of `ref` to its own shape. Does nothing on weak phones or with effects reduced. */
export function useLens(ref: RefObject<HTMLElement | null>, lens: Lens | undefined) {
  const reduce = useStore((s) => s.meta.settings.reduceEffects)
  const key = lens ? `${lens.strength}/${lens.bezel}/${lens.dispersion ?? 0}` : ''
  useLayoutEffect(() => {
    const node = ref.current
    if (!node || !lens || reduce || tier !== 'full') return
    let held: ReturnType<typeof acquireLens> | null = null
    let size = ''
    const fit = () => {
      // Layout size, so a spring that is scaling the surface does not rebuild the map each frame.
      const w = Math.round(node.offsetWidth / 4) * 4, h = Math.round(node.offsetHeight / 4) * 4
      if (w < 8 || h < 8 || w > 600 || h > 600 || size === `${w}x${h}`) return
      size = `${w}x${h}`
      const radius = parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0
      const next = acquireLens(w, h, radius, lens)
      held?.release()
      held = next
      node.style.setProperty('--lens', next.url)
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(node)
    return () => { observer.disconnect(); held?.release(); node.style.removeProperty('--lens') }
  }, [key, reduce])
}

type GlassProps = HTMLAttributes<HTMLDivElement> & { material?: Material; children?: ReactNode }
export function Glass({ material = 'frost', className = '', children, ...rest }: GlassProps) {
  const ref = useRef<HTMLDivElement>(null)
  useLens(ref, LENS[material])
  return <div ref={ref} className={`lg lg-${material} ${className}`} {...rest}>{children}</div>
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { material?: Material; label?: string; round?: boolean }
/** Swells under the finger, lights where it is touched and springs back. 48 px by default. */
export function GlassKey({ material = 'crystal', label, round, className = '', children, type = 'button', ...rest }: ButtonProps) {
  const ref = useRef<HTMLButtonElement>(null)
  useLens(ref, LENS[material])
  return (
    <button ref={ref} type={type} aria-label={label} data-press="" className={`lg lg-${material} key ${round ? 'key-round' : ''} ${className}`} {...rest}>
      {children}
    </button>
  )
}
