import { describe, expect, it } from 'vitest'
import {
  CAMERA_FOV,
  EYE_RISE,
  layoutShelf,
  shapeFor,
  SHAPES,
} from './shelf3dLayout'

const item = (id, platform, extra = {}) => ({
  id,
  platform,
  physical_format: null,
  disc_format: null,
  status: 'backlog',
  favorite: false,
  title: `Game ${id}`,
  created_at: '2026-01-01T00:00:00Z',
  ...extra,
})

const many = (n, platform, start = 0) =>
  Array.from({ length: n }, (_, i) => item(start + i, platform))

describe('shapeFor', () => {
  it('maps Switch and Switch 2 to switch', () => {
    expect(shapeFor(item(1, 'Nintendo Switch'))).toBe('switch')
    expect(shapeFor(item(1, 'Nintendo Switch 2'))).toBe('switch')
  })
  it('maps Nintendo 64 to n64', () => {
    expect(shapeFor(item(1, 'Nintendo 64'))).toBe('n64')
  })
  it('maps a disc_format or disc platform to disc', () => {
    expect(shapeFor(item(1, 'PC', { disc_format: 'blu-ray' }))).toBe('disc')
    for (const p of ['PlayStation 5', 'Xbox 360', 'Wii U', 'Nintendo GameCube'])
      expect(shapeFor(item(1, p))).toBe('disc')
  })
  it('falls back to default, including no platform', () => {
    expect(shapeFor(item(1, null))).toBe('default')
    expect(shapeFor(item(1, 'Game Boy'))).toBe('default')
    expect(shapeFor({})).toBe('default')
  })
})

