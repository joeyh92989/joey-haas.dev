import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildN64, paintCartLabel } from './buildN64.js'
import { STAND, buildProps, crtScreenPose } from './buildProps.js'
import { TV_STAND_AT } from './buildShell.js'
import { buildSwitchDock } from './buildSwitchDock.js'
import { THEMES, lampLevels } from './lighting.js'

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

function meshes(group) {
  const found = []
  group.traverse((o) => o.isMesh && found.push(o))
  return found
}

function triangles(group) {
  let total = 0
  for (const m of meshes(group)) {
    const g = m.geometry
    total += (g.index ? g.index.count : g.attributes.position.count) / 3
  }
  return total
}

const builders = {
  props: () => buildProps(THEMES.dark),
  n64: () => buildN64(),
  dock: () => buildSwitchDock(),
}

describe.each(Object.entries(builders))('%s', (_name, build) => {
  it('is never a pick target', () => {
    const { group } = build()
    const all = meshes(group)
    expect(all.length).toBeGreaterThan(0)
    const hits = []
    const ray = new THREE.Raycaster(
      new THREE.Vector3(0, 50, 0),
      new THREE.Vector3(0, -1, 0),
    )
    for (const m of all) {
      expect(m.raycast.length).toBe(0)
      m.raycast(ray, hits)
    }
    expect(hits).toEqual([])
  })

  it('has finite geometry', () => {
    const { group } = build()
    for (const r of resources(group)) {
      if (!r.isBufferGeometry) continue
      r.computeBoundingBox()
      for (const v of [r.boundingBox.min, r.boundingBox.max]) {
        expect(Number.isFinite(v.x + v.y + v.z)).toBe(true)
      }
    }
  })

  it('disposes every geometry, material and texture it made', () => {
    const { group, dispose } = build()
    const all = [...resources(group)]
    expect(all.length).toBeGreaterThan(2)
    const spies = all.map((r) => vi.spyOn(r, 'dispose'))
    dispose()
    spies.forEach((spy) => expect(spy).toHaveBeenCalled())
  })

  it('stays within a small draw-call and triangle budget', () => {
    const { group } = build()
    expect(meshes(group).length).toBeLessThanOrEqual(24)
    expect(triangles(group)).toBeLessThan(40000)
  })
})

describe('buildProps', () => {
  it('returns the named parts', () => {
    const { group } = buildProps(THEMES.dark)
    for (const name of [
      'tvStand',
      'looseCases',
      'crt',
      'sideTable',
      'lamp',
      'beanbag',
      'print',
      'printWide',
      'cables',
      'contactShadows',
    ]) {
      expect(names(group)).toContain(name)
    }
    expect(names(group.getObjectByName('lamp'))).toEqual(
      expect.arrayContaining(['shade', 'bulb']),
    )
  })

  it('puts the stand where the shell mounts it, with the CRT on top', () => {
    expect(STAND.x).toBe(TV_STAND_AT.x)
    expect(STAND.z0).toBe(TV_STAND_AT.z)
    const { group } = buildProps(THEMES.dark)
    expect(group.getObjectByName('tvStand').position.x).toBeCloseTo(2.9)
    expect(group.getObjectByName('crt').position.y).toBeCloseTo(4.5)
  })

  it('lights the lamp shade by theme without a rebuild', () => {
    const built = buildProps(THEMES.dark)
    const shade = built.group.getObjectByName('shade')
    expect(shade.material.emissiveIntensity).toBe(THEMES.dark.shade)
    built.setTheme(THEMES.light)
    expect(shade.material.emissiveIntensity).toBe(THEMES.light.shade)
    expect(shade.material.emissiveIntensity).toBeLessThan(THEMES.dark.shade)
  })

  it('sets the bulb from lampLevels, agreeing with motion', () => {
    const built = buildProps(THEMES.dark)
    const bulb = built.group.getObjectByName('bulb')
    expect(bulb.material.color.r).toBeCloseTo(
      Math.max(0.5, lampLevels(THEMES.dark, true).bulb),
    )
    built.setTheme(THEMES.light)
    expect(bulb.material.color.r).toBeCloseTo(
      Math.max(0.5, lampLevels(THEMES.light, false).bulb),
    )
  })

  it('has no screen mesh: that is CrtScreen, the only pick target', () => {
    const { group } = buildProps(THEMES.dark)
    expect(group.getObjectByName('crtScreen')).toBeUndefined()
    const pose = crtScreenPose()
    expect(pose.position.every(Number.isFinite)).toBe(true)
    expect(pose.width / pose.height).toBeCloseTo(4 / 3, 0)
  })
})

describe('buildN64', () => {
  it('returns the console, cartridge, controller and cable', () => {
    const { group } = buildN64()
    expect(names(group)).toEqual(
      expect.arrayContaining(['console', 'cartridge', 'controller', 'cable']),
    )
    expect(group.getObjectByName('label')).toBeTruthy()
  })

  it('makes the cartridge wide: about 11.6 cm across (1.16 units)', () => {
    const { group } = buildN64()
    const box = new THREE.Box3().setFromObject(
      group.getObjectByName('cartridge'),
    )
    // the rounded bevel adds a little either side
    expect(box.max.x - box.min.x).toBeGreaterThan(1.1)
    expect(box.max.x - box.min.x).toBeLessThan(1.5)
  })

  it('keeps the cartridge under 500 triangles, with its top an arc', () => {
    const { group } = buildN64()
    const cart = group.getObjectByName('cartridge')
    let tris = 0
    cart.traverse((o) => {
      if (!o.isMesh) return
      const g = o.geometry
      tris += (g.index ? g.index.count : g.attributes.position.count) / 3
    })
    expect(tris).toBeGreaterThan(100)
    expect(tris).toBeLessThan(500)
    // the crown stands above the shoulders: one arc, not a flat top
    const at = (x) => {
      let top = -Infinity
      const v = new THREE.Vector3()
      cart.traverse((o) => {
        if (!o.isMesh || o.name === 'label') return
        const pos = o.geometry.attributes.position
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i)
          if (Math.abs(v.x - x) < 0.01) top = Math.max(top, v.y)
        }
      })
      return top
    }
    expect(at(0)).toBeGreaterThan(0.7)
    expect(at(0.55)).toBeLessThan(0.69)
  })

  it('repaints the label from a cover, and clears it with null', () => {
    const ctx = {
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      strokeRect: vi.fn(),
    }
    paintCartLabel(ctx, { width: 100, height: 150 })
    expect(ctx.drawImage).toHaveBeenCalledTimes(1)
    ctx.drawImage.mockClear()
    paintCartLabel(ctx, null)
    expect(ctx.drawImage).not.toHaveBeenCalled()
    // jsdom: no context, so setLabel is a quiet no-op
    expect(() => buildN64().setLabel({ width: 1, height: 1 })).not.toThrow()
  })
})

describe('buildSwitchDock', () => {
  it('returns the dock, tablet and both Joy-Con', () => {
    const { group } = buildSwitchDock()
    expect(names(group)).toEqual([
      'dock',
      'tablet',
      'joyConLeft',
      'joyConRight',
    ])
  })

  it('colours the Joy-Con blue (left) and red (right), no logos', () => {
    const { group } = buildSwitchDock()
    const colour = (name) => {
      const mesh = group.getObjectByName(name).children[0]
      const c = new THREE.Color().fromBufferAttribute(
        mesh.geometry.attributes.color,
        0,
      )
      return c.getHex()
    }
    expect(colour('joyConLeft')).toBe(0x12b5e0)
    expect(colour('joyConRight')).toBe(0xff4634)
  })
})
