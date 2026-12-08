import { describe, expect, it } from 'vitest'
import { FULL, NO_ADJUST, NO_TONE, applySharpen, applyTone, coverScale, cropForRatio, dragCrop, filterCss, frameSize, hasTone } from './edit'

describe('editor maths', () => {
  it('needs no extra scale when level and √2 at 45° on a square', () => {
    expect(coverScale(400, 300, 0)).toBeCloseTo(1)
    expect(coverScale(500, 500, 45)).toBeCloseTo(Math.SQRT2)
  })
  it('swaps the frame on quarter turns', () => {
    expect(frameSize(4000, 3000, 1)).toEqual({ w: 3000, h: 4000 })
    expect(frameSize(4000, 3000, 2)).toEqual({ w: 4000, h: 3000 })
  })
  it('centres a crop with the asked pixel ratio', () => {
    const c = cropForRatio(4000, 3000, 1)
    expect((c.w * 4000) / (c.h * 3000)).toBeCloseTo(1)
    expect(c.x + c.w / 2).toBeCloseTo(0.5)
    const tall = cropForRatio(3000, 4000, 16 / 9)
    expect((tall.w * 3000) / (tall.h * 4000)).toBeCloseTo(16 / 9)
    expect(tall.w).toBeCloseTo(1)
  })
  it('keeps dragged crops inside the picture', () => {
    for (const handle of ['tl', 'tr', 'bl', 'br', 'move'] as const)
      for (const [dx, dy] of [[-2, -2], [2, 2], [-2, 2], [0.3, -0.1]]) {
        const c = dragCrop({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, handle, dx, dy, null, 3000, 4000)
        expect(c.x).toBeGreaterThanOrEqual(-1e-9); expect(c.y).toBeGreaterThanOrEqual(-1e-9)
        expect(c.x + c.w).toBeLessThanOrEqual(1 + 1e-9); expect(c.y + c.h).toBeLessThanOrEqual(1 + 1e-9)
        expect(c.w).toBeGreaterThan(0.07); expect(c.h).toBeGreaterThan(0.07)
      }
  })
  it('holds the shape when a ratio is locked', () => {
    for (const handle of ['tl', 'tr', 'bl', 'br'] as const)
      for (const [dx, dy] of [[-0.4, 0.1], [0.4, 0.4], [-2, -2], [2, 2]]) {
        const c = dragCrop(cropForRatio(4000, 3000, 1), handle, dx, dy, 1, 4000, 3000)
        expect((c.w * 4000) / (c.h * 3000)).toBeCloseTo(1, 5)
        expect(c.x).toBeGreaterThanOrEqual(-1e-9); expect(c.y).toBeGreaterThanOrEqual(-1e-9)
        expect(c.x + c.w).toBeLessThanOrEqual(1 + 1e-9); expect(c.y + c.h).toBeLessThanOrEqual(1 + 1e-9)
      }
  })
  it('builds one filter string', () => {
    expect(filterCss('None', NO_ADJUST)).toBe('none')
    expect(filterCss('Mono', { ...NO_ADJUST, brightness: 20 })).toBe('brightness(1.100) grayscale(1) contrast(1.1)')
    expect(FULL).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })
})

describe('tone and sharpness', () => {
  const px = (...v: number[]) => new Uint8ClampedArray(v.flatMap((n) => [n, n, n, 255]))
  it('does nothing at zero', () => {
    const a = px(10, 128, 240); applyTone(a, NO_TONE)
    expect([...a]).toEqual([...px(10, 128, 240)]); expect(hasTone(NO_TONE)).toBe(false)
  })
  it('exposure moves by a stop and clamps', () => {
    const up = px(60, 200); applyTone(up, { ...NO_TONE, exposure: 100 })
    expect(up[0]).toBe(120); expect(up[4]).toBe(255)
    const down = px(100); applyTone(down, { ...NO_TONE, exposure: -100 })
    expect(down[0]).toBe(50)
  })
  it('shadows lift the darks far more than the brights', () => {
    const a = px(20, 235); applyTone(a, { ...NO_TONE, shadows: 100 })
    expect(a[0] - 20).toBeGreaterThan(30); expect(a[4] - 235).toBeLessThan(2)
  })
  it('negative highlights pull the brights down and leave the darks', () => {
    const a = px(20, 235); applyTone(a, { ...NO_TONE, highlights: -100 })
    expect(235 - a[4]).toBeGreaterThan(30); expect(Math.abs(a[0] - 20)).toBeLessThan(3)
  })
  it('sharpening leaves flat areas, strengthens edges, keeps alpha', () => {
    const w = 5, h = 5, flat = new Uint8ClampedArray(w * h * 4).fill(100)
    for (let i = 3; i < flat.length; i += 4) flat[i] = 255
    const f = new Uint8ClampedArray(flat); applySharpen(f, w, h, 100)
    expect([...f]).toEqual([...flat])
    const edge = new Uint8ClampedArray(flat)
    for (let y = 0; y < h; y++) for (let x = 2; x < w; x++) { const i = (y * w + x) * 4; edge[i] = edge[i + 1] = edge[i + 2] = 200 }
    const e = new Uint8ClampedArray(edge); applySharpen(e, w, h, 100)
    expect(e[(2 * w + 1) * 4]).toBeLessThan(100); expect(e[(2 * w + 2) * 4]).toBeGreaterThan(200); expect(e[3]).toBe(255)
  })
})
