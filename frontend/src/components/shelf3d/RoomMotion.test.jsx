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
import { buildProps } from './room/buildProps.js'
import { buildLighting, LAMP_OFF, THEMES } from './room/lighting.js'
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

  describe('the lamp switch', () => {
    // The lighting rig and the prop group: the prop group's own `lamp` group,
    // its shade and its bulb are what the fade has to write too.
    const rig = () => {
      const lighting = buildLighting(THEMES.dark)
      const props = buildProps(THEMES.dark)
      state.scene.add(lighting.group, props.group)
      const shade = state.scene.getObjectByName('shade')
      const bulb = state.scene.getObjectByName('bulb')
      return {
        lamp: state.scene.children
          .flatMap((c) => c.children)
          .find((o) => o.isLight && o.name === 'lamp'),
        shade,
        bulb,
        lighting: {
          dispose() {
            lighting.dispose()
            props.dispose()
          },
        },
      }
    }
    const tick = (delta) =>
      frame.fn(
        { clock: { elapsedTime: 0 }, invalidate: state.invalidate },
        delta,
      )
    const mount = (props) => (
      <RoomMotion theme="dark" focus={focus} {...props} />
    )

    it('starts at its goal: an off lamp is dark from the first frame, with no fade', () => {
      const { lighting, lamp } = rig()
      render(mount({ still: false, lampOn: false }))
      state.invalidate.mockClear()
      tick(0.016)
      expect(lamp.intensity).toBe(0)
      expect(state.invalidate).not.toHaveBeenCalled()
      lighting.dispose()
    })

    it('steps toward the goal in 0.05 s steps over 0.25 s, asking for a frame while it moves', () => {
      const { lighting, lamp, shade, bulb } = rig()
      const { rerender } = render(mount({ still: false, lampOn: true }))
      const bulbOn = bulb.material.color.r
      rerender(mount({ still: false, lampOn: false }))
      state.invalidate.mockClear()
      tick(0.05)
      const first = lamp.intensity
      expect(first).toBeGreaterThan(0)
      expect(first).toBeLessThan(THEMES.dark.lampI)
      // The shade and the bulb move with the light.
      expect(shade.material.emissiveIntensity).toBeLessThan(THEMES.dark.shade)
      expect(bulb.material.color.r).toBeLessThan(bulbOn)
      expect(state.invalidate).toHaveBeenCalledTimes(1)
      tick(0.05)
      expect(lamp.intensity).toBeLessThan(first)
      expect(state.invalidate).toHaveBeenCalledTimes(2)
      // Five steps of a fifth leave float dust: one more lands on the goal.
      for (let i = 0; i < 4; i++) tick(0.05)
      expect(lamp.intensity).toBe(0)
      expect(shade.material.emissiveIntensity).toBeCloseTo(
        LAMP_OFF.shade * 1,
        1,
      )
      state.invalidate.mockClear()
      tick(0.05)
      expect(state.invalidate).not.toHaveBeenCalled()
      lighting.dispose()
    })

    it('a long first frame does not skip the fade', () => {
      const { lighting, lamp } = rig()
      const { rerender } = render(mount({ still: false, lampOn: true }))
      rerender(mount({ still: false, lampOn: false }))
      state.invalidate.mockClear()
      tick(0.5)
      expect(lamp.intensity).toBeGreaterThan(0)
      expect(state.invalidate).toHaveBeenCalled()
      lighting.dispose()
    })

    it('fades back up when turned on again', () => {
      const { lighting, lamp } = rig()
      const { rerender } = render(mount({ still: false, lampOn: false }))
      rerender(mount({ still: false, lampOn: true }))
      tick(0.05)
      expect(lamp.intensity).toBeGreaterThan(0)
      expect(lamp.intensity).toBeLessThan(THEMES.dark.lampI)
      for (let i = 0; i < 5; i++) tick(0.05)
      expect(lamp.intensity).toBeCloseTo(THEMES.dark.lampI, 5)
      lighting.dispose()
    })

    it('a theme flip snaps the lamp: only a switch fades', () => {
      const { lighting, lamp } = rig()
      const { rerender } = render(mount({ still: false, lampOn: true }))
      rerender(
        <RoomMotion theme="light" focus={focus} still={false} lampOn={false} />,
      )
      state.invalidate.mockClear()
      tick(0.016)
      expect(lamp.intensity).toBe(0)
      expect(state.invalidate).not.toHaveBeenCalled()
      lighting.dispose()
    })

    it('snaps when still, with no stepping and no extra frame requests', () => {
      const { lighting, lamp } = rig()
      const { rerender } = render(mount({ still: true, lampOn: true }))
      rerender(mount({ still: true, lampOn: false }))
      state.invalidate.mockClear()
      tick(0.016)
      expect(lamp.intensity).toBe(0)
      expect(state.invalidate).not.toHaveBeenCalled()
      lighting.dispose()
    })

    it('asks for a frame when the switch changes', () => {
      const { rerender } = render(mount({ still: true, lampOn: true }))
      state.invalidate.mockClear()
      rerender(mount({ still: true, lampOn: false }))
      expect(state.invalidate).toHaveBeenCalled()
    })

    it('with no lampOn, follows the theme: on in dark', () => {
      const { lighting, lamp } = rig()
      render(mount({ still: true }))
      tick(0.016)
      expect(lamp.intensity).toBe(THEMES.dark.lampI)
      lighting.dispose()
    })
  })
})
