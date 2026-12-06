import { describe, expect, it } from 'vitest'
import {
  WALL_BASE,
  WALL_PAGE_MAX,
  WALL_ROWS,
  isWideCover,
  layoutWall,
  pageOf,
  placeCard,
  stepFocus,
  tagBoxes,
  wallHighlight,
  wallBasis,
  wallGame,
  wallPoint,
} from './coverWall.js'
import { VIEWS } from './targets.js'

const SWITCH = [0.11, 1.72, 1.05]
const N64 = [0.34, 1.28, 1.85]
const games = (n, size = SWITCH) =>
  Array.from({ length: n }, (_, i) => wallGame(`g${i}`, size))

describe('wallBasis', () => {
  it('is orthonormal and looks along the camera direction', () => {
    const { dir, right, up } = wallBasis()
    const dot = (a, b) => a.reduce((n, x, i) => n + x * b[i], 0)
    expect(dot(dir, dir)).toBeCloseTo(1)
    expect(dot(right, right)).toBeCloseTo(1)
    expect(dot(up, up)).toBeCloseTo(1)
    expect(dot(dir, right)).toBeCloseTo(0)
    expect(dot(dir, up)).toBeCloseTo(0)
    expect(dot(right, up)).toBeCloseTo(0)
    // Up is up, and the wall is seen from above (the camera looks down).
    expect(up[1]).toBeGreaterThan(0.9)
    expect(dir[1]).toBeLessThan(0)
  })

  it('puts the wall where the mockup derived it from the room view', () => {
    const { dir, right } = wallBasis()
    const room = VIEWS.room
    // The mockup's room target (ty 4.0), 17 back along the view, 1.5 right.
    const x = 4.5 - 17 * dir[0] + 1.5 * right[0]
    const z = 5.6 - 17 * dir[2] + 1.5 * right[2]
    const y = 4 - 17 * dir[1]
    expect(room.a).toBe(WALL_BASE.a)
    expect(x).toBeCloseTo(WALL_BASE.tx, 1)
    expect(y).toBeCloseTo(WALL_BASE.ty, 1)
    expect(z).toBeCloseTo(WALL_BASE.tz, 1)
  })

  it('maps wall coordinates into the world', () => {
    expect(wallPoint(0, 0)).toEqual([WALL_BASE.tx, WALL_BASE.ty, WALL_BASE.tz])
    const { right, up } = wallBasis()
    const p = wallPoint(2, 1)
    expect(p[0]).toBeCloseTo(WALL_BASE.tx + 2 * right[0] + up[0])
    expect(p[1]).toBeCloseTo(WALL_BASE.ty + 2 * right[1] + up[1])
  })
})

