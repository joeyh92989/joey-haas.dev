import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
} from 'react'
import {
  INITIAL_SELECTION,
  escapeStep,
  selectionReducer,
} from '../../lib/shelf3dSelection.js'

// Two contexts: the state changes on every hover, the actions never do, so a
// component that only acts (a case's pointer handlers) is not re-rendered by
// the state.
const StateContext = createContext(null)
const ActionsContext = createContext(null)

function inTextField(target) {
  if (!target || !target.tagName) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag !== 'INPUT') return false
  const type = (target.getAttribute('type') || 'text').toLowerCase()
  return !['button', 'checkbox', 'radio', 'submit', 'reset', 'range'].includes(
    type,
  )
}

/**
 * Holds the 3D shelf's hover and selection so the scene, the drawer and list
 * (#716) and search (#718) read and set the same state. Escape on the window
 * steps back, unless the key was already handled (`defaultPrevented`, e.g. by a
 * dialog) or focus is in a text field: first a shown case (and its drawer),
 * then, when `zoomed`, the zoom (`onZoomOut`), then a pulled case.
 *
 * @param {object} props
 * @param {import('react').ReactNode} props.children
 * @param {boolean} [props.zoomed] The camera is on a zoom target (#757).
 * @param {() => void} [props.onZoomOut] Leaves the zoom target.
 * @param {(id: *) => void} [props.onSelect] Called in the same event as every
 *   `select(id)`, so the page's own state (the camera's target) changes in
 *   the same React batch as the selection, never a frame after it.
 */
export function SelectionProvider({
  children,
  zoomed = false,
  onZoomOut = undefined,
  onSelect = undefined,
}) {
  const [state, dispatch] = useReducer(selectionReducer, INITIAL_SELECTION)
  // Read when the key is pressed, so the listener is added once.
  const latest = useRef({ state, zoomed, onZoomOut, onSelect })
  useEffect(() => {
    latest.current = { state, zoomed, onZoomOut, onSelect }
  })

  const hover = useCallback((id) => dispatch({ type: 'hover', id }), [])
  const unhover = useCallback((id) => dispatch({ type: 'unhover', id }), [])
  const select = useCallback((id) => {
    dispatch({ type: 'select', id })
    latest.current.onSelect?.(id)
  }, [])
  const deselect = useCallback(() => dispatch({ type: 'deselect' }), [])
  const actions = useMemo(
    () => ({ hover, unhover, select, deselect }),
    [hover, unhover, select, deselect],
  )

  useEffect(() => {
    function onKeyDown(event) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (inTextField(event.target)) return
      const { state: now, zoomed: zoom, onZoomOut: out } = latest.current
      const step = escapeStep(now, zoom && typeof out === 'function')
      if (step === 'zoom') out()
      else if (step === 'selection') dispatch({ type: 'escape' })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <ActionsContext.Provider value={actions}>
      <StateContext.Provider value={state}>{children}</StateContext.Provider>
    </ActionsContext.Provider>
  )
}

/**
 * The selection state only: `{ hoveredId, selectedId }`. Re-renders on every
 * hover change; prefer `useShelfSelectionActions` where only acting is needed.
 *
 * @returns {{hoveredId: *, selectedId: *}}
 * @throws {Error} Outside a `SelectionProvider`.
 */
export function useShelfSelectionState() {
  const value = useContext(StateContext)
  if (!value) {
    throw new Error('useShelfSelection must be used inside a SelectionProvider')
  }
  return value
}

/**
 * The selection actions only. The object is stable for the provider's life.
 *
 * @returns {{hover: (id: *) => void, unhover: (id: *) => void,
 *   select: (id: *) => void, deselect: () => void}}
 * @throws {Error} Outside a `SelectionProvider`.
 */
export function useShelfSelectionActions() {
  const value = useContext(ActionsContext)
  if (!value) {
    throw new Error('useShelfSelection must be used inside a SelectionProvider')
  }
  return value
}

/**
 * The shared 3D shelf selection: state and actions together.
 *
 * @returns {{hoveredId: *, selectedId: *, hover: (id: *) => void,
 *   unhover: (id: *) => void, select: (id: *) => void, deselect: () => void}}
 * @throws {Error} Outside a `SelectionProvider`.
 */
export function useShelfSelection() {
  return { ...useShelfSelectionState(), ...useShelfSelectionActions() }
}
