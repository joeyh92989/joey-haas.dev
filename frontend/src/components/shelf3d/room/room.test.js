import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RX, buildShell } from './buildShell.js'
import { THEMES, buildLighting, themeFor } from './lighting.js'

// jsdom has no 2D context; the builders skip painting and still build.
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})
afterEach(() => vi.restoreAllMocks())

const names = (group) => group.children.map((c) => c.name)

/** Every geometry, material and texture reachable from a group. */
function resources(group) {
  const found = new Set()
  group.traverse((o) => {
    if (o.geometry) found.add(o.geometry)
    for (const m of [o.material].flat()) {
      if (!m) continue
      found.add(m)
      for (const v of Object.values(m)) if (v?.isTexture) found.add(v)
    }
  })
  return found
}

describe('buildShell', () => {
  it('returns the named parts of the room', () => {
    const { group } = buildShell(THEMES.dark)
    expect(group.name).toBe('shell')
    for (const name of [
      'floor',
      'walls',
      'skirting',
      'outlet',
      'rug',
      'window',
      'bookcase',
      'tvStand',
    ])
      expect(names(group)).toContain(name)
  })

  it('has a window with blinds and shadow-casting stripe bars', () => {
    const { group } = buildShell(THEMES.dark)
    const win = group.getObjectByName('window')
    const blinds = win.getObjectByName('blinds')
    const bars = win.getObjectByName('stripeBars')
    expect(blinds.count).toBeGreaterThan(10)
    expect(bars.count).toBe(blinds.count)
    expect(bars.castShadow).toBe(true)
    expect(bars.material.colorWrite).toBe(false)
  })

  it('leaves the bookcase and TV stand mounts empty, at the mockup positions', () => {
    const { group } = buildShell(THEMES.dark)
    const bookcase = group.getObjectByName('bookcase')
    const stand = group.getObjectByName('tvStand')
    expect(bookcase.children).toHaveLength(0)
    expect(stand.children).toHaveLength(0)
    expect(bookcase.position.x).toBeCloseTo(RX - 0.16)
    expect(stand.position.x).toBeCloseTo(2.9)
  })

  it('has finite geometry', () => {
    const { group } = buildShell(THEMES.light)
    for (const r of resources(group)) {
      if (!r.isBufferGeometry) continue
      r.computeBoundingBox()
      expect(Number.isFinite(r.boundingBox.min.x)).toBe(true)
    }
  })

  it('colours the window by theme', () => {
    const dark = buildShell(THEMES.dark).group.getObjectByName('blinds')
    const light = buildShell(THEMES.light).group.getObjectByName('blinds')
    expect(dark.material.emissive.getHex()).toBe(THEMES.dark.blind)
    expect(light.material.emissive.getHex()).toBe(THEMES.light.blind)
  })

  it('disposes every geometry, material and texture it made', () => {
    const { group, dispose } = buildShell(THEMES.dark)
    const all = [...resources(group)]
    expect(all.length).toBeGreaterThan(10)
    const instanced = []
    group.traverse((o) => o.isInstancedMesh && instanced.push(o))
    expect(instanced.length).toBeGreaterThanOrEqual(2)
    const spies = [...all, ...instanced].map((r) => vi.spyOn(r, 'dispose'))
    dispose()
    spies.forEach((spy) => expect(spy).toHaveBeenCalled())
  })
})

describe('buildLighting', () => {
  it('returns the dusk rig for dark and the afternoon rig for light', () => {
    const dark = buildLighting(THEMES.dark).group
    const light = buildLighting(THEMES.light).group
    const get = (g, n) => g.getObjectByName(n)
    expect(get(dark, 'sun').color.getHex()).toBe(THEMES.dark.sun)
    expect(get(light, 'sun').color.getHex()).toBe(THEMES.light.sun)
    expect(get(dark, 'sun').intensity).not.toBe(get(light, 'sun').intensity)
    expect(get(dark, 'lamp').intensity).toBeGreaterThan(0)
    expect(get(light, 'lamp').intensity).toBe(0)
    expect(get(dark, 'hemi').color.getHex()).not.toBe(
      get(light, 'hemi').color.getHex(),
    )
  })

  it('makes the sun the shadow caster', () => {
    const { group } = buildLighting(THEMES.dark)
    const sun = group.getObjectByName('sun')
    expect(sun.castShadow).toBe(true)
    expect(sun.shadow.mapSize.x).toBe(2048)
    const lights = []
    group.traverse((o) => o.isLight && lights.push(o))
    expect(lights.filter((l) => l.castShadow)).toEqual([sun])
  })

  it('disposes the shadow map', () => {
    const { group, dispose } = buildLighting(THEMES.dark)
    const spy = vi.spyOn(group.getObjectByName('sun').shadow, 'dispose')
    dispose()
    expect(spy).toHaveBeenCalled()
  })

  it('picks a theme by site theme name', () => {
    expect(themeFor('light')).toBe(THEMES.light)
    expect(themeFor('dark')).toBe(THEMES.dark)
    expect(themeFor(undefined)).toBe(THEMES.dark)
    expect(new THREE.Color(THEMES.dark.bg).getHex()).toBe(THEMES.dark.bg)
  })
})
