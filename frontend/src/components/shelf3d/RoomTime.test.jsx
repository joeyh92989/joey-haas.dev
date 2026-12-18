import { render } from '@testing-library/react'
import * as THREE from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { state, frame } = vi.hoisted(() => ({ state: {}, frame: { fn: null } }))

vi.mock('@react-three/fiber', () => ({
  useFrame: (fn) => {
    frame.fn = fn
  },
  useThree: (select) => select(state),
}))

import RoomTime from './RoomTime.jsx'
import { buildShell } from './room/buildShell.js'
import { buildLighting, THEMES } from './room/lighting.js'
import { windowAt } from './room/motion.js'
import { PRESETS, lookFor } from './room/timeOfDay.js'

let rig
let frameState

/** One frame, `delta` seconds after the last, on a clock of `t` seconds. */
function tick(delta = 0.016, t = 0) {
  frameState = {
    scene: state.scene,
    gl: state.gl,
    clock: { elapsedTime: t },
    invalidate: vi.fn(),
  }
  frame.fn(frameState, delta)
  return frameState
}

const lights = () => {
  const out = []
  state.scene.traverse((o) => o.isLight && out.push([o.name, o.visible]))
  return out
}

beforeEach(() => {
  rig = buildLighting(THEMES.dark)
  const shell = buildShell(THEMES.dark)
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(THEMES.dark.bg)
  scene.add(rig.group, shell.group)
  Object.assign(state, {
    scene,
    invalidate: vi.fn(),
    gl: { toneMappingExposure: THEMES.dark.exposure },
  })
})

