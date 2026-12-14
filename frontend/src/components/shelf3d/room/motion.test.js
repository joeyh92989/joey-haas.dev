import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { LAMP_LIGHT_ON, LAMP_OFF, THEMES, lampLevels } from './lighting.js'
import {
  MOTES,
  breathAt,
  createLightMotion,
  createMotes,
  tvFlickerAt,
  windowAt,
} from './motion.js'

describe('createMotes', () => {
  it('makes one points cloud of 150 finite positions, not pickable', () => {
    const motes = createMotes()
    const pos = motes.points.geometry.attributes.position
    expect(motes.points.isPoints).toBe(true)
    expect(pos.count).toBe(MOTES)
    expect([...pos.array].every(Number.isFinite)).toBe(true)
    const hits = []
    motes.points.raycast(new THREE.Raycaster(), hits)
    expect(hits).toEqual([])
    motes.dispose()
  })

  it('drifts with the clock, wraps under the ceiling, and is a pure function of t', () => {
    const motes = createMotes()
    const pos = motes.points.geometry.attributes.position
    const at0 = [...pos.array]
    motes.update(120)
    const later = [...pos.array]
    expect(later).not.toEqual(at0)
    for (let i = 0; i < MOTES; i++) {
      expect(later[i * 3 + 1]).toBeGreaterThanOrEqual(0.5)
      expect(later[i * 3 + 1]).toBeLessThanOrEqual(12)
    }
    motes.update(0)
    expect([...pos.array]).toEqual(at0)
  })

  it('frees its geometry and material', () => {
    const motes = createMotes()
    let freed = 0
    motes.points.geometry.addEventListener('dispose', () => freed++)
    motes.points.material.addEventListener('dispose', () => freed++)
    motes.dispose()
    expect(freed).toBe(2)
  })
})

describe('the light curves', () => {
  it('are exactly 1 at t = 0, so a still frame is the rig as built', () => {
    expect(breathAt(0)).toBe(1)
    expect(windowAt(0)).toBe(1)
    expect(tvFlickerAt(0)).toBe(1)
  })
  it('stay within a few percent: a breath, not a pulse', () => {
    for (let t = 0; t < 120; t += 0.37) {
      expect(Math.abs(breathAt(t) - 1)).toBeLessThanOrEqual(0.05)
      expect(Math.abs(windowAt(t) - 1)).toBeLessThanOrEqual(0.03)
      expect(Math.abs(tvFlickerAt(t) - 1)).toBeLessThanOrEqual(0.11)
    }
  })
})

