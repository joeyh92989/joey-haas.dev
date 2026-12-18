import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { THEMES } from './lighting.js'
import {
  BASE_YAW,
  MIX,
  PRESETS,
  PRESET_NAMES,
  lerpLook,
  lookFor,
  presetAt,
} from './timeOfDay.js'

describe('presetAt', () => {
  it.each([
    [0, 'night'],
    [5, 'night'],
    [5.99, 'night'],
    [6, 'morning'],
    [14, 'morning'],
    [14.99, 'morning'],
    [15, 'golden'],
    [17, 'golden'],
    [18, 'dusk'],
    [20, 'dusk'],
    [21, 'night'],
    [23, 'night'],
  ])('hour %s is %s', (hour, name) => {
    expect(presetAt(hour)).toBe(name)
  })

  it('only names presets that exist', () => {
    expect(PRESET_NAMES).toEqual(Object.keys(PRESETS))
    for (let h = 0; h < 24; h++) expect(PRESETS[presetAt(h)]).toBeTruthy()
  })
})

describe('lookFor', () => {
  const look = lookFor(THEMES.dark, PRESETS.golden)

  it('pulls the theme colours MIX of the way to the preset', () => {
    const expected = new THREE.Color(THEMES.dark.sun).lerp(
      new THREE.Color(PRESETS.golden.sun),
      MIX,
    )
    expect(look.sun.equals(expected)).toBe(true)
    expect(
      look.sky0.equals(
        new THREE.Color(THEMES.dark.sky[0]).lerp(
          new THREE.Color(PRESETS.golden.sky[0]),
          MIX,
        ),
      ),
    ).toBe(true)
  })

  it('multiplies the theme intensities by the preset factors', () => {
    expect(look.sunI).toBeCloseTo(THEMES.dark.sunI * PRESETS.golden.sunM)
    expect(look.hemiI).toBeCloseTo(THEMES.dark.hemi * PRESETS.golden.hemiM)
    expect(look.env).toBeCloseTo(THEMES.dark.env * PRESETS.golden.env)
    expect(look.exp).toBeCloseTo(THEMES.dark.exposure * PRESETS.golden.exp)
    expect(look.skyI).toBeCloseTo(THEMES.dark.skyI * PRESETS.golden.skyI)
    expect(look.blindI).toBeCloseTo(THEMES.dark.blindI * PRESETS.golden.blindI)
  })

  it('takes the sun angle from the preset, the yaw from the base heading', () => {
    expect(look.elev).toBe(PRESETS.golden.elev)
    expect(look.yaw).toBe(BASE_YAW + PRESETS.golden.yaw)
  })

  it('keeps the theme in the look (dark and light differ)', () => {
    const light = lookFor(THEMES.light, PRESETS.golden)
    expect(light.sunI).not.toBe(look.sunI)
    expect(light.bg.equals(look.bg)).toBe(false)
  })
})

describe('lerpLook', () => {
  const a = lookFor(THEMES.dark, PRESETS.morning)
  const b = lookFor(THEMES.dark, PRESETS.night)

  it('is a at 0 and b at 1', () => {
    expect(lerpLook(a, b, 0)).toEqual(a)
    expect(lerpLook(a, b, 1)).toEqual(b)
  })

  it('blends numbers and colours halfway', () => {
    const mid = lerpLook(a, b, 0.5)
    expect(mid.sunI).toBeCloseTo((a.sunI + b.sunI) / 2)
    expect(mid.bg.r).toBeCloseTo((a.bg.r + b.bg.r) / 2)
  })

  it('writes into the output look and returns it, leaving the inputs alone', () => {
    const out = lerpLook(a, a, 0)
    const before = a.sun.clone()
    expect(lerpLook(a, b, 1, out)).toBe(out)
    expect(out.sun.equals(b.sun)).toBe(true)
    expect(a.sun.equals(before)).toBe(true)
  })
})
