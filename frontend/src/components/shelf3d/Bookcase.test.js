import { describe, expect, it } from 'vitest'
import { layoutShelf } from '../../lib/shelf3dLayout.js'
import { frameOf } from './Bookcase.jsx'

describe('frameOf', () => {
  it('frames the whole case, floor to ceiling, sides included', () => {
    const layout = layoutShelf(
      Array.from({ length: 40 }, (_, i) => ({ id: i, platform: 'PC' })),
    )
    const f = frameOf(layout)
    expect(f.width).toBeCloseTo(layout.bounds.width + 0.2)
    expect(f.height).toBeCloseTo(layout.bounds.height)
    expect(f.center[1]).toBeCloseTo(layout.bounds.height / 2)
    expect(f.depth).toBeCloseTo(2)
  })

  it('frames an empty shelf as one row', () => {
    const f = frameOf(layoutShelf([]))
    expect(f.height).toBeCloseTo(1.98)
  })
})
