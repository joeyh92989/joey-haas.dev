import { useState } from 'react'
import { bookcaseSections } from './room/sections.js'
import { caseZ, clampPan, needsFollow, wantTapPlace } from './room/stages.js'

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
    cameraRef: { current: { moving: false, toNew: false } },
    /** The record sheet is a side panel (from `lg`), not a bottom sheet (`RoomScene`). */
    sidePanelRef: { current: false },
    touchRef: { current: false },
    /** The phone's bottom sheet is open: the camera widens (`sheetView`). */
    sheetRef: { current: false },
    /** The phone's Want list button: its element, and where it was last placed (`placeWantTap`). */
    wantTapRef: { current: { el: null, place: null } },
    /** Whether the shelf view is on (a staged canvas on its shelf stage). */
    inShelf: () =>
      stage.stagedRef.current &&
      stage.viewRef.current === 'shelf' &&
      stage.boundsRef.current != null,
    /** Whether the two stages apply (the rail is gone: a coarse pointer or under 1024 px). */
    setStaged(next) {
      stage.stagedRef.current = next
      // Widening to the rail ends the shelf view, so narrowing back starts in the room.
      if (!next && stage.viewRef.current !== 'room') stage.setView('room')
      stage.invalidateRef.current?.()
    },
    /**
     * The Want list button's element (or null when it is gone). It takes the
     * last place it was given at once, so a button that mounts after the last
     * frame is where the box is.
     */
    setWantTapEl(el) {
      const tap = stage.wantTapRef.current
      tap.el = el
      if (!el) return
      // The one centring: the button's bottom middle sits on the place.
      el.style.transform = 'translate(-50%, -100%)'
      if (tap.place) {
        el.style.left = `${tap.place.x}px`
        el.style.top = `${tap.place.y}px`
      }
    },
    /**
     * Puts the Want list button over the box. Written straight to the element
     * (no React render), from the frame that projected the box's top to the
     * stage's pixels.
     */
    placeWantTap(point, size) {
      const tap = stage.wantTapRef.current
      tap.place = wantTapPlace(point, size)
      stage.setWantTapEl(tap.el)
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
    setCameraMoving(moving, toNew = moving) {
      stage.cameraRef.current.moving = moving
      stage.cameraRef.current.toNew = moving && toNew
    },
    setSidePanel(next) {
      if (stage.sidePanelRef.current === next) return
      stage.sidePanelRef.current = next
      stage.invalidateRef.current?.()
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
