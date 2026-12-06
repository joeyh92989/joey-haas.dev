import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { planBookcase } from './buildBookcase.js'
import { layoutWall, wallGame } from './coverWall.js'
import { bookcaseSections, platformFirst } from './sections.js'
import { shelfBounds } from './stages.js'
import {
  PROP_IDS,
  PROP_VIEWS,
  VIEWS,
  isTarget,
  isWallTarget,
  sectionTarget,
  targetIds,
  cameraGoal,
  targetView,
  viewFor,
} from './targets.js'

const games = [
  ...Array.from({ length: 40 }, (_, i) => ({
    id: `s${i}`,
    platform: 'Nintendo Switch',
  })),
  ...Array.from({ length: 20 }, (_, i) => ({
    id: `n${i}`,
    platform: 'Nintendo 64',
  })),
]
const plan = planBookcase(platformFirst(games))
const sections = bookcaseSections(plan)

/** The camera pose `RoomCamera` gives a view, as a perspective camera. */
function cameraFor(view, aspect) {
  const D = 36
  const a = (view.a * Math.PI) / 180
  const p = (view.pitch * Math.PI) / 180
  const t = new THREE.Vector3(view.tx, view.ty, view.tz)
  const camera = new THREE.PerspectiveCamera(
    (2 * Math.atan(view.halfW / D / aspect) * 180) / Math.PI,
    aspect,
    6,
    140,
  )
  camera.position.set(
    t.x - Math.cos(a) * Math.cos(p) * D,
    t.y + Math.sin(p) * D,
    t.z + Math.sin(a) * Math.cos(p) * D,
  )
  camera.lookAt(t)
  camera.updateMatrixWorld()
  camera.updateProjectionMatrix()
  return camera
}
const ndc = (camera, x, y, z) => new THREE.Vector3(x, y, z).project(camera)

describe('the fixed views', () => {
  it('keeps the live room view and the phone view', () => {
    expect(VIEWS.room).toEqual({
      tx: 4.5,
      ty: 4.9,
      tz: 5.6,
      a: 31,
      pitch: 14.5,
      halfW: 11.0,
    })
    expect(viewFor(1.6)).toBe(VIEWS.room)
    expect(viewFor(0.5)).toBe(VIEWS.hero)
  })
})

describe('targetView', () => {
  it('is null for no target and for an id the room does not have', () => {
    expect(targetView(null)).toBeNull()
    expect(targetView('nowhere', { plan, sections })).toBeNull()
  })

  it('gives the props the mockup numbers', () => {
    expect(targetView('n64')).toEqual({
      tx: 4.5,
      ty: 0.62,
      tz: 5.95,
      a: 46,
      pitch: 17,
      halfW: 2.5,
    })
    for (const id of ['tv', 'dock', 'rug', 'board']) {
      expect(targetView(id)).toBe(PROP_VIEWS[id])
    }
    expect(targetView('room')).toBe(VIEWS.room)
  })

  it('frames the tally board on the right wall, as in the mockup', () => {
    expect(PROP_IDS).toContain('board')
    expect(targetView('board')).toEqual({
      tx: 10.97,
      ty: 3.4,
      tz: 12.5,
      a: 14,
      pitch: 4,
      halfW: 2.6,
    })
    expect(
      cameraGoal({ target: 'board', plan: null, sections: [], aspect: 1.6 })
        .key,
    ).toMatch(/^board@/)
  })

  it('puts the snow scene on top of the bookcase', () => {
    const view = targetView('hoth', { plan })
    expect(view.tx).toBeCloseTo(shelfBounds(plan).frontX + 1.0)
    expect(view.ty).toBeGreaterThan(plan.shelfH)
    expect(view.tz).toBeCloseTo(plan.shelfZ - 0.35)
  })

  it('waits for the plan on the targets that need the bookcase', () => {
    expect(targetView('hoth')).toBeNull()
    expect(targetView('all')).toBeNull()
    expect(targetView(sections[0].id, { sections })).toBeNull()
  })

  it('frames a section of the real bookcase', () => {
    const view = targetView(sections[0].id, { plan, sections, aspect: 1.6 })
    expect(view.tx).toBeCloseTo(shelfBounds(plan).frontX)
    expect(view.tz).toBeCloseTo((sections[0].z0 + sections[0].z1) / 2)
  })
})