describe('layoutWall', () => {
  it('is null for no games', () => {
    expect(layoutWall({ games: [] })).toBeNull()
  })

  it('puts a short list on the ledges in reading order, square to the wall', () => {
    const wall = layoutWall({ games: games(5), aspect: 16 / 9 })
    expect(wall.pages).toBe(1)
    expect(wall.slots.map((s) => s.id)).toEqual(['g0', 'g1', 'g2', 'g3', 'g4'])
    expect(wall.ids).toEqual(wall.slots.map((s) => s.id))
    // Left to right along a ledge, no overlap.
    const row = wall.slots.filter((s) => s.row === 0)
    for (let i = 1; i < row.length; i++) {
      expect(row[i].u - row[i].w / 2).toBeGreaterThanOrEqual(
        row[i - 1].u + row[i - 1].w / 2,
      )
    }
  })

  it('holds at most 33 covers a page on three ledges, and spreads the pages', () => {
    for (const aspect of [1.6, 16 / 9, 2.4]) {
      const wall = layoutWall({ games: games(63), aspect })
      expect(wall.pageIds.every((ids) => ids.length <= WALL_PAGE_MAX)).toBe(
        true,
      )
      expect(Math.max(...wall.slots.map((s) => s.row))).toBeLessThan(WALL_ROWS)
      expect(wall.pageIds.flat()).toHaveLength(63)
      // Spread evenly: the last page is not a stub.
      const last = wall.pageIds.at(-1).length
      const first = wall.pageIds[0].length
      expect(last).toBeGreaterThan(first / 2)
    }
  })

  it('shows a Switch page of 63 as two pages at 16:9', () => {
    const wall = layoutWall({ games: games(63), aspect: 16 / 9 })
    expect(wall.pages).toBe(2)
    expect(wall.total).toBe(63)
  })

  it('pages: the page is clamped, and the slots are that page', () => {
    const list = games(63)
    const first = layoutWall({ games: list, page: 0 })
    const second = layoutWall({ games: list, page: 1 })
    expect(second.page).toBe(1)
    expect(second.ids).toEqual(first.pageIds[1])
    expect(layoutWall({ games: list, page: 9 }).page).toBe(first.pages - 1)
    expect(layoutWall({ games: list, page: -3 }).page).toBe(0)
    expect(pageOf(first, first.pageIds[1][0])).toBe(1)
    expect(pageOf(first, 'nope')).toBe(0)
  })

  it('keeps the camera still across pages (the frame holds the widest row)', () => {
    const list = games(63)
    const a = layoutWall({ games: list, page: 0 })
    const b = layoutWall({ games: list, page: 1 })
    expect(a.view).toEqual(b.view)
  })

  it('frames with the mockup formula', () => {
    const asp = 16 / 9
    const wall = layoutWall({ games: games(63), aspect: asp })
    const want = Math.max(
      wall.rowW / 2 + 0.6,
      ((3 * 2.5) / 2 + 0.6) * asp,
      2.2 * asp,
    )
    expect(wall.view.halfW).toBeCloseTo(want)
    expect(wall.view.tx).toBe(WALL_BASE.tx)
    expect(wall.view.pitch).toBe(8)
  })

  it('lays wide N64 boxes out with fewer to a row', () => {
    const wall = layoutWall({ games: games(31, N64), aspect: 16 / 9 })
    expect(wall.pages).toBe(2)
    expect(wall.pageRows[0].length).toBeLessThan(10)
    // Every cover on a page fits the frame's width.
    for (const s of wall.slots) {
      expect(Math.abs(s.u) + s.w / 2).toBeLessThanOrEqual(wall.view.halfW)
    }
  })

  it('stands each case on its ledge, bottoms aligned, a ledge per row', () => {
    const mixed = [
      ...games(3),
      ...games(3, N64).map((g, i) => ({ ...g, id: `n${i}` })),
    ]
    const wall = layoutWall({ games: mixed, aspect: 16 / 9 })
    expect(wall.ledges).toHaveLength(wall.pageRows.length)
    for (const s of wall.slots) expect(s.v - s.h / 2).toBeCloseTo(s.bottom)
    // Ledges go down the wall, one row apart.
    expect(wall.ledges[0].v).toBeGreaterThan(wall.ledges[1]?.v ?? -99)
  })

  it('a phone-shaped stage still fits three ledges', () => {
    const wall = layoutWall({ games: games(20), aspect: 0.75 })
    expect(wall.view.halfW).toBeGreaterThan(0)
    expect(wall.pageRows.length).toBeLessThanOrEqual(3)
  })
})

describe('stepFocus', () => {
  const wall = layoutWall({ games: games(63), aspect: 16 / 9, page: 0 })
  const ids = wall.pageIds[0]
  const rowLen = wall.pageRows[0].length

  it('starts on the first cover of the page', () => {
    expect(stepFocus(wall, null, 'ArrowRight')).toEqual({ id: ids[0], page: 0 })
    expect(stepFocus(wall, 'zzz', 'Home')).toEqual({ id: ids[0], page: 0 })
  })

  it('moves along a ledge and down to the same column', () => {
    expect(stepFocus(wall, ids[0], 'ArrowRight').id).toBe(ids[1])
    expect(stepFocus(wall, ids[1], 'ArrowLeft').id).toBe(ids[0])
    expect(stepFocus(wall, ids[1], 'ArrowDown').id).toBe(ids[rowLen + 1])
    expect(stepFocus(wall, ids[rowLen + 1], 'ArrowUp').id).toBe(ids[1])
    expect(stepFocus(wall, ids[1], 'ArrowUp')).toBeNull()
  })

  it('turns the page at either end', () => {
    const last = ids.at(-1)
    expect(stepFocus(wall, last, 'ArrowRight')).toEqual({
      id: wall.pageIds[1][0],
      page: 1,
    })
    const second = layoutWall({ games: games(63), page: 1 })
    expect(stepFocus(second, second.pageIds[1][0], 'ArrowLeft')).toEqual({
      id: ids.at(-1),
      page: 0,
    })
    // Nothing past the first or the last page.
    expect(stepFocus(wall, ids[0], 'ArrowLeft')).toBeNull()
    expect(stepFocus(second, second.pageIds[1].at(-1), 'ArrowRight')).toBeNull()
  })

  it('PageDown and PageUp turn the page; Home and End go to the ends', () => {
    expect(stepFocus(wall, ids[3], 'PageDown')).toEqual({
      id: wall.pageIds[1][0],
      page: 1,
    })
    expect(stepFocus(wall, ids[3], 'PageUp')).toBeNull()
    expect(stepFocus(wall, ids[3], 'End').id).toBe(ids.at(-1))
    expect(stepFocus(wall, ids[3], 'Home').id).toBe(ids[0])
    expect(stepFocus(wall, ids[3], 'x')).toBeNull()
  })

  it('clamps Down onto a shorter ledge', () => {
    const small = layoutWall({ games: games(13), aspect: 16 / 9 })
    const rows = small.pageRows
    if (rows.length > 1 && rows[1].length < rows[0].length) {
      const id = rows[0].at(-1)
      expect(stepFocus(small, id, 'ArrowDown').id).toBe(rows[1].at(-1))
    }
  })
})

