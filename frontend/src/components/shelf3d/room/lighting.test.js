import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  KEY_INTENSITY,
  LAMP_LIGHT_ON,
  LAMP_OFF,
  THEMES,
  buildKeyLight,
  lampLevels,
} from './lighting.js'

describe('lampLevels', () => {
  it('is the theme own values when on, except light, which has tuned ones', () => {
    const { lampI, shade, bulb } = THEMES.dark
    expect(lampLevels(THEMES.dark, true)).toEqual({ lampI, shade, bulb })
    expect(lampLevels(THEMES.light, true)).toEqual(LAMP_LIGHT_ON)
    expect(LAMP_LIGHT_ON.lampI).toBeGreaterThan(0)
  })
  it('is dark, with a dim bulb, when off, in both themes', () => {
    for (const theme of [THEMES.dark, THEMES.light]) {
      expect(lampLevels(theme, false)).toEqual({
        lampI: 0,
        shade: 0.12,
        bulb: 0.1,
      })
      expect(LAMP_OFF).toEqual(lampLevels(theme, false))
    }
  })
})

describe('buildKeyLight', () => {
  it('is an unshadowed spot light that starts at zero intensity', () => {
    const key = buildKeyLight()
    expect(key.light.isSpotLight).toBe(true)
    expect(key.light.castShadow).toBe(false)
    expect(key.light.intensity).toBe(0)
    expect(key.group.children).toContain(key.light)
  })

  it('rises with the flight and aims at the case', () => {
    const key = buildKeyLight()
    const camera = new THREE.PerspectiveCamera(17, 16 / 9, 6, 140)
    camera.position.set(0, 0, 36)
    const at = new THREE.Vector3(1, 2, 3)
    key.set(0.5, at, camera, 'dark')
    expect(key.light.intensity).toBeCloseTo(KEY_INTENSITY.dark * 0.5)
    expect(key.light.target.position.toArray()).toEqual([1, 2, 3])
    key.set(1, at, camera, 'light')
    expect(key.light.intensity).toBeCloseTo(KEY_INTENSITY.light)
    key.set(0, at, camera, 'light')
    expect(key.light.intensity).toBe(0)
  })
})
