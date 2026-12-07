import { describe, expect, it } from 'vitest'
import { planBookcase } from './buildBookcase.js'
import {
  MIN_RUN,
  bookcaseSections,
  platformFirst,
  sectionForSelect,
  wholeBookcase,
} from './sections.js'

let n = 0
const game = (platform, extra = {}) => ({
  id: `g${++n}`,
  title: `Game ${n}`,
  platform,
  status: 'backlog',
  ...extra,
})
const many = (platform, count) =>
  Array.from({ length: count }, () => game(platform))

describe('platformFirst', () => {
  it('groups by platform, biggest first, keeping each one sort order', () => {
    const a = [game('N64'), game('Switch'), game('N64'), game('Switch')]
    a.push(game('Switch'), game('PS2'))
    const out = platformFirst(a)
    expect(out.map((i) => i.platform)).toEqual([
      'Switch',
      'Switch',
      'Switch',
      'N64',
      'N64',
      'PS2',
    ])
    expect(out.filter((i) => i.platform === 'Switch')).toEqual([
      a[1],
      a[3],
      a[4],
    ])
  })

  it('breaks a tie by first appearance, and names a game with no platform Other', () => {
    const a = [game('B'), game(null), game('B'), game('A'), game(undefined)]
    const out = platformFirst(a)
    expect(out.map((i) => i.id)).toEqual([
      a[0].id,
      a[2].id,
      a[1].id,
      a[4].id,
      a[3].id,
    ])
  })

  it('returns a new array and leaves the input alone', () => {
    const a = [game('X'), game('Y')]
    const out = platformFirst(a)
    expect(out).not.toBe(a)
    expect(a.map((i) => i.platform)).toEqual(['X', 'Y'])
  })
})

describe('bookcaseSections', () => {
  const sections = (items) => bookcaseSections(planBookcase(items))

  it('makes a section of each run of MIN_RUN or more', () => {
    const items = platformFirst([
      ...many('Switch', 20),
      ...many('Nintendo 64', MIN_RUN),
      ...many('PS2', MIN_RUN - 1),
    ])
    const out = sections(items)
    // the five PS2 games are a pool under MIN_RUN, so they join the run before
    expect(out.map((s) => [s.id, s.label, s.count])).toEqual([
      ['platform-switch', 'Switch', 20],
      ['platform-nintendo-64', 'Nintendo 64', MIN_RUN + MIN_RUN - 1],
    ])
  })

  it('pools short runs into Mixed, and a pool under MIN_RUN joins its neighbour', () => {
    const items = [
      ...many('Switch', 20),
      ...many('A', 2),
      ...many('B', 2),
      ...many('N64', 10),
    ]
    const out = sections(items)
    expect(out.map((s) => s.label)).toEqual(['Switch', 'N64'])
    // the four short games joined the Switch run before them
    expect(out[0].count).toBe(24)
  })

  it('a short pool at the start joins the section after it', () => {
    const out = sections([...many('A', 2), ...many('Switch', 20)])
    expect(out.map((s) => [s.label, s.count])).toEqual([['Switch', 22]])
  })

  it('falls back to the shelves when most of the shelf is mixed', () => {
    const items = []
    for (let i = 0; i < 40; i++) items.push(game(`P${i % 20}`))
    const out = sections(items)
    expect(out.every((s) => s.byShelf)).toBe(true)
    expect(out.map((s) => s.label)).toEqual(
      ['Top shelf', 'Middle shelf', 'Bottom shelf'].slice(0, out.length),
    )
    expect(out.map((s) => s.id)[0]).toBe('shelf-top')
    expect(out.reduce((sum, s) => sum + s.count, 0)).toBe(40)
  })

  it('falls back to the shelves for more than five sections', () => {
    const items = []
    for (let p = 0; p < 6; p++) items.push(...many(`Platform ${p}`, MIN_RUN))
    const out = sections(items)
    expect(out.every((s) => s.byShelf)).toBe(true)
  })

  it('counts a platform game on the easel, off the planks', () => {
    const items = [...many('Switch', 10), game('Switch', { status: 'active' })]
    const [section] = sections(items)
    expect(section.count).toBe(11)
    expect(section.ids).toHaveLength(11)
  })

  it('describes where each section stands, in world z', () => {
    const items = platformFirst([...many('Switch', 14), ...many('N64', 8)])
    const plan = planBookcase(items)
    const out = bookcaseSections(plan)
    for (const s of out) {
      expect(s.z1).toBeGreaterThan(s.z0)
      expect(s.spans.length).toBeGreaterThan(0)
      expect(s.z0).toBeGreaterThanOrEqual(plan.shelfZ - plan.width / 2 - 0.2)
      expect(s.z1).toBeLessThanOrEqual(plan.shelfZ + plan.width / 2 + 0.2)
    }
    expect(out[0].row0).toBe(0)
  })

  it('tells two sections of one platform apart by their shelf', () => {
    const items = [...many('A', 20), ...many('B', 20), ...many('A', 20)]
    const out = sections(items)
    const ids = out.map((s) => s.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('is empty with no games on the planks', () => {
    expect(sections([])).toEqual([])
  })
})

describe('wholeBookcase', () => {
  it('spans the sides and every shelf', () => {
    const plan = planBookcase(many('Switch', 30))
    const whole = wholeBookcase(plan)
    expect(whole.row0).toBe(0)
    expect(whole.row1).toBe(plan.rows - 1)
    expect(whole.z1 - whole.z0).toBeCloseTo(plan.width + 0.48)
  })
})

describe('sectionForSelect', () => {
  const items = platformFirst([
    ...many('Nintendo 64', 8),
    ...many('Nintendo Switch', 8),
    game('Nintendo 64', { status: 'active' }),
  ])
  const plan = planBookcase(items)
  const sections = bookcaseSections(plan)
  const n64 = sections.find((s) => s.platform === 'Nintendo 64')
  const sw = sections.find((s) => s.platform === 'Nintendo Switch')
  const standing = (section) =>
    plan.entries.find(
      (e) => e && e.mode === 'stand' && section.ids.includes(e.id),
    )
  const pick = (id, target) => sectionForSelect({ id, plan, sections, target })

  it('names the case section from the whole room, a prop or another section', () => {
    const id = standing(n64).id
    expect(pick(id, null)).toBe(n64)
    expect(pick(id, 'tv')).toBe(n64)
    expect(pick(id, sw.id)).toBe(n64)
  })

  it('leaves the camera in its own section and on the whole bookcase', () => {
    const id = standing(n64).id
    expect(pick(id, n64.id)).toBeNull()
    expect(pick(id, 'all')).toBeNull()
  })

  it('leaves it for the easel and for an unknown game', () => {
    const easel = plan.entries.find((e) => e && e.mode === 'face')
    expect(easel).toBeTruthy()
    expect(pick(easel.id, null)).toBeNull()
    expect(pick('nope', null)).toBeNull()
    expect(
      sectionForSelect({ id: 'x', plan: null, sections, target: null }),
    ).toBeNull()
  })
})
