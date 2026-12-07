import { describe, expect, it } from 'vitest'
import { planBookcase } from './buildBookcase.js'
import {
  MOVE_SECONDS,
  SHELF_VIEW,
  caseZ,
  clampPan,
  easeInOut,
  nearestCase,
  needsFollow,
  panAfterDrag,
  shelfBounds,
  shelfView,
  sheetView,
  SHEET_WIDEN,
  startMove,
  stepCamera,
  stepId,
  tapAction,
  WANT_TAP,
  wantTapPlace,
} from './stages.js'

const items = Array.from({ length: 60 }, (_, i) => ({
  id: i + 1,
  title: `Game ${i + 1}`,
  platform: 'PlayStation 2',
  status: 'backlog',
}))
const plan = planBookcase(items)
const bounds = shelfBounds(plan)

describe('shelf bounds and pan', () => {
  it('frames the bookcase and clamps the pan inside it', () => {
    expect(bounds.z1 - bounds.z0).toBeCloseTo(plan.width + 0.48)
    expect(clampPan(bounds, -100)).toBeCloseTo(bounds.z0 + 2.2)
    expect(clampPan(bounds, 1000)).toBeCloseTo(bounds.z1 - 2.2)
    const middle = (bounds.z0 + bounds.z1) / 2
    expect(clampPan(bounds, middle)).toBe(middle)
    expect(clampPan(null, 5)).toBe(5)
  })

  it('centres a bookcase narrower than the frame', () => {
    const narrow = { z0: 10, z1: 13, frontX: 0 }
    expect(clampPan(narrow, 0)).toBe(11.5)
  })

  it('a drag to the right looks further left, and stays clamped', () => {
    const mid = (bounds.z0 + bounds.z1) / 2
    expect(panAfterDrag(bounds, mid, 40, 390)).toBeLessThan(mid)
    expect(panAfterDrag(bounds, mid, -40, 390)).toBeGreaterThan(mid)
    expect(panAfterDrag(bounds, mid, 1e5, 390)).toBeCloseTo(bounds.z0 + 2.2)
    expect(panAfterDrag(bounds, mid, -1e5, 390)).toBeCloseTo(bounds.z1 - 2.2)
  })

  it('shelfView looks at the pan from the front', () => {
    expect(shelfView(bounds, 12)).toEqual({
      ...SHELF_VIEW,
      tx: bounds.frontX,
      tz: 12,
    })
  })

  it('finds a case along the shelf, and none for the easel', () => {
    const entry = plan.entries[0]
    expect(caseZ(plan, entry.id)).toBeCloseTo(plan.shelfZ + entry.home[0])
    expect(caseZ(plan, 'nope')).toBe(null)
  })

  it('follows a case only when it is far from the middle', () => {
    expect(needsFollow(10, 10.5)).toBe(false)
    expect(needsFollow(10, 12)).toBe(true)
  })
})

describe('the stage machine: tapAction', () => {
  const base = {
    staged: true,
    view: 'shelf',
    pulledId: null,
    selectedId: null,
    hit: { id: null, shelf: true },
  }
  it('tap 1 pulls a case, tap 2 on it shows it', () => {
    expect(tapAction({ ...base, hit: { id: 3, shelf: true } })).toEqual({
      type: 'pull',
      id: 3,
    })
    expect(
      tapAction({ ...base, pulledId: 3, hit: { id: 3, shelf: true } }),
    ).toEqual({ type: 'show', id: 3 })
  })

  it('a tap on another case moves the pull', () => {
    expect(
      tapAction({ ...base, pulledId: 3, hit: { id: 4, shelf: true } }),
    ).toEqual({ type: 'pull', id: 4 })
  })

  it('a tap elsewhere puts the pulled case back, or does nothing', () => {
    expect(
      tapAction({ ...base, pulledId: 3, hit: { id: null, shelf: false } }),
    ).toEqual({ type: 'putback' })
    expect(tapAction({ ...base, hit: { id: null, shelf: false } })).toEqual({
      type: 'none',
    })
  })

  it('a tap while a case is shown puts everything back', () => {
    expect(
      tapAction({
        ...base,
        selectedId: 3,
        pulledId: 3,
        hit: { id: 5, shelf: true },
      }),
    ).toEqual({ type: 'close' })
  })

  it('room to shelf: a tap on the bookcase browses, looking at the case under it', () => {
    const room = { ...base, view: 'room' }
    expect(tapAction({ ...room, hit: { id: 7, shelf: true } })).toEqual({
      type: 'browse',
      id: 7,
    })
    expect(tapAction({ ...room, hit: { id: null, shelf: true } })).toEqual({
      type: 'browse',
      id: null,
    })
    // Off the bookcase in the room view does not browse.
    expect(tapAction({ ...room, hit: { id: null, shelf: false } }).type).toBe(
      'none',
    )
  })

  it('without stages (a desktop with a finger), the bookcase is not a button', () => {
    expect(
      tapAction({
        ...base,
        staged: false,
        view: 'room',
        hit: { id: 7, shelf: true },
      }),
    ).toEqual({ type: 'pull', id: 7 })
  })
})

describe('nearestCase', () => {
  const points = [
    { id: 'a', x: 100, y: 100 },
    { id: 'b', x: 120, y: 100 },
    { id: 'c', x: 300, y: 300 },
  ]
  it('takes the nearest within the radius', () => {
    expect(nearestCase(points, { x: 112, y: 104 }, 30)).toBe('b')
    expect(nearestCase(points, { x: 104, y: 100 }, 30)).toBe('a')
  })
  it('is null when nothing is in reach', () => {
    expect(nearestCase(points, { x: 200, y: 200 }, 30)).toBe(null)
    expect(nearestCase([], { x: 0, y: 0 }, 30)).toBe(null)
  })
})

