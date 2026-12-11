import { DEPTH, SHELF_X } from './buildBookcase.js'
import { shelfBounds, shelfView, sheetView } from './stages.js'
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
 * The tally board (#759) and the want box (T6) are the last props.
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

/**
 * Where the want box stands (room units, 1 = 10 cm) and its turn about y, in
 * radians: on the floor at the rug's near right corner, a place the whole-room
 * view and the phone's portrait view both hold, clear of the bookcase's
 * bottom shelf, the console and the beanbag.
 */
export const WANT_AT = { x: 5.2, z: 10.4, yaw: 0.54 }

/**
 * World x of the bookcase's front, the plane every section view looks at
 * (`sectionTarget`'s `tx`).
 */
export const BOOKCASE_FRONT_X = SHELF_X - DEPTH

/**
 * Whether the want box is hidden while the camera looks at `lookX` (the
 * look-at point's x). The box stands on the floor in front of the bookcase's
 * right end, and in every section's frame, and in the whole-bookcase one, its
 * projection covers part of the bottom shelf's cases (#780: at 1440 by 900 the
 * Nintendo Switch 2 spines). A scan of floor spots found none that is clear of
 * every section frame and still inside the room view at the phone's portrait
 * and the ultrawide aspects (the room view is where it is meant to be seen),
 * so it steps aside instead: a section view looks at the bookcase's front
 * plane, and the room, the phone's hero and every prop view do not.
 *
 * @param {number} lookX
 */
export function wantBoxHidden(lookX) {
  return Math.abs(lookX - BOOKCASE_FRONT_X) < 0.75
}

/** The props the camera can go to, in the rail's order. */
export const PROP_IDS = ['tv', 'n64', 'board', 'want']

/** Views of the props that do not depend on the bookcase. */
export const PROP_VIEWS = {
  tv: { tx: 3.7, ty: 6.7, tz: 2.6, a: 34, pitch: 9, halfW: 4.6 },
  n64: { tx: 4.5, ty: 0.62, tz: 5.95, a: 46, pitch: 17, halfW: 2.5 },
  // The tally board on the right wall (`room/buildTallyBoard.js`, #759).
  board: { tx: 10.97, ty: 3.4, tz: 12.5, a: 14, pitch: 4, halfW: 2.6 },
  // The want box on the floor at the rug's near right corner
  // (`room/buildWantBox.js`, T6): the mockup's framing, a little above it.
  want: {
    tx: WANT_AT.x + 0.46,
    ty: 1.25,
    tz: WANT_AT.z + 0.77,
    a: 31,
    pitch: 24,
    halfW: 3.3,
  },
}

/**
 * The section view squares up to the bookcase's front at this yaw (degrees off
 * straight) and tilt, the mockup's A frame. At 6 degrees the TV stand and the
 * side table block the bookcase's left end. The phone's shelf view
 * (`stages.js`) is its own, closer view and does not use these.
 */
export const SECTION_VIEW = { a: 13, pitch: 5 }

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
  const { a, pitch } = SECTION_VIEW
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
 * bookcase), each section, and the props.
 *
 * @param {Array<{ id: string }>} sections
 * @returns {string[]}
 */
export function targetIds(sections = []) {
  return ['all', ...sections.map((s) => s.id), ...PROP_IDS]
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
 * @param {boolean} [input.sheet] The phone's bottom sheet is open.
 * @returns {{ key: string, view: object }}
 */
function baseGoal({ inShelf, target, bounds, panZ, plan, sections, aspect }) {
  if (inShelf) return { key: 'shelf', view: shelfView(bounds, panZ) }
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

/**
 * The goal, widened (`sheetView`) while the phone's bottom sheet is open so the
 * case rests above it; the key changes with it, so the widening is an eased
 * move (a cut under reduced motion).
 *
 * @param {Parameters<typeof baseGoal>[0] & { sheet?: boolean }} input
 *   `sheet`: the phone's bottom sheet is open (`stage.sheetRef`).
 */
export function cameraGoal({ sheet = false, ...input }) {
  const goal = baseGoal(input)
  // `base` is the goal's name without the sheet: a move to a different `base`
  // is a move to a new target or section, a change of `+sheet` alone is not.
  return sheet
    ? { key: `${goal.key}+sheet`, view: sheetView(goal.view), base: goal.key }
    : { ...goal, base: goal.key }
}
