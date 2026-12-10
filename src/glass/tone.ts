/** The average colour of a picture, read from an 8×8 copy: what Adaptive Glass tints itself with. */
export type Tone = { r: number; g: number; b: number; light: boolean }
const cache = new Map<string, Tone>()

export function toneOf(image: HTMLImageElement): Tone | null {
  if (!image.complete || !image.naturalWidth) return null
  const known = cache.get(image.src)
  if (known) return known
  try {
    const c = document.createElement('canvas')
    c.width = c.height = 8
    const x = c.getContext('2d', { willReadFrequently: true })!
    x.drawImage(image, 0, 0, 8, 8)
    const d = x.getImageData(0, 0, 8, 8).data
    let r = 0, g = 0, b = 0
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2] }
    const n = d.length / 4
    const tone = { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n), light: (0.2126 * r + 0.7152 * g + 0.0722 * b) / n > 150 }
    cache.set(image.src, tone)
    if (cache.size > 300) cache.delete(cache.keys().next().value!)
    return tone
  } catch {
    return null
  }
}

export function paintTone(node: HTMLElement | null, tone: Tone | null) {
  if (!node || !tone) return
  node.style.setProperty('--adapt', `${tone.r} ${tone.g} ${tone.b}`)
  node.dataset.bright = tone.light ? '1' : ''
}
