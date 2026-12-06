import { shelfBounds, shelfView, SHELF_VIEW } from './stages.js'
import { wholeBookcase } from './sections.js'

/**
 * The room's camera targets, as pure numbers (no three, no React): the whole
 * room, the props, and a view of each section of the real bookcase. Framing
 * numbers are from the mockup's `README.md` (`2026-12-05-shelf3d-zoom-cart`).
 *
 * A view is `{ tx, ty, tz, a, pitch, halfW }`: the look-at point, the yaw and
 * the downward tilt in degrees, and the half-width of the frame at the
 * look-at point, so the field of view follows the canvas's aspect.
 *
 * The cover wall (#758) replaces the plain zoom on a games target (All games and
 * each section): `wallView` is its camera view, which `cameraGoal` takes from the
 * layout the page computed (`room/coverWall.js`), keyed by the target's id. The
 * tally board comes in #759: add its id and view to `PROP_VIEWS` then.
 */

/**
 * The fixed views. The desktop view frames the whole room (the live numbers,
 * not the mockup's ty 4.0 and halfW 10.7); the portrait phone view ("hero") is
 * closer, on the TV and the shelf.
 */
export const VIEWS = {
  room: { tx: 4.5, ty: 4.9, tz: 5.6, a: 31, pitch: 14.5, halfW: 11.0 },
  hero: { tx: 4.7, ty: 3.5, tz: 5.3, a: 40, pitch: 20, halfW: 7.7 },
}

/** The view for a canvas aspect (width / height): portrait gets the phone view. */
export function viewFor(aspect) {
  return aspect < 1 ? VIEWS.hero : VIEWS.room
}

/** The props the camera can go to, in the rail's order. */
export const PROP_IDS = ['tv', 'n64', 'dock', 'hoth', 'rug', 'board']

/** Views of the props that do not depend on the bookcase. */
export const PROP_VIEWS = {
  tv: { tx: 3.7, ty: 6.7, tz: 2.6, a: 34, pitch: 9, halfW: 4.6 },
  n64: { tx: 4.5, ty: 0.62, tz: 5.95, a: 46, pitch: 17, halfW: 2.5 },
  dock: { tx: 0.7, ty: 5.25, tz: 3.2, a: 42, pitch: 12, halfW: 2.5 },
  rug: { tx: 0.7, ty: 0.3, tz: 6.7, a: 31, pitch: 24, halfW: 3.5 },
  // The tally board on the right wall (`room/buildTallyBoard.js`, #759).
  board: { tx: 10.97, ty: 3.4, tz: 12.5, a: 14, pitch: 4, halfW: 2.6 },
}

/** The snow scene stands on the bookcase, so its view follows the plan. */
export function hothView(plan) {
  const { frontX } = shelfBounds(plan)
  return {
    tx: frontX + 1.0,
    ty: plan.shelfH + 0.85,
    tz: plan.shelfZ - 0.35,
    a: 31,
    pitch: 11,
    halfW: 3.3,
  }
}

/** A section's frame is never closer than this half-width. */
const MIN_HALF_W = 2.5
/** Room kept past a section's edge, sideways and above and below. */
const PAD_X = 0.5
const PAD_Y = 0.45
/** A case on a plank is at most this tall (the keep case, with its clearance). */
const CASE_H = 1.8

/**
 * The view of a section of the bookcase (or of the whole of it): the bookcase's
 * front, looking at the middle of the section's z-extent and of the shelves it
 * stands on, like `shelfView` but wide and tall enough to hold it. The frame
 * is the larger of what the width needs (the z-extent, foreshortened by the
 * yaw) and what the height needs at this aspect.
 *
 * @param {{ z0: number, z1: number, row0: number, row1: number }} section
 * @param {{ plankTop: number[], shelfH: number, shelfZ: number, width: number }} plan
 * @param {number} aspect The canvas's width over its height.
 */
