import { useState } from 'react'
import { caseZ, clampPan, needsFollow } from './room/stages.js'

/**
 * The phone stage's controller, made once per canvas: which stage the camera
 * is on (`room` or `shelf`), where along the shelf it looks, and whether the
 * last finger on the canvas was a touch. The canvas pieces read the refs each
 * frame and never re-render; only `view` and `touch` (what the buttons and
 * the pick bar draw) are React state, returned beside the object.
 *
 * Refs the canvas fills in: `boundsRef` and `planRef` (`RoomCases`, once the
 * plan is built), `invalidateRef` (`RoomCamera`, to draw a frame for a change
 * made from outside the canvas), `stagedRef` (`RoomScene`: a coarse pointer or
 * a narrow stage, where the two stages apply; a mouse on a wide stage keeps the
 * one fixed view).
 *
 * @returns {{ stage: object, view: 'room'|'shelf', touch: boolean }}
 */
export function useStage() {
  const [view, setViewState] = useState('room')
  const [touch, setTouchState] = useState(false)
  const [stage] = useState(() => createStage(setViewState, setTouchState))
  return { stage, view, touch }
}

/** The controller object: stable for the canvas's life. Exported for tests. */
export function createStage(setViewState = () => {}, setTouchState = () => {}) {
  const stage = {
    viewRef: { current: 'room' },
    panRef: { current: 0 },
    boundsRef: { current: null },
    planRef: { current: null },
    stagedRef: { current: false },
    invalidateRef: { current: null },
    touchRef: { current: false },
    /** Whether the shelf view is on (a staged canvas on its shelf stage). */
    inShelf: () =>
      stage.stagedRef.current &&
      stage.viewRef.current === 'shelf' &&
      stage.boundsRef.current != null,
    /** Whether the two stages apply (a coarse pointer or a narrow stage). */
    setStaged(next) {
      stage.stagedRef.current = next
      stage.invalidateRef.current?.()
    },
    /** The bookcase's plan and bounds, or null when it is gone. */
    setPlan(plan, bounds) {
      stage.planRef.current = plan
      stage.boundsRef.current = bounds
      stage.invalidateRef.current?.()
    },
    /** The canvas's `invalidate`, or null when the canvas is gone. */
    setInvalidate(fn) {
      stage.invalidateRef.current = fn
    },
    setView(next) {
      if (stage.viewRef.current === next) return
      stage.viewRef.current = next
      setViewState(next)
      stage.invalidateRef.current?.()
    },
    setTouch(next) {
      if (stage.touchRef.current === next) return
      stage.touchRef.current = next
      setTouchState(next)
    },
    setPan(z) {
      stage.panRef.current = clampPan(stage.boundsRef.current, z)
      stage.invalidateRef.current?.()
    },
    /** Steps up to the shelf, looking at a case (or the left end). */
    browse(id) {
      const z = id == null ? null : caseZ(stage.planRef.current, id)
      stage.panRef.current = clampPan(
        stage.boundsRef.current,
        z ?? stage.boundsRef.current?.z0 ?? 0,
      )
      stage.setView('shelf')
      stage.invalidateRef.current?.()
    },
    /** In the shelf view, slides along to a case that is far from the middle. */
    follow(id) {
      if (!stage.inShelf()) return
      const z = caseZ(stage.planRef.current, id)
      if (z != null && needsFollow(stage.panRef.current, z)) stage.setPan(z)
    },
  }
  return stage
}
