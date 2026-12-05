import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BASE,
  BOOKCASE,
  MOCKUP_STUD,
  SCALE,
  STUD,
  SNOW,
  buildHoth,
  walker,
} from './buildHoth.js'
import { RUG_Y, buildRugBuild } from './buildRugBuild.js'
import { RX } from './buildShell.js'
import { createKit, place } from './bricks.js'

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})
afterEach(() => vi.restoreAllMocks())

/** Counts the `dispose` events on every geometry, material and texture under a group. */
function watchDisposals(group) {
  const seen = new Set()
  group.traverse((o) => {
    if (o.geometry) seen.add(o.geometry)
    for (const m of [o.material].flat()) {
      if (!m) continue
      seen.add(m)
      for (const v of Object.values(m)) if (v?.isTexture) seen.add(v)
    }
  })
  const state = { total: seen.size, freed: 0 }
  for (const r of seen) r.addEventListener('dispose', () => state.freed++)
  return state
}

function worldBox(group) {
  group.updateMatrixWorld(true)
  return new THREE.Box3().setFromObject(group)
}

function raycastHits(group) {
  const hits = []
  const ray = new THREE.Raycaster()
  ray.camera = new THREE.PerspectiveCamera()
  const box = worldBox(group)
  const centre = box.getCenter(new THREE.Vector3())
  ray.set(
    centre.clone().add(new THREE.Vector3(0, 20, 0)),
    new THREE.Vector3(0, -1, 0),
  )
  ray.intersectObject(group, true, hits)
  return hits
}

describe('buildHoth', () => {
  it('is one merged, vertex-coloured mesh with no NaN', () => {
    const { group, stats } = buildHoth()
    expect(group.name).toBe('hoth')
    const meshes = []
    group.traverse((o) => o.isMesh && meshes.push(o))
    expect(meshes).toHaveLength(1)
    const mesh = group.getObjectByName('bricks')
    expect(mesh.material.vertexColors).toBe(true)
    const pos = mesh.geometry.attributes.position.array
    expect(pos.some(Number.isNaN)).toBe(false)
    expect(pos.length / 9).toBe(stats.triangles)
    expect(stats.studs).toBeGreaterThan(300)
  })

  it('keeps within the triangle budget (the mockup added about 35k)', () => {
    const { stats } = buildHoth()
    const rug = buildRugBuild().stats
    expect(stats.triangles + rug.triangles).toBeLessThan(40000)
  })

  it('makes the AT-AT about 1.5x the mockup size', () => {
    const kit = createKit()
    walker(kit, new THREE.Matrix4())
    const box = kit.geometry().boundingBox
    const heightStuds = box.max.y - box.min.y
    expect(SCALE).toBe(1.5)
    expect((heightStuds * STUD) / (heightStuds * MOCKUP_STUD)).toBeCloseTo(1.5)
    // 1.5 x the mockup's walker, which stood about 1.8 units (18 cm) tall
    expect(heightStuds * STUD).toBeGreaterThan(2.6)
    expect(heightStuds * STUD).toBeLessThan(2.9)
  })

  it('sits on the bookcase top, inside its width and clear of the easel', () => {
    const box = worldBox(buildHoth().group)
    const { z, topY, width } = BOOKCASE
    expect(box.min.y).toBeGreaterThanOrEqual(topY - 1e-6)
    // along the wall: inside the bookcase's left end, and short of the easel
    const left = z - (width + 0.48) / 2
    const easelLeft = z + width / 2 - 1.3 - 1.25 / 2
    expect(box.min.z).toBeGreaterThanOrEqual(left)
    expect(box.max.z).toBeLessThanOrEqual(easelLeft + 1e-6)
    // toward the room: back against the wall side, at most slightly past the top's front
    expect(box.max.x).toBeLessThanOrEqual(RX - 0.16)
    expect(RX - 0.16 - box.min.x).toBeLessThan(2.5)
    // below the framed print on the wall: the scene stays under 11.5
    expect(box.max.y).toBeLessThan(11.5)
    expect(BASE.w * STUD).toBeLessThan(5.4)
  })

  it('follows the bookcase it is given', () => {
    const a = worldBox(buildHoth().group)
    const b = worldBox(
      buildHoth({ bookcase: { z: 7.0, topY: 8, width: 7.3, easelX: 2.35 } })
        .group,
    )
    expect(b.min.z - a.min.z).toBeCloseTo(0.41)
    expect(b.min.y - a.min.y).toBeCloseTo(0.704)
  })

  it('moves left rather than touch an easel that sits further left', () => {
    const near = worldBox(
      buildHoth({ bookcase: { ...BOOKCASE, easelX: 0.5 } }).group,
    )
    const far = worldBox(buildHoth().group)
    expect(near.max.z).toBeLessThanOrEqual(BOOKCASE.z + 0.5 - 0.625 + 1e-6)
    expect(near.min.z).toBeLessThan(far.min.z)
  })

  it('has whiter snow in the dark theme than the light theme', () => {
    const lum = (hex) => {
      const c = new THREE.Color(hex)
      return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b
    }
    expect(lum(SNOW.dark.top)).toBeGreaterThan(0.9)
    expect(lum(SNOW.light.top)).toBeLessThan(lum(SNOW.dark.top))
    expect(lum(SNOW.light.top)).toBeLessThan(0.85)
    expect(
      buildHoth({ theme: 'light' }).group.getObjectByName('bricks').material
        .emissiveIntensity,
    ).toBe(0)
  })

  it('has nothing pickable', () => {
    const { group } = buildHoth()
    group.position.set(0, 0, 0)
    expect(raycastHits(group)).toHaveLength(0)
  })

  it('disposes everything it created', () => {
    const { group, dispose } = buildHoth()
    const state = watchDisposals(group)
    expect(state.total).toBe(2)
    dispose()
    expect(state.freed).toBe(state.total)
  })
})

