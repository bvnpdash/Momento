/** Pure geometry and colour maths for the photo editor, kept free of the DOM so it can be tested. */

export type Adjust = { brightness: number; contrast: number; saturation: number; warmth: number }
export type Crop = { x: number; y: number; w: number; h: number }
export type Handle = 'move' | 'tl' | 'tr' | 'bl' | 'br'

export const NO_ADJUST: Adjust = { brightness: 0, contrast: 0, saturation: 0, warmth: 0 }
export const FULL: Crop = { x: 0, y: 0, w: 1, h: 1 }
export const MIN_CROP = 0.08

export const FILTERS: Record<string, string> = {
  None: '',
  Vivid: 'saturate(1.6) contrast(1.1)',
  Warm: 'sepia(0.3) saturate(1.2)',
  Cool: 'hue-rotate(-12deg) saturate(1.1) brightness(1.03)',
  Fade: 'contrast(0.85) brightness(1.1) saturate(0.8)',
  Mono: 'grayscale(1) contrast(1.1)',
  Noir: 'grayscale(1) contrast(1.4) brightness(0.9)',
}

/** One CSS filter string, used for the live preview and again when the file is written. Warmth is an approximation. */
export function filterCss(filter: string, a: Adjust): string {
  const parts: string[] = []
  if (a.brightness) parts.push(`brightness(${(1 + a.brightness / 200).toFixed(3)})`)
  if (a.contrast) parts.push(`contrast(${(1 + a.contrast / 200).toFixed(3)})`)
  if (a.saturation) parts.push(`saturate(${(1 + a.saturation / 100).toFixed(3)})`)
  if (a.warmth > 0) parts.push(`sepia(${((a.warmth / 100) * 0.4).toFixed(3)})`)
  if (a.warmth < 0) parts.push(`hue-rotate(${(a.warmth * 0.15).toFixed(2)}deg)`)
  if (FILTERS[filter]) parts.push(FILTERS[filter])
  return parts.join(' ') || 'none'
}

/** Scale that keeps a frame of this size filled after the picture is rotated by `deg`, so no empty corners show. */
export function coverScale(w: number, h: number, deg: number): number {
  const r = (Math.abs(deg) * Math.PI) / 180
  return Math.cos(r) + (Math.max(w, h) / Math.min(w, h)) * Math.sin(r)
}

export const frameSize = (w: number, h: number, quarter: number) => (quarter % 2 ? { w: h, h: w } : { w, h })

/** The biggest centred crop with this pixel aspect ratio (width / height) inside the frame. */
export function cropForRatio(fw: number, fh: number, ratio: number): Crop {
  if (fw / fh > ratio) { const w = (ratio * fh) / fw; return { x: (1 - w) / 2, y: 0, w, h: 1 } }
  const h = fw / (ratio * fh)
  return { x: 0, y: (1 - h) / 2, w: 1, h }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Moves a crop handle by a normalised delta. With `lock` (pixel width / height) the shape stays fixed. */
export function dragCrop(c: Crop, handle: Handle, dx: number, dy: number, lock: number | null, fw: number, fh: number): Crop {
  if (handle === 'move') return { ...c, x: clamp(c.x + dx, 0, 1 - c.w), y: clamp(c.y + dy, 0, 1 - c.h) }
  const left = handle === 'tl' || handle === 'bl', top = handle === 'tl' || handle === 'tr'
  const ax = left ? c.x + c.w : c.x, ay = top ? c.y + c.h : c.y // the corner that stays put
  const px = (left ? c.x : c.x + c.w) + dx, py = (top ? c.y : c.y + c.h) + dy
  if (!lock) {
    const nx = clamp(px, 0, 1), ny = clamp(py, 0, 1)
    const w = Math.max(MIN_CROP, Math.abs(nx - ax)), h = Math.max(MIN_CROP, Math.abs(ny - ay))
    const x = left ? Math.max(0, ax - w) : Math.min(ax, 1 - w), y = top ? Math.max(0, ay - h) : Math.min(ay, 1 - h)
    return { x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y) }
  }
  const k = (lock * fh) / fw // width per unit of height, in normalised units
  const room = Math.min(left ? ax : 1 - ax, (top ? ay : 1 - ay) * k)
  const w = clamp(Math.abs(px - ax), Math.min(MIN_CROP, room), room), h = w / k
  return { x: left ? ax - w : ax, y: top ? ay - h : ay, w, h }
}

/** Pixel-level tone controls. CSS filters cannot do highlights, shadows or sharpening, so these work on the pixels. */
export type Tone = { exposure: number; highlights: number; shadows: number; sharpness: number }
export const NO_TONE: Tone = { exposure: 0, highlights: 0, shadows: 0, sharpness: 0 }
export const hasTone = (t: Tone) => t.exposure !== 0 || t.highlights !== 0 || t.shadows !== 0 || t.sharpness !== 0

/** Exposure is ±1 stop. Shadows and highlights lift or pull the dark and bright parts by brightness, and leave the middle alone. */
export function applyTone(px: Uint8ClampedArray, t: Tone) {
  if (!t.exposure && !t.highlights && !t.shadows) return
  const gain = Math.pow(2, t.exposure / 100)
  const shift = new Float32Array(256)
  for (let y = 0; y < 256; y++) {
    const v = y / 255
    shift[y] = ((t.shadows * (1 - v) * (1 - v) + t.highlights * v * v) * 0.4 * 255) / 100
  }
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] * gain, g = px[i + 1] * gain, b = px[i + 2] * gain
    const d = shift[Math.min(255, Math.max(0, Math.round(0.299 * r + 0.587 * g + 0.114 * b)))]
    px[i] = r + d; px[i + 1] = g + d; px[i + 2] = b + d // a Uint8ClampedArray clamps for us
  }
}

/** Unsharp mask against the four neighbours. Edges are left alone, and so is alpha. */
export function applySharpen(px: Uint8ClampedArray, w: number, h: number, amount: number) {
  if (amount <= 0 || w < 3 || h < 3) return
  const k = (amount / 100) * 1.2
  const src = new Uint8ClampedArray(px)
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4
      for (let c = 0; c < 3; c++) {
        const j = i + c
        const mean = (src[j - 4] + src[j + 4] + src[j - w * 4] + src[j + w * 4]) / 4
        px[j] = src[j] + k * (src[j] - mean)
      }
    }
}