describe('stepId (Previous and Next)', () => {
  const order = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }]
  it('steps through every game when nothing is searched', () => {
    expect(stepId(order, null, 2, 1)).toBe(3)
    expect(stepId(order, null, 2, -1)).toBe(1)
  })
  it('skips games the search dimmed', () => {
    const matched = new Set([1, 4])
    expect(stepId(order, matched, 1, 1)).toBe(4)
    expect(stepId(order, matched, 4, -1)).toBe(1)
  })
  it('skips the easel case, which the shelf view cannot follow', () => {
    const planned = {
      shelfZ: 10,
      entries: [
        { id: 1, row: 0, home: [0] },
        { id: 2, row: -1, home: [0] },
        { id: 3, row: 1, home: [1] },
      ],
    }
    const three = [{ id: 1 }, { id: 2 }, { id: 3 }]
    expect(stepId(three, null, 1, 1, planned)).toBe(3)
    expect(stepId(three, null, 3, -1, planned)).toBe(1)
    expect(stepId(three, null, 1, 1)).toBe(2)
  })
  it('wraps at the ends', () => {
    expect(stepId(order, null, 4, 1)).toBe(1)
    expect(stepId(order, null, 1, -1)).toBe(4)
  })
  it('starts at an end when nothing is pulled, and is null with no match', () => {
    expect(stepId(order, null, null, 1)).toBe(1)
    expect(stepId(order, null, null, -1)).toBe(4)
    expect(stepId(order, new Set(), 1, 1)).toBe(null)
  })
})

describe('stepCamera', () => {
  const room = { tx: 0, ty: 0, tz: 0, a: 40, pitch: 20, halfW: 8 }
  const shelf = { tx: 1, ty: 4, tz: 10, a: 14, pitch: 6, halfW: 2.5 }
  const camera = () => ({ cur: { ...room }, from: {}, t: 1 })

  it('eases between stages over about 0.85 s, asking for frames until it arrives', () => {
    const cam = camera()
    startMove(cam)
    expect(stepCamera(cam, shelf, 0.1, false)).toBe(true)
    expect(cam.cur.halfW).toBeLessThan(room.halfW)
    expect(cam.cur.halfW).toBeGreaterThan(shelf.halfW)
    let frames = 0
    while (stepCamera(cam, shelf, 1 / 60, false)) frames++
    expect(frames).toBeGreaterThan(30)
    expect(frames).toBeLessThan(Math.ceil(MOVE_SECONDS * 60))
    expect(cam.cur.tz).toBeCloseTo(10)
    expect(cam.cur.halfW).toBeCloseTo(2.5)
    // At rest: no more frames.
    expect(stepCamera(cam, shelf, 1 / 60, false)).toBe(false)
  })

  it('is a cut under reduced motion', () => {
    const cam = camera()
    startMove(cam)
    expect(stepCamera(cam, shelf, 1 / 60, true)).toBe(false)
    expect(cam.cur).toEqual(shelf)
    expect(cam.t).toBe(1)
  })

  it('follows a pan with a short ease, then settles', () => {
    const cam = { cur: { ...shelf }, from: {}, t: 1 }
    const goal = { ...shelf, tz: 12 }
    expect(stepCamera(cam, goal, 1 / 60, false)).toBe(true)
    expect(cam.cur.tz).toBeGreaterThan(10)
    expect(cam.cur.tz).toBeLessThan(12)
    for (let i = 0; i < 120; i++) stepCamera(cam, goal, 1 / 60, false)
    expect(stepCamera(cam, goal, 1 / 60, false)).toBe(false)
    expect(cam.cur.tz).toBeCloseTo(12, 2)
  })

  it('easeInOut runs 0 to 1', () => {
    expect(easeInOut(0)).toBe(0)
    expect(easeInOut(1)).toBe(1)
    expect(easeInOut(0.5)).toBeCloseTo(0.5)
  })
})

describe('sheetView', () => {
  it('widens the frame a little and keeps everything else', () => {
    const view = { tx: 1, ty: 2, tz: 3, a: 14, pitch: 6, halfW: 2.5 }
    const wide = sheetView(view)
    expect(wide).toEqual({ ...view, halfW: 2.5 * SHEET_WIDEN })
    expect(SHEET_WIDEN).toBeGreaterThan(1)
    expect(SHEET_WIDEN).toBeLessThan(1.3)
  })
})

describe('wantTapPlace', () => {
  const size = { width: 390, height: 520 }
  it('hangs the button just above the box, centred on it', () => {
    expect(wantTapPlace({ x: 150, y: 300 }, size)).toEqual({ x: 150, y: 294 })
  })
  it('keeps it inside the stage and under the stage button', () => {
    const { w, margin, clearTop, h } = WANT_TAP
    expect(wantTapPlace({ x: -50, y: 300 }, size).x).toBe(w / 2 + margin)
    expect(wantTapPlace({ x: 900, y: 300 }, size).x).toBe(
      size.width - w / 2 - margin,
    )
    expect(wantTapPlace({ x: 150, y: 10 }, size).y).toBe(clearTop + h)
    expect(wantTapPlace({ x: 150, y: 9000 }, size).y).toBe(size.height - margin)
  })
})