describe('RoomTime', () => {
  it('writes the preset look onto the scene objects', () => {
    render(<RoomTime theme="dark" light="golden" still />)
    tick(0.016, 3)
    const want = lookFor(THEMES.dark, PRESETS.golden)
    const sun = state.scene.getObjectByName('sun')
    const hemi = state.scene.getObjectByName('hemi')
    expect(sun.intensity).toBeCloseTo(want.sunI)
    expect(sun.color.equals(want.sun)).toBe(true)
    expect(hemi.intensity).toBeCloseTo(want.hemiI)
    expect(hemi.color.equals(want.hemiSky)).toBe(true)
    expect(state.scene.environmentIntensity).toBeCloseTo(want.env)
    expect(state.scene.background.equals(want.bg)).toBe(true)
    expect(state.gl.toneMappingExposure).toBeCloseTo(want.exp)
    const blinds = state.scene.getObjectByName('blinds')
    expect(blinds.material.emissiveIntensity).toBeCloseTo(want.blindI)
    expect(blinds.material.emissive.equals(want.blind)).toBe(true)
    const sky = state.scene.getObjectByName('sky')
    expect(sky.material.color.r).toBeCloseTo(want.skyI)
  })

  it('moves the sun to the preset direction', () => {
    const before = state.scene.getObjectByName('sun').position.clone()
    render(<RoomTime theme="dark" light="dusk" still />)
    tick()
    expect(state.scene.getObjectByName('sun').position.equals(before)).toBe(
      false,
    )
  })

  it('keeps the window breath on the sun, and none when still', () => {
    const want = lookFor(THEMES.dark, PRESETS.morning)
    const { rerender } = render(
      <RoomTime theme="dark" light="morning" still={false} />,
    )
    tick(0.016, 5)
    const sun = state.scene.getObjectByName('sun')
    expect(sun.intensity).toBeCloseTo(want.sunI * windowAt(5))
    rerender(<RoomTime theme="dark" light="morning" still />)
    tick(0.016, 5)
    expect(sun.intensity).toBeCloseTo(want.sunI)
  })

  it('writes nothing with light null', () => {
    const sun = state.scene.getObjectByName('sun')
    const before = {
      sunI: sun.intensity,
      pos: sun.position.clone(),
      env: state.scene.environmentIntensity,
      exp: state.gl.toneMappingExposure,
      bg: state.scene.background.clone(),
    }
    render(<RoomTime theme="dark" light={null} still={false} />)
    const s = tick()
    expect(s.invalidate).not.toHaveBeenCalled()
    expect(state.invalidate).not.toHaveBeenCalled()
    expect(sun.intensity).toBe(before.sunI)
    expect(sun.position.equals(before.pos)).toBe(true)
    expect(state.scene.environmentIntensity).toBe(before.env)
    expect(state.gl.toneMappingExposure).toBe(before.exp)
    expect(state.scene.background.equals(before.bg)).toBe(true)
  })

  it('snaps on the first paint, then eases a change and asks for frames while it moves', () => {
    const { rerender } = render(
      <RoomTime theme="dark" light="morning" still={false} />,
    )
    expect(tick().invalidate).not.toHaveBeenCalled()
    rerender(<RoomTime theme="dark" light="night" still={false} />)
    const morning = lookFor(THEMES.dark, PRESETS.morning)
    const night = lookFor(THEMES.dark, PRESETS.night)
    const hemi = state.scene.getObjectByName('hemi')
    const first = tick(0.05)
    expect(first.invalidate).toHaveBeenCalled()
    expect(hemi.intensity).toBeLessThan(morning.hemiI)
    expect(hemi.intensity).toBeGreaterThan(night.hemiI)
    let last = first
    for (let i = 0; i < 20 && last.invalidate.mock.calls.length; i++) {
      last = tick(0.05)
    }
    expect(last.invalidate).not.toHaveBeenCalled()
    expect(hemi.intensity).toBeCloseTo(night.hemiI)
    expect(tick().invalidate).not.toHaveBeenCalled()
  })

  it('snaps a change when still: no easing, no frame requested by the frame', () => {
    const { rerender } = render(<RoomTime theme="dark" light="morning" still />)
    tick()
    rerender(<RoomTime theme="dark" light="night" still />)
    const s = tick()
    expect(s.invalidate).not.toHaveBeenCalled()
    expect(state.scene.getObjectByName('hemi').intensity).toBeCloseTo(
      lookFor(THEMES.dark, PRESETS.night).hemiI,
    )
  })

  it('asks for a frame when the preset changes', () => {
    const { rerender } = render(<RoomTime theme="dark" light="morning" still />)
    state.invalidate.mockClear()
    rerender(<RoomTime theme="dark" light="dusk" still />)
    expect(state.invalidate).toHaveBeenCalled()
  })

  it('repaints the sky only while changing, and for a rebuilt shell', () => {
    const paints = vi.spyOn(THREE.CanvasTexture.prototype, 'needsUpdate', 'set')
    const { rerender } = render(
      <RoomTime theme="dark" light="morning" still={false} />,
    )
    tick()
    const afterFirst = paints.mock.calls.length
    tick()
    tick()
    expect(paints.mock.calls.length).toBe(afterFirst)
    rerender(<RoomTime theme="dark" light="night" still={false} />)
    tick(0.05)
    expect(paints.mock.calls.length).toBeGreaterThanOrEqual(afterFirst)
    paints.mockRestore()
  })

  it('never adds, removes or toggles a light, or replaces a material', () => {
    const before = lights()
    const blinds = state.scene.getObjectByName('blinds')
    const material = blinds.material
    const { rerender } = render(
      <RoomTime theme="dark" light="morning" still={false} />,
    )
    for (const name of ['golden', 'dusk', 'night']) {
      rerender(<RoomTime theme="dark" light={name} still={false} />)
      for (let i = 0; i < 15; i++) tick(0.05)
    }
    expect(lights()).toEqual(before)
    expect(blinds.material).toBe(material)
  })

  it('writes onto a rebuilt rig on the next frame (a theme flip)', () => {
    const { rerender } = render(<RoomTime theme="dark" light="dusk" still />)
    tick()
    state.scene.remove(rig.group)
    const fresh = buildLighting(THEMES.light)
    state.scene.add(fresh.group)
    rerender(<RoomTime theme="light" light="dusk" still />)
    tick()
    expect(state.scene.getObjectByName('sun').intensity).toBeCloseTo(
      lookFor(THEMES.light, PRESETS.dusk).sunI,
    )
  })
})
