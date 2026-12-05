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
