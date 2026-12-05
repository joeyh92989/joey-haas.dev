import { describe, expect, it } from 'vitest'
import {
  bookcaseZ,
  buildBookcase,
  kindOf,
  planBookcase,
  SIDE,
  sizeOf,
} from './buildBookcase.js'

const PLATFORMS = ['Nintendo Switch', 'Nintendo Switch 2', 'Nintendo 64', null]
function games(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: `g${i}`,
    title: `Game ${i}`,
    platform: PLATFORMS[i % 4],
    status: i === 7 ? 'active' : 'backlog',
  }))
}

describe('kindOf and sizeOf', () => {
  it('names the case kind and its box', () => {
    expect(kindOf({ platform: 'Nintendo Switch' })).toBe('switch')
    expect(kindOf({ platform: 'Nintendo Switch 2' })).toBe('switch2')
    expect(kindOf({ platform: 'Nintendo 64' })).toBe('n64')
    expect(kindOf({ platform: 'PlayStation 2' })).toBe('disc')
    expect(sizeOf('switch')).toEqual([0.11, 1.72, 1.05])
    expect(sizeOf('switch2')).toEqual(sizeOf('switch'))
    expect(sizeOf('n64')[2]).toBe(1.85)
    expect(sizeOf('disc')[0]).toBe(0.15)
  })
})

describe('planBookcase', () => {
  const items = games(109)
  const plan = planBookcase(items)

  it('places every game, in the order given', () => {
    expect(plan.entries).toHaveLength(109)
    expect(plan.entries.map((e) => e.id)).toEqual(items.map((i) => i.id))
    expect(plan.entries.every((e) => e && e.home.every(Number.isFinite))).toBe(
      true,
    )
  })

  it('uses three rows and puts the Playing game on the easel', () => {
    expect(plan.rows).toBe(3)
    expect(plan.plankTop).toHaveLength(3)
    expect(plan.playingId).toBe('g7')
    const easel = plan.entries.find((e) => e.id === 'g7')
    expect(easel.mode).toBe('face')
    expect(easel.home[1]).toBeGreaterThan(plan.shelfH)
    expect(
      plan.entries
        .filter((e) => e.mode === 'stand')
        .every((e) => e.row >= 0 && e.row < 3),
    ).toBe(true)
  })

  it('keeps cases on their planks inside the shelf width', () => {
    for (const e of plan.entries.filter((x) => x.mode === 'stand')) {
      expect(Math.abs(e.home[0])).toBeLessThanOrEqual(plan.width / 2 + 0.1)
    }
  })

  it('is deterministic', () => {
    expect(planBookcase(games(109))).toEqual(plan)
  })

  it('grows the shelves only as far as three rows need', () => {
    expect(planBookcase(games(10)).width).toBeLessThan(plan.width + 1e-9)
    expect(planBookcase([]).rows).toBe(3)
  })
})

describe('bookcaseZ', () => {
  it('keeps the near side 2.7 from the back wall', () => {
    const z = bookcaseZ(7.3)
    expect(z - (7.3 + SIDE * 2) / 2).toBeCloseTo(2.7)
    expect(bookcaseZ(9)).toBeGreaterThan(bookcaseZ(7))
  })

  it('is what the plan reports for its own width', () => {
    const plan = planBookcase(games(109))
    expect(plan.shelfZ).toBe(bookcaseZ(plan.width))
  })
})

describe('buildBookcase', () => {
  it('builds planks, sides, top, plinth, back and the easel, and disposes', () => {
    const built = buildBookcase(planBookcase(games(20)))
    expect(built.group.position.z).toBeGreaterThan(0)
    // 3 planks + 2 sides + top + plinth + back + 3 easel parts
    expect(built.group.children).toHaveLength(11)
    let disposed = 0
    built.group.children[0].geometry.addEventListener(
      'dispose',
      () => disposed++,
    )
    built.dispose()
    expect(disposed).toBe(1)
  })
})
