import { describe, expect, it } from 'vitest'
import { atlasUvs, buildAtlas, packRects } from './spineAtlas.js'

const sizes = Array.from({ length: 109 }, (_, i) => ({
  width: 20 + (i % 7) * 4,
  height: i % 3 === 0 ? 256 : 384,
}))

function overlap(a, b) {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  )
}

describe('packRects', () => {
  it('gives every size a rect of its own size', () => {
    const { rects } = packRects(sizes)
    expect(rects).toHaveLength(sizes.length)
    rects.forEach((r, i) => {
      expect(r.width).toBe(sizes[i].width)
      expect(r.height).toBe(sizes[i].height)
    })
  })

  it('never overlaps two rects and keeps all inside the atlas', () => {
    const { rects, width, height } = packRects(sizes, { width: 1024 })
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(0)
      expect(r.y).toBeGreaterThanOrEqual(0)
      expect(r.x + r.width).toBeLessThanOrEqual(width)
      expect(r.y + r.height).toBeLessThanOrEqual(height)
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        expect(overlap(rects[i], rects[j])).toBe(false)
      }
    }
  })

  it('is stable for the same input and rounds the height to a power of two', () => {
    const a = packRects(sizes)
    const b = packRects(sizes.map((s) => ({ ...s })))
    expect(b).toEqual(a)
    expect(Math.log2(a.height) % 1).toBe(0)
  })

  it('handles no sizes', () => {
    expect(packRects([]).rects).toEqual([])
  })
})

describe('atlasUvs', () => {
  it('maps each rect to u, v, du, dv with v flipped', () => {
    const packed = packRects([{ width: 100, height: 50 }], {
      width: 200,
      pad: 0,
    })
    const [u, v, du, dv] = atlasUvs(packed)
    expect(u).toBe(0)
    expect(du).toBe(0.5)
    expect(dv).toBe(50 / packed.height)
    expect(v).toBeCloseTo(1 - 50 / packed.height)
  })
})

describe('buildAtlas', () => {
  it('packs and returns UVs even with no 2D context', () => {
    const { canvas, uvs, packed } = buildAtlas(
      sizes.slice(0, 5).map((s) => ({ ...s, draw: () => {} })),
    )
    expect(canvas.width).toBe(packed.width)
    expect(uvs).toHaveLength(20)
  })
})