describe('buildRugBuild', () => {
  it('has a merged brick mesh and a booklet, two draw calls', () => {
    const { group, stats } = buildRugBuild()
    expect(group.name).toBe('rugBuild')
    const meshes = []
    group.traverse((o) => o.isMesh && meshes.push(o.name))
    expect(meshes.sort()).toEqual(['booklet', 'bricks'])
    expect(stats.pieces).toBeGreaterThan(30)
    expect(
      group
        .getObjectByName('bricks')
        .geometry.attributes.position.array.some(Number.isNaN),
    ).toBe(false)
  })

  it('lies on the rug near the N64, around the mockup coordinates', () => {
    const box = worldBox(buildRugBuild().group)
    expect(box.min.y).toBeGreaterThanOrEqual(RUG_Y - 0.01)
    expect(box.max.y).toBeLessThan(RUG_Y + 1.2)
    expect(box.min.x).toBeGreaterThan(-3)
    expect(box.max.x).toBeLessThan(5)
    expect(box.min.z).toBeGreaterThan(3.5)
    expect(box.max.z).toBeLessThan(9.8)
  })

  it('has a booklet with two pages and a texture, no text objects', () => {
    const booklet = buildRugBuild().group.getObjectByName('booklet')
    expect(booklet.geometry.attributes.position.count).toBe(8)
    expect(booklet.material.map.isTexture).toBe(true)
  })

  it('has nothing pickable', () => {
    const { group } = buildRugBuild()
    expect(raycastHits(group)).toHaveLength(0)
  })

  it('disposes everything it created, the booklet texture too', () => {
    const { group, dispose } = buildRugBuild()
    const state = watchDisposals(group)
    expect(state.total).toBe(5)
    dispose()
    expect(state.freed).toBe(state.total)
  })
})

describe('placement helper', () => {
  it('place scales by the stud size', () => {
    const v = new THREE.Vector3(1, 0, 0).applyMatrix4(place(0, 0, 0, 0, 2))
    expect(v.x).toBeCloseTo(2)
  })
})
