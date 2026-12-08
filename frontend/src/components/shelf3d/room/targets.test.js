import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { planBookcase } from './buildBookcase.js'
import { bookcaseSections, platformFirst } from './sections.js'
import { SHEET_WIDEN, shelfBounds } from './stages.js'
import {
  PROP_IDS,
  WANT_AT,
  PROP_VIEWS,
  SECTION_VIEW,
  VIEWS,
  isTarget,
  sectionTarget,
  targetIds,
  cameraGoal,
  targetView,
  viewFor,
  BOOKCASE_FRONT_X,
  wantBoxHidden,
} from './targets.js'
import { wantBounds } from './buildWantBox.js'
import { wholeBookcase } from './sections.js'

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
    for (const id of ['tv', 'board']) {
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

  it('frames the want box on the floor, and `at=want` is a target', () => {
    expect(PROP_IDS).toEqual(['tv', 'n64', 'board', 'want'])
    expect(isTarget('want', sections)).toBe(true)
    expect(isTarget('want', [])).toBe(true)
    const view = targetView('want')
    expect(view).toBe(PROP_VIEWS.want)
    // Looks at the box, a little above the floor, tilted down.
    expect(Math.abs(view.tx - WANT_AT.x)).toBeLessThan(1)
    expect(Math.abs(view.tz - WANT_AT.z)).toBeLessThan(1.5)
    expect(view.ty).toBeLessThan(2)
    expect(
      cameraGoal({ target: 'want', plan: null, sections: [], aspect: 1.6 }).key,
    ).toMatch(/^want@/)
  })

  it('has no target for the Switch dock, the snow scene or the rug', () => {
    for (const id of ['dock', 'hoth', 'rug']) {
      expect(PROP_IDS).not.toContain(id)
      expect(PROP_VIEWS[id]).toBeUndefined()
      expect(isTarget(id, sections)).toBe(false)
      expect(targetView(id, { plan, sections })).toBeNull()
    }
  })

  it('waits for the plan on the targets that need the bookcase', () => {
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

  it('squares up to the bookcase front at 13 degrees, the same for all', () => {
    expect(SECTION_VIEW.a).toBe(13)
    const small = sectionTarget(sections[0], plan, 16 / 9)
    expect(small.a).toBe(13)
    expect(targetView('all', { plan, sections, aspect: 16 / 9 }).a).toBe(13)
  })

  it('fits a narrow and a wide section in a 16:9 frame with a margin', () => {
    const aspect = 16 / 9
    const narrow = { z0: 6, z1: 6.6, row0: 1, row1: 1 }
    const wide = { z0: 3, z1: 10.5, row0: 0, row1: 2 }
    for (const s of [narrow, wide]) {
      const view = sectionTarget(s, plan, aspect)
      const cos = Math.cos((view.a * Math.PI) / 180)
      // The width the section takes, foreshortened by the yaw, plus a margin.
      expect(view.halfW).toBeGreaterThan(((s.z1 - s.z0) / 2) * cos + 0.3)
      // The height: the frame's half height holds every shelf with a margin.
      const tall =
        (plan.plankTop[s.row0] + 1.8 - plan.plankTop[s.row1]) / 2 + 0.2
      expect(view.halfW / aspect).toBeGreaterThanOrEqual(tall)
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

describe('cameraGoal with the phone sheet open', () => {
  const input = {
    inShelf: false,
    target: null,
    bounds: null,
    panZ: 0,
    plan,
    sections,
    aspect: 0.5,
  }
  it('widens the frame by SHEET_WIDEN and changes the key', () => {
    const plain = cameraGoal(input)
    const open = cameraGoal({ ...input, sheet: true })
    expect(open.view.halfW).toBeCloseTo(plain.view.halfW * SHEET_WIDEN)
    expect(open.key).not.toBe(plain.key)
    expect(cameraGoal({ ...input, sheet: false })).toEqual(plain)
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

describe('the want box and the section views (#780)', () => {
  const mk = (platform, n) =>
    Array.from({ length: n }, (_, i) => ({ id: `${platform}${i}`, platform }))
  const sets = [
    games,
    [...mk('Nintendo Switch 2', 40), ...mk('Nintendo Switch', 25)],
    [
      ...mk('Nintendo Switch', 30),
      ...mk('Nintendo Switch 2', 30),
      ...mk('N64', 9),
    ],
    mk('Nintendo Switch 2', 9),
  ]
  const aspects = [1, 1.25, 1.6, 16 / 9, 2]
  /** Screen rect of a world box, in NDC. */
  const rect = (camera, b) => {
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = Infinity
    let y1 = -Infinity
    for (const x of [b[0], b[3]])
      for (const y of [b[1], b[4]])
        for (const z of [b[2], b[5]]) {
          const v = ndc(camera, x, y, z)
          x0 = Math.min(x0, v.x)
          x1 = Math.max(x1, v.x)
          y0 = Math.min(y0, v.y)
          y1 = Math.max(y1, v.y)
        }
    return { x0, x1, y0, y1 }
  }
  const overlaps = (a, b) =>
    Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0) &&
    Math.min(a.y1, b.y1) > Math.max(a.y0, b.y0)

  it('covers cases of the whole-bookcase frame, which is why it steps aside', () => {
    let covered = 0
    for (const set of sets) {
      const p = planBookcase(platformFirst(set))
      for (const aspect of aspects) {
        const all = wholeBookcase(p)
        const camera = cameraFor(sectionTarget(all, p, aspect), aspect)
        const cases = [
          BOOKCASE_FRONT_X,
          p.plankTop.at(-1),
          all.z0,
          BOOKCASE_FRONT_X,
          p.plankTop[0] + 1.8,
          all.z1,
        ]
        if (overlaps(rect(camera, wantBounds()), rect(camera, cases))) covered++
      }
    }
    expect(covered).toBeGreaterThan(0)
  })

  it('steps aside for every section view and the whole bookcase, at every aspect', () => {
    for (const set of sets) {
      const p = planBookcase(platformFirst(set))
      for (const aspect of aspects) {
        for (const section of [...bookcaseSections(p), wholeBookcase(p)]) {
          const view = sectionTarget(section, p, aspect)
          expect(wantBoxHidden(view.tx), `${section.id}@${aspect}`).toBe(true)
          expect(view.tx).toBe(BOOKCASE_FRONT_X)
        }
      }
    }
  })

  it('stays in the room, the phone hero and every prop view', () => {
    for (const view of [VIEWS.room, VIEWS.hero, ...Object.values(PROP_VIEWS)]) {
      expect(wantBoxHidden(view.tx)).toBe(false)
    }
  })

  it('is on screen in the room and the phone hero view', () => {
    for (const [view, aspects2] of [
      [VIEWS.room, [1.25, 1.6]],
      [VIEWS.hero, [0.46, 0.6]],
    ]) {
      for (const aspect of aspects2) {
        const r = rect(cameraFor(view, aspect), wantBounds())
        expect(r.x0).toBeGreaterThan(-1)
        expect(r.x1).toBeLessThan(1)
        expect(r.y0).toBeGreaterThan(-1)
        expect(r.y1).toBeLessThan(1)
      }
    }
  })
})
