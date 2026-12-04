import { describe, expect, it } from 'vitest'
import { frameOf, placeholderLayout } from './Bookcase.jsx'

describe('placeholderLayout', () => {
  it('gives twelve cases on two rows, in layoutShelf shape', () => {
    const l = placeholderLayout()
    expect(l.cases).toHaveLength(12)
    expect(l.rows).toHaveLength(2)
    expect(l.bounds.width).toBeGreaterThan(0)
    expect(l.planks.length).toBe(3)
    for (const c of l.cases) {
      expect(c.size).toEqual([0.15, 1.7, 1.35])
      expect(c.position[2] - c.size[2] / 2).toBeCloseTo(-1.9)
    }
  })

  it('keeps cases clear of the plank and backplate by the outline offset', () => {
    const l = placeholderLayout()
    for (const c of l.cases) {
      const plankTop = l.planks[c.row].position[1] + l.planks[c.row].size[1] / 2
      expect(c.position[1] - c.size[1] / 2 - plankTop).toBeGreaterThanOrEqual(
        0.028,
      )
    }
  })

  it('frames the planks and sides', () => {
    const f = frameOf(placeholderLayout())
    expect(f.width).toBeCloseTo(2.6)
    expect(f.height).toBeCloseTo(3.9)
    expect(f.center[1]).toBeCloseTo(1.9)
  })
})
