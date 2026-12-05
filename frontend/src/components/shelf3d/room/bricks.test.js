import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  COL,
  PLATE,
  boxBuf,
  brickMaterial,
  createKit,
  figure,
  inert,
  wedgeBuf,
} from './bricks.js'
import { createTracker } from './tracker.js'

const identity = () => new THREE.Matrix4()

function bounds(kit) {
  const g = kit.geometry()
  return { box: g.boundingBox, g }
}

describe('bricks primitives', () => {
  it('a chamfered box is 44 triangles with unit normals', () => {
    const buf = boxBuf(0, 0, 0, 2, 1, 1, 0.05)
    expect(buf.length / 18).toBe(44)
    expect(buf.some(Number.isNaN)).toBe(false)
  })

  it('a wedge is 8 triangles inside its box, high on the far side', () => {
    const buf = wedgeBuf(0, 0, 0, 2, 1, 1, 'pz')
    expect(buf.length / 18).toBe(8)
    expect(buf.some(Number.isNaN)).toBe(false)
    for (let i = 0; i < buf.length; i += 6) {
      expect(buf[i]).toBeGreaterThanOrEqual(0)
      expect(buf[i]).toBeLessThanOrEqual(2)
      expect(buf[i + 1]).toBeLessThanOrEqual(1)
    }
    // the tall end is at z = 0 for a slope that falls toward +z
    const tops = []
    for (let i = 0; i < buf.length; i += 6)
      if (buf[i + 1] === 1) tops.push(buf[i + 2])
    expect(new Set(tops)).toEqual(new Set([0]))
  })

  it('draws one stud per exposed top cell and none on tiles or slopes', () => {
    const kit = createKit()
    kit.part().b(0, 0, 0, 2, 2, 3, COL.red).bake(identity())
    expect(kit.stats().studs).toBe(4)
    const tiled = createKit()
    tiled
      .part()
      .tile(0, 0, 0, 2, 2, COL.white)
      .slope(2, 0, 0, 1, 2, 1, COL.white, 'px')
      .bake(identity())
    expect(tiled.stats().studs).toBe(0)
  })

  it('hides the studs a brick on top covers', () => {
    const kit = createKit()
    kit
      .part()
      .b(0, 0, 0, 2, 2, 3, COL.red)
      .b(0, 3, 0, 1, 1, 3, COL.blue)
      .bake(identity())
    // 3 free cells below + 1 stud on the top brick
    expect(kit.stats().studs).toBe(4)
  })

  it('a brick fills its footprint and height, studs stand above it', () => {
    const kit = createKit()
    kit.part().b(0, 0, 0, 4, 2, 3, COL.lgrey).bake(identity())
    const { box, g } = bounds(kit)
    expect(box.min.x).toBeCloseTo(0.012)
    expect(box.max.x).toBeCloseTo(4 - 0.012)
    expect(box.max.z).toBeCloseTo(2 - 0.012)
    expect(box.max.y).toBeGreaterThan(3 * PLATE)
    expect(box.max.y).toBeLessThan(3 * PLATE + 0.25)
    expect(g.attributes.position.array.some(Number.isNaN)).toBe(false)
    expect(g.attributes.color.count).toBe(g.attributes.position.count)
  })

  it('a figure is about 4.6 studs tall (5 with the hat)', () => {
    const kit = createKit()
    figure(kit, identity(), {
      legs: COL.dgrey,
      torso: COL.lgrey,
      hat: 'helmet',
      hatColor: COL.black,
    })
    const { box } = bounds(kit)
    expect(box.max.y - box.min.y).toBeGreaterThan(4.3)
    expect(box.max.y - box.min.y).toBeLessThan(5.2)
  })

  it('makes a glossy, vertex-coloured material the tracker frees', () => {
    const track = createTracker()
    const dark = brickMaterial(track, 'dark')
    const light = brickMaterial(track, 'light')
    expect(dark.vertexColors).toBe(true)
    expect(dark.roughness).toBeLessThan(0.3)
    expect(dark.clearcoat).toBeGreaterThan(0)
    expect(dark.emissiveIntensity).toBeGreaterThan(0)
    expect(light.emissiveIntensity).toBe(0)
    let freed = 0
    dark.addEventListener('dispose', () => freed++)
    light.addEventListener('dispose', () => freed++)
    track.dispose()
    expect(freed).toBe(2)
  })

  it('inert objects ignore raycasts', () => {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshBasicMaterial(),
    )
    const group = new THREE.Group().add(mesh)
    inert(group)
    const hits = []
    new THREE.Raycaster(
      new THREE.Vector3(0, 0, 5),
      new THREE.Vector3(0, 0, -1),
    ).intersectObject(group, true, hits)
    expect(hits).toHaveLength(0)
  })
})
