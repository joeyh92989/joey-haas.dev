import { useState } from 'react'
import { bookcaseSections } from './room/sections.js'
import { caseZ, clampPan, needsFollow } from './room/stages.js'

/**
 * The phone stage's controller, made once per canvas: which stage the camera
 * is on (`room` or `shelf`), where along the shelf it looks, and whether the
 * last finger on the canvas was a touch. The canvas pieces read the refs each
 * frame and never re-render; only `view` and `touch` (what the buttons and
 * the pick bar draw) are React state, returned beside the object.
 *
 * Refs the canvas fills in: `boundsRef`, `planRef` and `sectionsRef` (`RoomCases`, once the
 * plan is built), `invalidateRef` (`RoomCamera`, to draw a frame for a change
 * made from outside the canvas), `stagedRef` (`RoomScene`: a coarse pointer or
 * a narrow stage, where the two stages apply; a mouse on a wide stage keeps the
 * one fixed view, or a zoom target: `targetRef`, set by `setTarget`).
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
    sectionsRef: { current: [] },
    targetRef: { current: null },
    stagedRef: { current: false },
    invalidateRef: { current: null },
    /** `RoomCamera` writes whether a camera move is under way (a pick waits for it). */
    cameraRef: { current: { moving: false } },
    touchRef: { current: false },
    /** The phone's bottom sheet is open: the camera widens (`sheetView`). */
    sheetRef: { current: false },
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
      stage.sectionsRef.current = plan ? bookcaseSections(plan) : []
      stage.boundsRef.current = bounds
      stage.invalidateRef.current?.()
    },
    /** The canvas's `invalidate`, or null when the canvas is gone. */
    setInvalidate(fn) {
      stage.invalidateRef.current = fn
    },
    /** `RoomCamera` reports each frame whether a move is under way. */
    setCameraMoving(moving) {
      stage.cameraRef.current.moving = moving
    },
    /**
     * The desktop zoom target's id (`room/targets.js`), or null for the whole
     * room. The page owns it (the URL's `at`); this hands it to the camera.
     * It does nothing on a staged canvas, where the phone's stages apply.
     */
    setTarget(next) {
      const id = next ?? null
      if (stage.targetRef.current === id) return
      stage.targetRef.current = id
      stage.invalidateRef.current?.()
    },
    /** The target the camera goes to: none while staged. */
    activeTarget: () =>
      stage.stagedRef.current ? null : stage.targetRef.current,
    setView(next) {
      if (stage.viewRef.current === next) return
      stage.viewRef.current = next
      setViewState(next)
      stage.invalidateRef.current?.()
    },
    setSheet(next) {
      if (stage.sheetRef.current === next) return
      stage.sheetRef.current = next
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