describe('layoutShelf', () => {
  it('draws one shelf for an empty list', () => {
    const l = layoutShelf([], { rowWidth: 2.6 })
    expect(l.slots).toEqual([])
    expect(l.rows).toBe(1)
    expect(l.planks).toHaveLength(1)
    for (const c of ['all', 'playing', 'favorites']) {
      expect(l.cameras[c].position).toHaveLength(3)
      expect(l.cameras[c].target).toHaveLength(3)
    }
  })

  it('places one item on its plank, back at z -1.9', () => {
    const l = layoutShelf([item(7, 'Nintendo Switch')])
    const [s] = l.slots
    expect(s).toMatchObject({ id: 7, index: 0, row: 0, shape: 'switch' })
    expect(s.size).toEqual([0.11, 1.72, 1.05])
    const plankTop = l.planks[0].position[1] + l.planks[0].size[1] / 2
    // 0.03 inset keeps the outline hull off the plank.
    expect(s.position[1]).toBeCloseTo(plankTop + 0.03 + 1.72 / 2)
    expect(s.position[2]).toBeCloseTo(-1.9 + 1.05 / 2)
  })

  it('fills a row then wraps', () => {
    // 0.15 wide cases + 0.012 gap: 16 fit in 2.6
    const l = layoutShelf(many(17, 'PlayStation 5'), { rowWidth: 2.6 })
    const rows = l.slots.map((s) => s.row)
    expect(rows.filter((r) => r === 0)).toHaveLength(16)
    expect(rows[16]).toBe(1)
    expect(l.rows).toBe(2)
    expect(l.planks).toHaveLength(2)
  })

  it('packs a mixed row without overlap and within rowWidth', () => {
    const items = [
      item(1, 'Nintendo Switch'),
      item(2, 'Nintendo 64'),
      item(3, null),
      item(4, 'Nintendo Switch 2'),
    ]
    const l = layoutShelf(items, { rowWidth: 2.6 })
    expect(l.rows).toBe(1)
    const spans = l.slots.map((s) => [
      s.position[0] - s.size[0] / 2,
      s.position[0] + s.size[0] / 2,
    ])
    spans.forEach(([a, b], i) => {
      expect(a).toBeGreaterThanOrEqual(-1.3 - 1e-9)
      expect(b).toBeLessThanOrEqual(1.3 + 1e-9)
      if (i) expect(a).toBeGreaterThanOrEqual(spans[i - 1][1] - 1e-9)
    })
  })

  it('lays 109 games in today mix into 9 +- 1 rows, all inside bounds', () => {
    const items = [
      ...many(63, 'Nintendo Switch'),
      ...many(14, 'Nintendo Switch 2', 100),
      ...many(31, 'Nintendo 64', 200),
      item(300, null),
    ]
    const l = layoutShelf(items, { rowWidth: 2.6 })
    expect(items).toHaveLength(109)
    expect(l.slots).toHaveLength(109)
    expect(Math.abs(l.rows - 9)).toBeLessThanOrEqual(1)
    for (const s of l.slots) {
      expect(Math.abs(s.position[0]) + s.size[0] / 2).toBeLessThanOrEqual(
        l.bounds.width / 2 + 1e-9,
      )
      expect(s.position[1] - s.size[1] / 2).toBeGreaterThanOrEqual(-1e-9)
      expect(s.position[1] + s.size[1] / 2).toBeLessThanOrEqual(
        l.bounds.height + 1e-9,
      )
    }
  })

  it('keeps hulls off the plank, the backplate and the ceiling', () => {
    const l = layoutShelf(many(40, 'Nintendo 64'), { rowWidth: 2.6 })
    const hull = 0.028
    for (const s of l.slots) {
      const plank = l.planks[s.row]
      const plankTop = plank.position[1] + plank.size[1] / 2
      expect(s.position[1] - s.size[1] / 2 - plankTop).toBeGreaterThanOrEqual(
        hull,
      )
      expect(s.position[2] - s.size[2] / 2).toBeCloseTo(-1.9)
      expect(plank.position[2] - plank.size[2] / 2).toBeCloseTo(-1.9)
      // The ceiling plank bottom is bounds.height - 0.08.
      expect(
        l.bounds.height - 0.08 - (s.position[1] + s.size[1] / 2),
      ).toBeGreaterThanOrEqual(hull)
    }
  })

  it('stacks rows from the top down', () => {
    const l = layoutShelf(many(40, 'PlayStation 5'), { rowWidth: 2.6 })
    const y = (row) => l.slots.find((s) => s.row === row).position[1]
    expect(y(0)).toBeGreaterThan(y(1))
  })

  it('falls back to the all camera when nothing is playing or favorite', () => {
    const l = layoutShelf(many(5, 'Nintendo Switch'), { rowWidth: 2.6 })
    expect(l.cameras.playing).toEqual(l.cameras.all)
    expect(l.cameras.favorites).toEqual(l.cameras.all)
  })

  it('frames playing and favorite slots when they exist', () => {
    const items = many(60, 'PlayStation 5')
    items[0] = { ...items[0], status: 'active' }
    items[59] = { ...items[59], favorite: true }
    const l = layoutShelf(items, { rowWidth: 2.6 })
    expect(l.cameras.playing).not.toEqual(l.cameras.all)
    expect(l.cameras.favorites).not.toEqual(l.cameras.all)
    expect(l.cameras.playing.target[1]).toBeGreaterThan(
      l.cameras.favorites.target[1],
    )
  })

  it('is deterministic', () => {
    const items = [
      ...many(30, 'Nintendo 64'),
      ...many(30, 'Nintendo Switch', 50),
    ]
    expect(layoutShelf(items, { rowWidth: 2.6 })).toEqual(
      layoutShelf(items, { rowWidth: 2.6 }),
    )
  })

  describe('width from aspect', () => {
    const today = () => [
      ...many(63, 'Nintendo Switch'),
      ...many(14, 'Nintendo Switch 2', 100),
      ...many(31, 'Nintendo 64', 200),
      item(300, null),
    ]
    const framed = (l) => (l.bounds.width + 0.2) / l.bounds.height

    it('lays today mix at 4/3 as about three rows of about 7 units', () => {
      const l = layoutShelf(today())
      expect(l.rows).toBe(3)
      expect(l.bounds.width).toBeGreaterThan(6.5)
      expect(l.bounds.width).toBeLessThan(8)
      expect(Math.abs(framed(l) - 4 / 3)).toBeLessThan(0.15)
      expect(l.slots).toHaveLength(109)
    })

    it('goes narrower with more rows for a portrait aspect', () => {
      const wide = layoutShelf(today(), { aspect: 4 / 3 })
      const tall = layoutShelf(today(), { aspect: 3 / 4 })
      expect(tall.bounds.width).toBeLessThan(wide.bounds.width)
      expect(tall.rows).toBeGreaterThan(wide.rows)
      expect(Math.abs(framed(tall) - 3 / 4)).toBeLessThan(0.15)
    })

    it('keeps a handful of games at the minimum width on one row', () => {
      const l = layoutShelf(many(6, 'Nintendo Switch'))
      expect(l.rows).toBe(1)
      expect(l.bounds.width).toBeCloseTo(2.6)
    })

    it('caps the width at 12 units', () => {
      const l = layoutShelf(many(400, 'Nintendo 64'), { aspect: 20 })
      expect(l.bounds.width).toBeLessThanOrEqual(12 + 1e-9)
    })

    it('lets an explicit rowWidth win over the aspect', () => {
      const l = layoutShelf(today(), { aspect: 3 / 4, rowWidth: 5 })
      expect(l.bounds.width).toBe(5)
    })

    it('is deterministic', () => {
      expect(layoutShelf(today(), { aspect: 1.2 })).toEqual(
        layoutShelf(today(), { aspect: 1.2 }),
      )
    })
  })

  it('fits the preset cameras like the scene: shared fov, given aspect, eye rise', () => {
    const t = Math.tan((CAMERA_FOV * Math.PI) / 360)
    expect(CAMERA_FOV).toBe(24)
    for (const aspect of [0.75, 1.7]) {
      const l = layoutShelf(many(109, 'Nintendo 64'), { aspect })
      const { position, target } = l.cameras.all
      // FitCamera: max(h / 2t, w / (2t * aspect)) * 1.1 + depth / 2, eye risen.
      const height = l.bounds.height + 0.6
      const width = l.bounds.width + 0.6
      const d =
        Math.max(height / 2 / t, width / 2 / (t * aspect)) * 1.1 + 2.0 / 2
      expect(position[2] - target[2]).toBeCloseTo(d, 4)
      expect(position[1] - target[1]).toBeCloseTo(EYE_RISE)
      expect(target[2]).toBeCloseTo(-0.9)
    }
  })

  it('exposes the shape table', () => {
    expect(SHAPES.n64.size).toEqual([0.34, 1.28, 1.85])
  })
})
