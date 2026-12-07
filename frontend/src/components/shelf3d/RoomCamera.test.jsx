import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'

const { state, frame, media } = vi.hoisted(() => ({
  state: {},
  frame: { fn: null },
  media: { fine: true, reduced: false },
}))

vi.mock('@react-three/fiber', () => ({
  useThree: (select) => select(state),
  useFrame: (fn) => {
    frame.fn = fn
  },
}))
vi.mock('../../lib/useMediaQuery.js', () => ({
  useMediaQuery: () => media.fine,
}))
vi.mock('../../lib/usePrefersReducedMotion.js', () => ({
  usePrefersReducedMotion: () => media.reduced,
}))

import RoomCamera, { parallaxOn, viewFor, VIEWS } from './RoomCamera.jsx'
import { planBookcase } from './room/buildBookcase.js'
import { shelfBounds } from './room/stages.js'
import { PROP_VIEWS } from './room/targets.js'
import { createStage } from './useStage.js'

function setup() {
  const canvas = document.createElement('canvas')
  state.gl = { domElement: canvas }
  state.pointer = new THREE.Vector2(0.8, 0.5)
  state.size = { width: 1280, height: 800 }
  state.camera = new THREE.PerspectiveCamera()
  state.invalidate = vi.fn()
  return canvas
}
let delta = 10
const step = () =>
  frame.fn(
    {
      camera: state.camera,
      pointer: state.pointer,
      invalidate: state.invalidate,
    },
    delta,
  )

describe('parallaxOn', () => {
  it('needs a fine pointer and no reduced-motion setting', () => {
    expect(parallaxOn(true, false)).toBe(true)
    expect(parallaxOn(false, false)).toBe(false)
    expect(parallaxOn(true, true)).toBe(false)
  })
})

describe('viewFor', () => {
  it('picks the phone view for a portrait canvas', () => {
    expect(viewFor(0.46)).toBe(VIEWS.hero)
    expect(viewFor(1.6)).toBe(VIEWS.room)
  })
})

describe('RoomCamera', () => {
  it('moves the eye with the pointer on a fine pointer', () => {
    setup()
    media.fine = true
    media.reduced = false
    render(<RoomCamera />)
    step()
    const moved = state.camera.position.clone()
    state.pointer.set(0, 0)
    step()
    expect(moved.distanceTo(state.camera.position)).toBeGreaterThan(0.1)
  })

  it('does not move with a coarse pointer or under reduced motion', () => {
    for (const [fine, reduced] of [
      [false, false],
      [true, true],
    ]) {
      setup()
      media.fine = fine
      media.reduced = reduced
      render(<RoomCamera />)
      step()
      const a = state.camera.position.clone()
      state.pointer.set(-0.9, -0.9)
      step()
      expect(a.distanceTo(state.camera.position)).toBeLessThan(1e-6)
    }
  })

  it('survives a zero-height canvas', () => {
    setup()
    state.size = { width: 300, height: 0 }
    render(<RoomCamera />)
    step()
    expect(Number.isFinite(state.camera.fov)).toBe(true)
  })

  it('recentres on pointerleave and removes the listener on unmount', () => {
    const canvas = setup()
    media.fine = true
    media.reduced = false
    const remove = vi.spyOn(canvas, 'removeEventListener')
    const { unmount } = render(<RoomCamera />)
    canvas.dispatchEvent(new Event('pointerleave'))
    expect(state.pointer.x).toBe(0)
    unmount()
    expect(remove).toHaveBeenCalledWith('pointerleave', expect.any(Function))
  })
})

describe('RoomCamera on demand', () => {
  it('asks for another frame while easing and stops once settled', () => {
    setup()
    media.fine = true
    media.reduced = false
    render(<RoomCamera />)
    delta = 0.016
    state.pointer.set(0.8, 0.5)
    step()
    expect(state.invalidate).toHaveBeenCalled()
    state.invalidate.mockClear()
    // Ease long enough to settle on the goal.
    delta = 10
    step()
    state.invalidate.mockClear()
    step()
    expect(state.invalidate).not.toHaveBeenCalled()
  })

  it('draws again on a pointer move', () => {
    const canvas = setup()
    render(<RoomCamera />)
    canvas.dispatchEvent(new Event('pointermove'))
    expect(state.invalidate).toHaveBeenCalled()
  })
})

