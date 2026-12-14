// @ts-check
/**
 * Selection state for the 3D shelf: which case the pointer is over and which
 * is selected. Pure, so the scene (#715), the drawer and list (#716) and
 * search (#718) can share one reducer through `SelectionContext`.
 *
 * States: idle, hovered, selected. Touch has no hover, so idle goes straight
 * to selected on a tap.
 */

/** Nothing hovered, nothing selected. */
export const INITIAL_SELECTION = { hoveredId: null, selectedId: null }

/**
 * Pull-out distances (scene units) and the selected case's turn (radians).
 * `SELECT_Z` is the pull at which the turned case's back corner clears the
 * deepest resting front (plus two outline hulls) for every shape in
 * `SHAPES`; see the test. While a case is selected, hovering another does
 * not pull it, since a 0.35 pull would cut through the selected one.
 */
export const HOVER_Z = 0.35
export const SELECT_Z = 1.85
export const SELECT_ROT_Y = 0.61

/**
 * Apply one selection action.
 *
 * Actions: `{ type: 'hover', id }`, `{ type: 'unhover', id }` (only clears
 * when `id` is the hovered case, so a late out-event cannot clear a newer
 * hover), `{ type: 'select', id }`, `{ type: 'deselect' }` (empty space) and
 * `{ type: 'escape' }` (clears both). Returns the same object when nothing changes.
 *
 * @param {{hoveredId: *, selectedId: *}} state
 * @param {{type: string, id?: *}} action
 * @returns {{hoveredId: *, selectedId: *}}
 */
export function selectionReducer(state, action) {
  switch (action.type) {
    case 'hover':
      return state.hoveredId === action.id
        ? state
        : { ...state, hoveredId: action.id }
    case 'unhover':
      return state.hoveredId === action.id
        ? { ...state, hoveredId: null }
        : state
    case 'select':
      return state.selectedId === action.id
        ? state
        : { ...state, selectedId: action.id }
    case 'deselect':
      return state.selectedId === null ? state : { ...state, selectedId: null }
    case 'escape':
      // Also puts back a pulled case: on a phone a tap pulls it, and there is
      // no pointer leaving to let it go.
      return state.selectedId === null && state.hoveredId === null
        ? state
        : { ...state, selectedId: null, hoveredId: null }
    default:
      return state
  }
}

/**
 * Where a case should sit: selected wins over hovered, which wins over rest.
 * With a selection elsewhere, hover pulls nothing.
 *
 * @param {{hoveredId: *, selectedId: *}} state
 * @param {*} id The case's item id.
 * @returns {{z: number, rotY: number, outline: 'ink'|'accent'|'highlight'}}
 */
export function caseTarget(state, id) {
  if (id != null && state.selectedId === id) {
    return { z: SELECT_Z, rotY: SELECT_ROT_Y, outline: 'highlight' }
  }
  if (state.selectedId == null && id != null && state.hoveredId === id) {
    return { z: HOVER_Z, rotY: 0, outline: 'accent' }
  }
  return { z: 0, rotY: 0, outline: 'ink' }
}

/**
 * What Escape undoes, in order: a shown case (and its drawer), then the zoom,
 * then a pulled case. The zoom comes before a mere hover, so with the pointer
 * resting on a case Escape still zooms out in one press.
 *
 * @param {{hoveredId: *, selectedId: *}} state
 * @param {boolean} zoomed Whether the camera is on a zoom target.
 * @returns {'selection'|'zoom'|'none'}
 */
export function escapeStep(state, zoomed) {
  if (state.selectedId != null) return 'selection'
  if (zoomed) return 'zoom'
  return state.hoveredId != null ? 'selection' : 'none'
}
