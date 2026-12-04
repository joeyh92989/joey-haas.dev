import { describe, expect, it } from 'vitest'
import { placeholderLayout } from './Bookcase.jsx'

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
})
