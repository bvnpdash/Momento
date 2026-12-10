/** One spring model for the whole app: a solver for gesture-driven movement and the same curves as CSS easing. */
export type SpringConfig = { stiffness: number; damping: number; mass?: number }
export const SPRING = {
  /** Controls answering a touch: quick, one small overshoot. */
  tap: { stiffness: 420, damping: 24 },
  /** Lenses travelling between places. */
  travel: { stiffness: 300, damping: 27 },
  /** Panels and sheets: settle without bouncing. */
  panel: { stiffness: 260, damping: 30 },
} satisfies Record<string, SpringConfig>

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Samples a unit step of the spring; returns the positions and how long it takes to settle (ms). */
export function sample({ stiffness, damping, mass = 1 }: SpringConfig) {
  const points: number[] = []
  let x = 0, v = 0, t = 0
  const dt = 1 / 600
  while (t < 2) {
    for (let i = 0; i < 10; i++) {
      v += ((-stiffness * (x - 1) - damping * v) / mass) * dt
      x += v * dt
    }
    t += dt * 10
    points.push(x)
    if (Math.abs(1 - x) < 0.002 && Math.abs(v) < 0.02) break
  }
  points[points.length - 1] = 1
  return { points, duration: Math.round(t * 1000) }
}

export const easing = (config: SpringConfig) => {
  const { points, duration } = sample(config)
  return { easing: `linear(0, ${points.map((p) => +p.toFixed(3)).join(', ')})`, duration }
}

/** Publishes the springs to CSS as `--spring-tap` / `--time-tap`, and so on. */
export function installSprings() {
  if (!CSS.supports('animation-timing-function', 'linear(0, 1)')) return
  const root = document.documentElement.style
  for (const [name, config] of Object.entries(SPRING)) {
    const e = easing(config)
    root.setProperty(`--spring-${name}`, e.easing)
    root.setProperty(`--time-${name}`, `${e.duration}ms`)
  }
}

/** WAAPI with a spring curve; falls back to a plain ease on older WebViews and does nothing for reduced motion. */
export function springTo(node: Element, frames: Keyframe[], config: SpringConfig = SPRING.panel, extra: KeyframeAnimationOptions = {}) {
  if (reducedMotion()) return null
  const e = easing(config)
  try { return node.animate(frames, { duration: e.duration, easing: e.easing, ...extra }) }
  catch { return node.animate(frames, { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)', ...extra }) }
}

/** A live spring for values that follow a finger and then settle. */
export function createSpring(initial: number, config: SpringConfig, onChange: (value: number, velocity: number) => void) {
  let value = initial, velocity = 0, target = initial, raf = 0, last = 0
  const frame = (now: number) => {
    const dt = Math.min(0.032, last ? (now - last) / 1000 : 0.016)
    last = now
    for (let i = 0; i < 8; i++) {
      velocity += ((-config.stiffness * (value - target) - config.damping * velocity) / (config.mass ?? 1)) * (dt / 8)
      value += velocity * (dt / 8)
    }
    if (Math.abs(target - value) < 0.1 && Math.abs(velocity) < 2) { value = target; velocity = 0; raf = 0; last = 0 }
    else raf = requestAnimationFrame(frame)
    onChange(value, velocity)
  }
  return {
    set(next: number) {
      target = next
      if (reducedMotion()) { value = next; velocity = 0; onChange(value, 0); return }
      if (!raf) raf = requestAnimationFrame(frame)
    },
    jump(next: number) { cancelAnimationFrame(raf); raf = 0; last = 0; value = target = next; velocity = 0; onChange(value, 0) },
    stop() { cancelAnimationFrame(raf); raf = 0 },
  }
}

/**
 * Press behaviour for every `[data-press]` surface: the glass lights where the finger is, swells
 * slightly while held, follows the finger a little and springs back.
 */
export function installPress() {
  let held: HTMLElement | null = null
  const place = (e: PointerEvent) => {
    if (!held) return
    const b = held.getBoundingClientRect()
    held.style.setProperty('--px', `${e.clientX - b.left}px`)
    held.style.setProperty('--py', `${e.clientY - b.top}px`)
    if (reducedMotion()) return
    const pull = (v: number) => `${Math.max(-3, Math.min(3, v * 0.08))}px`
    held.style.setProperty('--dx', pull(e.clientX - b.left - b.width / 2))
    held.style.setProperty('--dy', pull(e.clientY - b.top - b.height / 2))
  }
  const release = () => {
    if (!held) return
    delete held.dataset.down
    held.style.removeProperty('--dx')
    held.style.removeProperty('--dy')
    held = null
  }
  addEventListener('pointerdown', (e) => {
    const next = (e.target as Element).closest?.<HTMLElement>('[data-press]')
    if (!next || next.matches(':disabled')) return
    held = next
    held.dataset.down = '1'
    place(e)
  }, { passive: true, capture: true })
  addEventListener('pointermove', place, { passive: true })
  addEventListener('pointerup', release, { passive: true })
  addEventListener('pointercancel', release, { passive: true })
}