describe('tags', () => {
  it('puts the tag under the ledge and the title under the tag, as wide as the cover', () => {
    const wall = layoutWall({ games: games(3), aspect: 16 / 9 })
    const slot = wall.slots[0]
    const { tag, title } = tagBoxes(slot)
    expect(tag.w).toBe(slot.w)
    expect(tag.v + tag.h / 2).toBeLessThan(slot.bottom)
    expect(title.v + title.h / 2).toBeLessThanOrEqual(tag.v - tag.h / 2 + 1e-9)
    // The title clears the next ledge's cover (a row is 2.5 apart).
    expect(slot.bottom - (title.v - title.h / 2)).toBeLessThan(0.78)
  })

  it('shows the word and the number from a 100 px cover', () => {
    expect(isWideCover(1.85, 7.75, 975)).toBe(true)
    expect(isWideCover(1.05, 7.75, 975)).toBe(false)
    expect(isWideCover(1.85, 7.75, 700)).toBe(false)
  })
})

describe('the highlighted cover and the hover card', () => {
  const wall = layoutWall({ games: games(10), aspect: 16 / 9 })

  it('is the hovered cover, else the keyboard focus, on this page only', () => {
    expect(
      wallHighlight(wall, { hoveredId: 'g2', focusId: 'g4', ring: true }),
    ).toBe('g2')
    expect(
      wallHighlight(wall, { hoveredId: null, focusId: 'g4', ring: true }),
    ).toBe('g4')
    expect(
      wallHighlight(wall, { hoveredId: 'zz', focusId: 'g4', ring: true }),
    ).toBe('g4')
    expect(wallHighlight(wall, { focusId: 'zz', ring: true })).toBeNull()
    // The keyboard left the wall (a blur): its highlight, and so its card, is gone.
    expect(
      wallHighlight(wall, { hoveredId: null, focusId: 'g4', ring: false }),
    ).toBeNull()
    expect(
      wallHighlight(wall, { hoveredId: 'g2', focusId: 'g4', ring: false }),
    ).toBe('g2')
    expect(wallHighlight(null, { hoveredId: 'g2' })).toBeNull()
  })

  it('steps back while a case is shown', () => {
    expect(
      wallHighlight(wall, {
        hoveredId: 'g2',
        selectedId: 'g2',
        focusId: 'g4',
        ring: true,
      }),
    ).toBeNull()
  })

  it('puts the card to the right of the cover, and flips at the stage edge', () => {
    const stage = { width: 975, height: 548 }
    const card = { width: 240, height: 180 }
    const left = placeCard(
      { left: 100, top: 60, right: 160, bottom: 200 },
      card,
      stage,
    )
    expect(left).toEqual({ x: 170, y: 60, flipped: false })
    const edge = placeCard(
      { left: 880, top: 60, right: 940, bottom: 200 },
      card,
      stage,
    )
    expect(edge.flipped).toBe(true)
    expect(edge.x).toBe(880 - 10 - 240)
    expect(edge.x + card.width).toBeLessThanOrEqual(stage.width)
  })

  it('keeps the card inside the stage vertically', () => {
    const stage = { width: 975, height: 548 }
    const card = { width: 240, height: 180 }
    const low = placeCard(
      { left: 100, top: 500, right: 160, bottom: 540 },
      card,
      stage,
    )
    expect(low.y + card.height).toBeLessThanOrEqual(stage.height)
    const high = placeCard(
      { left: 100, top: -20, right: 160, bottom: 100 },
      card,
      stage,
    )
    expect(high.y).toBeGreaterThanOrEqual(0)
    // A card wider than the room left on both sides still stays on the stage.
    const wide = placeCard(
      { left: 300, top: 40, right: 600, bottom: 200 },
      { width: 900, height: 100 },
      stage,
    )
    expect(wide.x).toBeGreaterThanOrEqual(0)
  })
})