describe('sectionTarget', () => {
  it('covers the whole z extent and every shelf it stands on', () => {
    for (const s of [...sections, { z0: 3, z1: 10.5, row0: 0, row1: 2 }]) {
      for (const aspect of [1.25, 1.6, 2]) {
        const view = sectionTarget(s, plan, aspect)
        const camera = cameraFor(view, aspect)
        const front = shelfBounds(plan).frontX
        const top = plan.plankTop[s.row0] + 1.7
        const bottom = plan.plankTop[s.row1]
        for (const [z, y] of [
          [s.z0, top],
          [s.z1, top],
          [s.z0, bottom],
          [s.z1, bottom],
        ]) {
          const p = ndc(camera, front, y, z)
          expect(Math.abs(p.x)).toBeLessThan(1)
          expect(Math.abs(p.y)).toBeLessThan(1)
        }
      }
    }
  })

  it('is wider for a longer section, and never closer than the minimum', () => {
    const small = sectionTarget({ z0: 6, z1: 6.5, row0: 1, row1: 1 }, plan, 1.6)
    const whole = sectionTarget({ z0: 3, z1: 10, row0: 0, row1: 2 }, plan, 1.6)
    expect(small.halfW).toBeGreaterThanOrEqual(2.5)
    expect(whole.halfW).toBeGreaterThan(small.halfW)
  })

  it('looks at the middle of the shelves it stands on', () => {
    const top = sectionTarget({ z0: 3, z1: 5, row0: 0, row1: 0 }, plan, 1.6)
    const bottom = sectionTarget({ z0: 3, z1: 5, row0: 2, row1: 2 }, plan, 1.6)
    expect(top.ty).toBeGreaterThan(bottom.ty)
  })
})

describe('target ids', () => {
  it('lists all, the sections and the props', () => {
    const ids = targetIds(sections)
    expect(ids[0]).toBe('all')
    for (const s of sections) expect(ids).toContain(s.id)
    for (const id of PROP_IDS) expect(ids).toContain(id)
    expect(isTarget('n64', sections)).toBe(true)
    expect(isTarget('platform-nintendo-64', sections)).toBe(true)
    expect(isTarget('board', sections)).toBe(true)
    expect(isTarget('tally', sections)).toBe(false)
    expect(isTarget(null, sections)).toBe(false)
  })
})

describe('cameraGoal key', () => {
  const base = { inShelf: false, bounds: null, panZ: 0, plan, aspect: 1.6 }
  const section = sections[0]
  it('is the same for the same view, whatever the aspect', () => {
    const a = cameraGoal({ ...base, target: section.id, sections })
    const b = cameraGoal({ ...base, target: section.id, sections, aspect: 2.1 })
    expect(b.key).toBe(a.key)
  })

  it('changes when a re-sort changes the section extent, so the camera eases', () => {
    const a = cameraGoal({ ...base, target: section.id, sections })
    const moved = [{ ...section, z0: section.z0 + 1, z1: section.z1 + 1 }]
    const b = cameraGoal({ ...base, target: section.id, sections: moved })
    expect(b.key).not.toBe(a.key)
    const wider = [{ ...section, z1: section.z1 + 3 }]
    expect(
      cameraGoal({ ...base, target: section.id, sections: wider }).key,
    ).not.toBe(a.key)
  })

  it('is the room, or the shelf, as before', () => {
    expect(cameraGoal({ ...base, target: null, sections }).key).toBe('room')
    expect(
      cameraGoal({
        ...base,
        inShelf: true,
        bounds: shelfBounds(plan),
        target: 'n64',
        sections,
      }).key,
    ).toBe('shelf')
  })
})

describe('the cover wall as a goal', () => {
  const base = { inShelf: false, bounds: null, panZ: 0, plan, aspect: 1.6 }
  const wall = layoutWall({
    games: Array.from({ length: 40 }, (_, i) =>
      wallGame(`s${i}`, [0.11, 1.72, 1.05]),
    ),
    aspect: 1.6,
  })

  it('knows the games targets: All games and each section, not a prop', () => {
    expect(isWallTarget('all', sections)).toBe(true)
    expect(isWallTarget(sections[0].id, sections)).toBe(true)
    expect(isWallTarget('tv', sections)).toBe(false)
    expect(isWallTarget(null, sections)).toBe(false)
  })

  it("uses the wall's view on a games target, keyed by the target", () => {
    const goal = cameraGoal({ ...base, target: 'all', sections, wall })
    expect(goal.view).toBe(wall.view)
    expect(goal.key.startsWith('wall:all@')).toBe(true)
    const other = cameraGoal({
      ...base,
      target: sections[0].id,
      sections,
      wall,
    })
    expect(other.key).not.toBe(goal.key)
  })

  it('does not move the camera when the page turns, and moves when the frame changes', () => {
    const second = layoutWall({
      games: Array.from({ length: 40 }, (_, i) =>
        wallGame(`s${i}`, [0.11, 1.72, 1.05]),
      ),
      aspect: 1.6,
      page: 1,
    })
    const a = cameraGoal({ ...base, target: 'all', sections, wall })
    const b = cameraGoal({ ...base, target: 'all', sections, wall: second })
    expect(b.key).toBe(a.key)
    const wide = { view: { ...wall.view, halfW: wall.view.halfW + 2 } }
    expect(
      cameraGoal({ ...base, target: 'all', sections, wall: wide }).key,
    ).not.toBe(a.key)
  })

  it('leaves props, the room and the plain zoom (no wall yet) as they were', () => {
    expect(cameraGoal({ ...base, target: 'tv', sections, wall }).key).toMatch(
      /^tv@/,
    )
    expect(cameraGoal({ ...base, target: 'all', sections }).key).toMatch(
      /^all@/,
    )
  })
})