describe('createLightMotion', () => {
  function rig() {
    const scene = new THREE.Scene()
    const lamp = new THREE.PointLight()
    lamp.name = 'lamp'
    const sun = new THREE.DirectionalLight()
    sun.name = 'sun'
    const tv = new THREE.PointLight()
    tv.name = 'tv'
    const shade = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial(),
    )
    shade.name = 'shade'
    scene.add(lamp, sun, tv, shade)
    return { scene, lamp, sun, tv, shade }
  }

  it('writes the theme intensities untouched at t = 0', () => {
    const { scene, lamp, sun, tv, shade } = rig()
    createLightMotion().apply(scene, THEMES.dark, 0)
    expect(lamp.intensity).toBe(THEMES.dark.lampI)
    expect(sun.intensity).toBe(THEMES.dark.sunI)
    expect(tv.intensity).toBe(THEMES.dark.tvI)
    expect(shade.material.emissiveIntensity).toBe(THEMES.dark.shade)
  })

  it('moves the lamp, the window and the TV with the clock', () => {
    const { scene, lamp, sun, tv } = rig()
    const motion = createLightMotion()
    motion.apply(scene, THEMES.dark, 3.1)
    expect(lamp.intensity).toBeCloseTo(THEMES.dark.lampI * breathAt(3.1))
    expect(sun.intensity).toBeCloseTo(THEMES.dark.sunI * windowAt(3.1))
    expect(tv.intensity).toBeCloseTo(THEMES.dark.tvI * tvFlickerAt(3.1))
  })

  it('dims the TV light as the show view pulls in', () => {
    const { scene, tv } = rig()
    createLightMotion().apply(scene, THEMES.dark, 0, 1)
    expect(tv.intensity).toBeCloseTo(THEMES.dark.tvI * 0.6)
  })

  it('finds the lights again after the rig is rebuilt, and tolerates their absence', () => {
    const { scene, lamp } = rig()
    const motion = createLightMotion()
    motion.apply(scene, THEMES.dark, 0)
    scene.remove(lamp)
    const fresh = new THREE.PointLight()
    fresh.name = 'lamp'
    scene.add(fresh)
    motion.apply(scene, THEMES.light, 0)
    expect(fresh.intensity).toBe(THEMES.light.lampI)
    expect(() =>
      createLightMotion().apply(new THREE.Scene(), THEMES.dark, 1),
    ).not.toThrow()
  })

  describe('the lamp switch', () => {
    function lampRig() {
      const r = rig()
      const bulb = new THREE.Mesh(
        new THREE.BufferGeometry(),
        new THREE.MeshBasicMaterial(),
      )
      bulb.name = 'bulb'
      r.scene.add(bulb)
      return { ...r, bulb }
    }

    it('writes the off levels at lamp 0 and the on levels at lamp 1, in both themes', () => {
      for (const key of ['dark', 'light']) {
        const theme = THEMES[key]
        const { scene, lamp, shade, bulb } = lampRig()
        const motion = createLightMotion()
        motion.apply(scene, theme, 0, 0, 0)
        const off = lampLevels(theme, false)
        expect(lamp.intensity).toBe(off.lampI)
        expect(shade.material.emissiveIntensity).toBe(off.shade)
        const offBulb = bulb.material.color.r
        motion.apply(scene, theme, 0, 0, 1)
        const on = lampLevels(theme, true)
        expect(lamp.intensity).toBe(on.lampI)
        expect(shade.material.emissiveIntensity).toBe(on.shade)
        expect(bulb.material.color.r).toBeGreaterThan(offBulb)
        expect(bulb.material.color.r).toBeCloseTo(Math.max(0.5, on.bulb))
      }
    })

    it('blends linearly between off and on, then breathes', () => {
      const { scene, lamp, shade } = lampRig()
      createLightMotion().apply(scene, THEMES.light, 3.1, 0, 0.5)
      const on = lampLevels(THEMES.light, true)
      expect(lamp.intensity).toBeCloseTo(on.lampI * 0.5 * breathAt(3.1))
      expect(shade.material.emissiveIntensity).toBeCloseTo(
        ((on.shade + LAMP_OFF.shade) / 2) * breathAt(3.1),
      )
    })

    it('keeps the theme default when lamp is not passed', () => {
      const dark = lampRig()
      createLightMotion().apply(dark.scene, THEMES.dark, 0)
      expect(dark.lamp.intensity).toBe(THEMES.dark.lampI)
      const light = lampRig()
      createLightMotion().apply(light.scene, THEMES.light, 0)
      expect(light.lamp.intensity).toBe(0)
      expect(light.shade.material.emissiveIntensity).toBe(THEMES.light.shade)
    })

    it('writes the PointLight, not the prop group named lamp, after the lighting group is re-added', () => {
      const { scene, lamp } = lampRig()
      const prop = new THREE.Group()
      prop.name = 'lamp'
      scene.add(prop)
      const motion = createLightMotion()
      motion.apply(scene, THEMES.dark, 0, 0, 1)
      scene.remove(lamp)
      const fresh = new THREE.PointLight()
      fresh.name = 'lamp'
      scene.add(fresh)
      motion.apply(scene, THEMES.dark, 0, 0, 1)
      expect(fresh.intensity).toBe(THEMES.dark.lampI)
      expect(prop.intensity).toBeUndefined()
    })

    it('drops a light whose whole group was removed (a theme flip)', () => {
      const { scene, lamp } = lampRig()
      const group = new THREE.Group()
      scene.remove(lamp)
      group.add(lamp)
      scene.add(group)
      const motion = createLightMotion()
      motion.apply(scene, THEMES.dark, 0, 0, 1)
      scene.remove(group)
      const fresh = new THREE.PointLight()
      fresh.name = 'lamp'
      scene.add(fresh)
      lamp.intensity = -1
      motion.apply(scene, THEMES.dark, 0, 0, 1)
      expect(fresh.intensity).toBe(THEMES.dark.lampI)
      expect(lamp.intensity).toBe(-1)
    })

    it('never touches visible', () => {
      const { scene, lamp, shade, bulb } = lampRig()
      createLightMotion().apply(scene, THEMES.dark, 1, 0, 0)
      for (const o of [lamp, shade, bulb]) expect(o.visible).toBe(true)
      expect(LAMP_LIGHT_ON).toEqual({ lampI: 30, shade: 0.85, bulb: 1.4 })
    })
  })
})
