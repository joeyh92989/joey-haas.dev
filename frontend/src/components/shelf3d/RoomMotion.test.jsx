import { StrictMode } from 'react'
import { render } from '@testing-library/react'
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { state, frame } = vi.hoisted(() => ({ state: {}, frame: { fn: null } }))

vi.mock('@react-three/fiber', () => ({
  useFrame: (fn) => {
    frame.fn = fn
  },
  useThree: (select) => select(state),
}))

import RoomMotion from './RoomMotion.jsx'
import { buildLighting, THEMES } from './room/lighting.js'
import { TICK_HZ } from './useRoomTicker.js'

const focus = { current: { amount: 0, dist: 36 } }

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(state, {
    scene: new THREE.Scene(),
    invalidate: vi.fn(),
    gl: { domElement: document.createElement('canvas') },
  })
})
afterEach(() => vi.useRealTimers())

describe('RoomMotion', () => {
  it('adds the dust to the scene and removes it on unmount', () => {
    const { unmount } = render(
      <RoomMotion theme="dark" still={false} focus={focus} />,
    )
    expect(state.scene.getObjectByName('motes')).toBeTruthy()
    unmount()
    expect(state.scene.getObjectByName('motes')).toBeUndefined()
  })

  it('under StrictMode, the dust on stage is never a disposed one', () => {
    const spy = vi.spyOn(THREE.PointsMaterial.prototype, 'dispose')
    render(
      <StrictMode>
        <RoomMotion theme="dark" still={false} focus={focus} />
      </StrictMode>,
    )
    const points = state.scene.getObjectByName('motes')
    expect(points).toBeTruthy()
    expect(spy.mock.contexts).not.toContain(points.material)
    spy.mockRestore()
  })

  it('runs one ticker at about 12 Hz for the dust, the breath and the flicker', () => {
    render(<RoomMotion theme="dark" still={false} focus={focus} />)
    expect(vi.getTimerCount()).toBe(1)
    state.invalidate.mockClear()
    vi.advanceTimersByTime(1000)
    expect(state.invalidate.mock.calls.length).toBeGreaterThanOrEqual(
      TICK_HZ - 1,
    )
    expect(state.invalidate.mock.calls.length).toBeLessThanOrEqual(TICK_HZ)
  })

  it('runs nothing under reduced motion or on a software renderer: a still frame', () => {
    render(<RoomMotion theme="dark" still focus={focus} />)
    expect(vi.getTimerCount()).toBe(0)
    state.invalidate.mockClear()
    vi.advanceTimersByTime(3000)
    expect(state.invalidate).not.toHaveBeenCalled()
  })

  it('reads the clock as 0 when still, and the real clock otherwise', () => {
    const rig = buildLighting(THEMES.dark)
    state.scene.add(rig.group)
    const { rerender } = render(<RoomMotion theme="dark" still focus={focus} />)
    frame.fn({ clock: { elapsedTime: 5 } })
    const lamp = state.scene.getObjectByName('lamp')
    expect(lamp.intensity).toBe(THEMES.dark.lampI)
    rerender(<RoomMotion theme="dark" still={false} focus={focus} />)
    frame.fn({ clock: { elapsedTime: 5 } })
    expect(lamp.intensity).not.toBe(THEMES.dark.lampI)
    rig.dispose()
  })

  it('asks for one frame when it settles to a still room', () => {
    const { rerender } = render(
      <RoomMotion theme="dark" still={false} focus={focus} />,
    )
    state.invalidate.mockClear()
    rerender(<RoomMotion theme="dark" still focus={focus} />)
    expect(state.invalidate).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})