export function sectionTarget(section, plan, aspect) {
  const { frontX } = shelfBounds(plan)
  const { a, pitch } = SHELF_VIEW
  const lo = plan.plankTop[section.row1]
  const hi = plan.plankTop[section.row0] + CASE_H
  const wide = ((section.z1 - section.z0) / 2) * Math.cos((a * Math.PI) / 180)
  const tall = (hi - lo) / 2 + PAD_Y
  return {
    tx: frontX,
    ty: (lo + hi) / 2,
    tz: (section.z0 + section.z1) / 2,
    a,
    pitch,
    halfW: Math.max(
      MIN_HALF_W,
      wide + PAD_X,
      tall * Math.max(aspect || 1, 0.5),
    ),
  }
}

/**
 * Every id the camera can go to, for a bookcase's sections: `all` (the whole
 * bookcase, until the cover wall replaces it), each section, and the props.
 *
 * @param {Array<{ id: string }>} sections
 * @returns {string[]}
 */
export function targetIds(sections = []) {
  return ['all', ...sections.map((s) => s.id), ...PROP_IDS]
}

/** Whether `id` is a games target (All games or a section), which shows the cover wall. */
export function isWallTarget(id, sections = []) {
  return id === 'all' || sections.some((s) => s.id === id)
}

/** Whether `id` is a target the room has. A prop is one with no plan too. */
export function isTarget(id, sections = []) {
  return typeof id === 'string' && targetIds(sections).includes(id)
}

/**
 * The camera view for a target id, or null for no target, an unknown id, or a
 * bookcase target before the bookcase is planned (the camera stays on the room
 * view and moves when the plan arrives).
 *
 * @param {string|null} id
 * @param {{ plan?: object|null, sections?: Array, aspect?: number }} [context]
 */
export function targetView(
  id,
  { plan = null, sections = [], aspect = 1.6 } = {},
) {
  if (!id) return null
  if (id === 'room') return VIEWS.room
  if (PROP_VIEWS[id]) return PROP_VIEWS[id]
  if (!plan) return null
  if (id === 'hoth') return hothView(plan)
  if (id === 'all') return sectionTarget(wholeBookcase(plan), plan, aspect)
  const section = sections.find((s) => s.id === id)
  return section ? sectionTarget(section, plan, aspect) : null
}

/** The aspect the goal key is computed at. */
const HASH_ASPECT = 1.6

/**
 * Where the camera should be: the phone's shelf view, else a target's view,
 * else the room. `key` names the goal; the camera starts a 0.85 s move
 * whenever it changes. A target whose view is not known yet (the bookcase is
 * not planned) is the room until it is, so the camera moves when it arrives.
 *
 * @param {object} input
 * @param {boolean} input.inShelf The phone's shelf stage is on.
 * @param {string|null} input.target The zoom target's id (desktop only).
 * @param {object|null} input.bounds `shelfBounds(plan)`, or null.
 * @param {number} input.panZ The shelf view's pan (world z).
 * @param {object|null} input.plan
 * @param {Array} input.sections
 * @param {number} input.aspect
 * @param {{ view: object }|null} [input.wall] The cover wall's layout
 *   (`layoutWall`): on a games target its view replaces the plain zoom.
 * @returns {{ key: string, view: object }}
 */
export function cameraGoal({
  inShelf,
  target,
  bounds,
  panZ,
  plan,
  sections,
  aspect,
  wall = null,
}) {
  if (inShelf) return { key: 'shelf', view: shelfView(bounds, panZ) }
  if (wall && isWallTarget(target, sections)) {
    // The wall's frame holds its widest page, so a page turn is no new goal.
    const r = (n) => Math.round(n * 100) / 100
    return { key: `wall:${target}@${r(wall.view.halfW)}`, view: wall.view }
  }
  const view = targetView(target, { plan, sections, aspect })
  if (view) {
    // The key holds the view's rounded place and size (at a fixed aspect, so
    // a window resize is not a new goal): a re-sort that changes a section's
    // extent is an eased move, not a cut.
    const ref = targetView(target, { plan, sections, aspect: HASH_ASPECT })
    const r = (n) => Math.round(n * 100) / 100
    return { key: `${target}@${r(ref.tx)},${r(ref.tz)},${r(ref.halfW)}`, view }
  }
  return { key: 'room', view: viewFor(aspect) }
}