describe('RoomCamera zoom targets', () => {
  const look = () => {
    const forward = new THREE.Vector3()
    state.camera.getWorldDirection(forward)
    return forward
  }
  const items = Array.from({ length: 30 }, (_, i) => ({
    id: i,
    platform: 'Nintendo 64',
  }))

  function mount(reduced = false) {
    setup()
    media.fine = false
    media.reduced = reduced
    const stage = createStage()
    const plan = planBookcase(items)
    stage.setPlan(plan, shelfBounds(plan))
    stage.setInvalidate(state.invalidate)
    render(<RoomCamera stage={stage} />)
    return stage
  }

  it('opens on a target at once, with no move', () => {
    setup()
    media.fine = false
    const stage = createStage()
    stage.setTarget('n64')
    render(<RoomCamera stage={stage} />)
    delta = 0.016
    step()
    expect(state.camera.fov).toBeCloseTo(
      (2 * Math.atan(PROP_VIEWS.n64.halfW / 36 / 1.6) * 180) / Math.PI,
      3,
    )
    state.invalidate.mockClear()
    step()
    expect(state.invalidate).not.toHaveBeenCalled()
  })

  it('eases to a new target over 0.85 s, then settles', () => {
    const stage = mount()
    delta = 0.016
    step()
    const fov0 = state.camera.fov
    stage.setTarget('tv')
    state.invalidate.mockClear()
    step()
    // Underway: a frame is asked for, and the frame has not jumped to the goal.
    expect(state.invalidate).toHaveBeenCalled()
    const goalFov =
      (2 * Math.atan(PROP_VIEWS.tv.halfW / 36 / 1.6) * 180) / Math.PI
    expect(state.camera.fov).toBeLessThan(fov0)
    expect(state.camera.fov).toBeGreaterThan(goalFov)
    for (let i = 0; i < 60; i++) step()
    expect(state.camera.fov).toBeCloseTo(goalFov, 3)
    state.invalidate.mockClear()
    step()
    expect(state.invalidate).not.toHaveBeenCalled()
  })

  it('reports a move on stage.cameraRef, so a pick waits for it', () => {
    const stage = mount()
    delta = 0.016
    step()
    expect(stage.cameraRef.current.moving).toBe(false)
    stage.setTarget('tv')
    step()
    expect(stage.cameraRef.current.moving).toBe(true)
    for (let i = 0; i < 60; i++) step()
    expect(stage.cameraRef.current.moving).toBe(false)
  })

  it('reports a move to a new target as one a pick holds for, and the sheet widening as one it does not', () => {
    const stage = mount()
    delta = 0.016
    step()
    stage.setSheet(true)
    step()
    expect(stage.cameraRef.current.moving).toBe(true)
    expect(stage.cameraRef.current.toNew).toBe(false)
    for (let i = 0; i < 60; i++) step()
    stage.setTarget('tv')
    step()
    expect(stage.cameraRef.current.toNew).toBe(true)
    stage.setSheet(false)
    step()
    expect(stage.cameraRef.current.toNew).toBe(true)
    for (let i = 0; i < 80; i++) step()
    expect(stage.cameraRef.current.toNew).toBe(false)
  })

  it('never reports a move under reduced motion (the camera cuts)', () => {
    const stage = mount(true)
    delta = 0.016
    step()
    stage.setTarget('tv')
    step()
    expect(stage.cameraRef.current.moving).toBe(false)
    media.reduced = false
  })

  it('cuts to the target under reduced motion', () => {
    const stage = mount(true)
    delta = 0.016
    step()
    stage.setTarget('tv')
    step()
    expect(state.camera.fov).toBeCloseTo(
      (2 * Math.atan(PROP_VIEWS.tv.halfW / 36 / 1.6) * 180) / Math.PI,
      3,
    )
    media.reduced = false
  })

  it('starts a move whenever the goal changes, and goes back to the room', () => {
    const stage = mount()
    delta = 0.016
    step()
    stage.setTarget('board')
    step()
    for (let i = 0; i < 60; i++) step()
    const at = look().clone()
    stage.setTarget(null)
    step()
    expect(look().distanceTo(at)).toBeGreaterThan(0)
    for (let i = 0; i < 60; i++) step()
    expect(state.camera.fov).toBeCloseTo(
      (2 * Math.atan(VIEWS.room.halfW / 36 / 1.6) * 180) / Math.PI,
      3,
    )
  })

  it('ignores the target on a staged canvas', () => {
    const stage = mount()
    stage.setStaged(true)
    stage.setTarget('n64')
    delta = 0.016
    step()
    for (let i = 0; i < 5; i++) step()
    expect(state.camera.fov).toBeCloseTo(
      (2 * Math.atan(VIEWS.room.halfW / 36 / 1.6) * 180) / Math.PI,
      3,
    )
  })

  it('waits for the bookcase on a section target, then moves to it', () => {
    setup()
    media.fine = false
    const stage = createStage()
    stage.setTarget('platform-nintendo-64')
    render(<RoomCamera stage={stage} />)
    delta = 0.016
    step()
    const roomFov = state.camera.fov
    const plan = planBookcase(items)
    stage.setPlan(plan, shelfBounds(plan))
    for (let i = 0; i < 80; i++) step()
    expect(state.camera.fov).toBeLessThan(roomFov)
  })
})
