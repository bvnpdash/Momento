/**
 * Real refraction for live content. Chromium (Android System WebView) can run an SVG filter inside
 * `backdrop-filter`, so a displacement map shaped like a curved glass rim bends whatever is behind a
 * surface (photos, video, a scrolling grid) on the GPU, without taking snapshots of the page.
 */
export type Lens = { strength: number; bezel: number; dispersion?: number }

/** Full optics, frost only, or solid surfaces. Weak phones and the user's setting step down. */
export type Tier = 'full' | 'lite'
export function deviceTier(): Tier {
  const n = navigator as Navigator & { deviceMemory?: number }
  const chromium = /Chrome\//.test(navigator.userAgent)
  return chromium && (n.deviceMemory ?? 8) > 3 && (n.hardwareConcurrency ?? 8) > 4 ? 'full' : 'lite'
}

/**
 * R and G hold the x and y push for each pixel (128 = none). Inside the rim the push points towards
 * the centre and grows towards the edge, which is how a convex bevel magnifies what lies under it.
 */
function lensMap(w: number, h: number, r: number, bezel: number) {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const x = c.getContext('2d')!
  const img = x.createImageData(w, h)
  const radius = Math.min(r, w / 2, h / 2)
  const band = Math.max(1, Math.min(bezel, w / 2, h / 2))
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const px = i + 0.5 - w / 2, py = j + 0.5 - h / 2
      const qx = Math.abs(px) - (w / 2 - radius), qy = Math.abs(py) - (h / 2 - radius)
      let depth: number, nx: number, ny: number
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy)
        depth = radius - len; nx = (qx / len) * Math.sign(px); ny = (qy / len) * Math.sign(py)
      } else if (qx > qy) { depth = radius - qx; nx = Math.sign(px); ny = 0 }
      else { depth = radius - qy; nx = 0; ny = Math.sign(py) }
      const t = Math.max(0, 1 - Math.max(0, depth) / band)
      const k = t * t
      const o = (j * w + i) * 4
      img.data[o] = 128 - nx * k * 127
      img.data[o + 1] = 128 - ny * k * 127
      img.data[o + 2] = 128
      img.data[o + 3] = 255
    }
  }
  x.putImageData(img, 0, 0)
  return c.toDataURL()
}

const NS = 'http://www.w3.org/2000/svg'
const filters = new Map<string, { node: SVGFilterElement; uses: number }>()
let defs: SVGDefsElement | null = null
const el = (name: string, attrs: Record<string, string | number>) => {
  const node = document.createElementNS(NS, name)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  return node
}
function host() {
  if (defs) return defs
  const svg = el('svg', { width: 0, height: 0, 'aria-hidden': 'true' }) as SVGSVGElement
  svg.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none'
  defs = el('defs', {}) as SVGDefsElement
  svg.appendChild(defs)
  document.body.appendChild(svg)
  return defs
}

function build(id: string, w: number, h: number, r: number, { strength, bezel, dispersion = 0 }: Lens) {
  const f = el('filter', { id, x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' }) as SVGFilterElement
  f.appendChild(el('feImage', { href: lensMap(w, h, r, bezel), x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'map' }))
  const push = (scale: number, result: string) => f.appendChild(el('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale, xChannelSelector: 'R', yChannelSelector: 'G', result }))
  if (!dispersion) { push(strength, 'out'); return f }
  // Each colour bends by a slightly different amount: a faint rainbow only where the rim bends.
  const only = (input: string, row: number, result: string) => {
    const m = Array<number>(20).fill(0)
    m[row * 5 + row] = 1; m[18] = 1
    f.appendChild(el('feColorMatrix', { in: input, type: 'matrix', values: m.join(' '), result }))
  }
  const add = (a: string, b: string, result: string) => f.appendChild(el('feComposite', { in: a, in2: b, operator: 'arithmetic', k2: 1, k3: 1, result }))
  push(strength * (1 + dispersion), 'dr'); push(strength, 'dg'); push(strength * (1 - dispersion), 'db')
  only('dr', 0, 'r'); only('dg', 1, 'g'); only('db', 2, 'b')
  add('r', 'g', 'rg'); add('rg', 'b', 'out')
  return f
}

/** Shared between surfaces of the same shape; removed when the last one lets go. */
export function acquireLens(w: number, h: number, r: number, lens: Lens) {
  const id = `lg-${w}-${h}-${Math.round(r)}-${lens.strength}-${lens.bezel}-${lens.dispersion ?? 0}`
  let entry = filters.get(id)
  if (!entry) {
    entry = { node: build(id, w, h, r, lens), uses: 0 }
    host().appendChild(entry.node)
    filters.set(id, entry)
  }
  entry.uses++
  const found = entry
  return {
    url: `url(#${id})`,
    release: () => { if (--found.uses <= 0) { found.node.remove(); filters.delete(id) } },
  }
}
