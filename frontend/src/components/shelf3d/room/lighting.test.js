import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { KEY_INTENSITY, buildKeyLight } from './lighting.js'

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
