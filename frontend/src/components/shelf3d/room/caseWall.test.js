import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { planBookcase, SHELF_X } from './buildBookcase.js'
import {
  buildCaseRig,
  restPose,
  WALL_DIM,
  WALL_POP,
  WALL_SECONDS,
  WALL_STAGGER,
} from './caseShells.js'
import { layoutWall, wallBasis, wallGame, wallPoint } from './coverWall.js'

const PLATFORMS = ['Nintendo Switch', 'Nintendo 64', 'PlayStation 2']
const items = Array.from({ length: 60 }, (_, i) => ({
  id: `g${i}`,
  title: `Game ${i}`,
  platform: PLATFORMS[i % 3],
  status: i % 5 === 0 ? 'finished' : 'backlog',
  year: 2000 + (i % 25),
}))
const plan = planBookcase(items)

/** The bookcase group's world-to-local matrix, as the page builds it. */
function toShelfFor(plan) {
  const group = new THREE.Group()
  group.position.set(SHELF_X, 0, plan.shelfZ)
  group.rotation.y = -Math.PI / 2
  group.updateMatrixWorld(true)
  return { group, inverse: group.matrixWorld.clone().invert() }
}

function setup(count = 12) {
  const rig = buildCaseRig({ plan })
  const ids = plan.entries.slice(0, count).map((e) => e.id)
  const wall = layoutWall({
    games: ids.map((id) => wallGame(id, rig.byId.get(id).size)),
    aspect: 16 / 9,
  })
  const shelf = toShelfFor(plan)
  return { rig, ids, wall, shelf }
}

/** A case's world position and quaternion from its stored pose. */
function worldPose(group, entry) {
  const p = entry.position.clone().applyMatrix4(group.matrixWorld)
  const q = group
    .getWorldQuaternion(new THREE.Quaternion())
    .multiply(entry.quaternion)
  return { p, q }
}

describe('the rig on the cover wall', () => {
  it('starts with every case home and nothing picked off the wall', () => {
    const { rig } = setup()
    expect(rig.wallUp).toBe(false)
    expect(rig.wallState()).toEqual({ up: false, amount: 0, landed: false })
    expect(rig.pickable('g0')).toBe(true)
    expect(rig.wallMeshes).toHaveLength(2)
    expect(rig.wallMeshes.every((m) => m.visible === false)).toBe(true)
  })

  it('cuts a case to its ledge slot, cover to the camera, and never touches its home', () => {
    const { rig, wall, shelf } = setup()
    const homes = new Map(rig.entries.map((e) => [e.id, [...e.home]]))
    rig.beginWallPage(0, wall.slots, [1024, 512])
    rig.setWall(wall, shelf.inverse, true)
    expect(rig.wallUp).toBe(true)
    expect(rig.wallState()).toMatchObject({ up: true, amount: 1, landed: true })
    for (const slot of wall.slots) {
      const e = rig.byId.get(slot.id)
      const { p, q } = worldPose(shelf.group, e)
      const want = wallPoint(slot.u, slot.v)
      expect(p.x).toBeCloseTo(want[0], 4)
      expect(p.y).toBeCloseTo(want[1], 4)
      expect(p.z).toBeCloseTo(want[2], 4)
      // The case's +x face (its cover) points back at the camera.
      const face = new THREE.Vector3(1, 0, 0).applyQuaternion(q)
      const { dir } = wallBasis()
      expect(face.x).toBeCloseTo(-dir[0], 4)
      expect(face.y).toBeCloseTo(-dir[1], 4)
      expect(face.z).toBeCloseTo(-dir[2], 4)
      expect(e.home).toEqual(homes.get(e.id))
    }
    // The rest stay on the shelf, and are not pickable while the wall is up.
    const other = rig.entries.find((e) => !wall.ids.includes(e.id))
    expect(rig.pickable(other.id)).toBe(false)
    expect(rig.pickable(wall.ids[0])).toBe(true)
  })

  it('writes per-instance matrices on the existing meshes, one cover quad per case', () => {
    const { rig, wall, shelf } = setup()
    const meshesBefore = rig.shellMeshes.length
    rig.beginWallPage(0, wall.slots, [1024, 512])
    rig.setWall(wall, shelf.inverse, true)
    expect(rig.shellMeshes).toHaveLength(meshesBefore)
    const mesh = rig.wallMeshes[0]
    expect(mesh.visible).toBe(true)
    expect(rig.wallMeshes[1].visible).toBe(false)
    const m = new THREE.Matrix4()
    const scale = new THREE.Vector3()
    wall.slots.forEach((slot, i) => {
      mesh.getMatrixAt(i, m)
      scale.setFromMatrixScale(m)
      const e = rig.byId.get(slot.id)
      expect(scale.x).toBeCloseTo(e.faces.frontW)
      expect(scale.y).toBeCloseTo(e.faces.frontH)
    })
    mesh.getMatrixAt(wall.slots.length, m)
    expect(scale.setFromMatrixScale(m).x).toBe(0)
    // A shelf cover plane of an exposed wall case steps aside.
    const exposed = wall.slots
      .map((s) => rig.byId.get(s.id))
      .find((e) => e.frontSlot >= 0)
    if (exposed) {
      rig.frontMesh.getMatrixAt(exposed.frontSlot, m)
      expect(scale.setFromMatrixScale(m).x).toBe(0)
    }
  })

  it('flies the cases over WALL_SECONDS with a stagger, and lands them', () => {
    const { rig, wall, shelf } = setup()
    rig.beginWallPage(0, wall.slots, [1024, 512])
    rig.setWall(wall, shelf.inverse)
    expect(rig.wallState().landed).toBe(false)
    const first = rig.byId.get(wall.slots[0].id)
    const last = rig.byId.get(wall.slots.at(-1).id)
    expect(first.wallMix).toBe(0)
    let t = 0
    let moving = true
    while (moving && t < 5) {
      moving = rig.stepWall(1 / 60, false)
      t += 1 / 60
      if (t > 0.1) expect(first.wallMix).toBeGreaterThan(0)
    }
    expect(t).toBeGreaterThanOrEqual(WALL_SECONDS)
    expect(t).toBeLessThanOrEqual(WALL_SECONDS + WALL_STAGGER + 0.15)
    expect(first.wallMix).toBe(1)
    expect(last.wallMix).toBe(1)
    expect(rig.wallState().landed).toBe(true)
  })

  it('snaps under reduced motion', () => {
    const { rig, wall, shelf } = setup()
    rig.beginWallPage(0, wall.slots, [1024, 512])
    rig.setWall(wall, shelf.inverse)
    expect(rig.stepWall(1 / 60, true)).toBe(false)
    expect(rig.wallState().landed).toBe(true)
  })

  it('brings the cases back to their shelf slots, exactly, when the wall leaves', () => {
    const { rig, wall, shelf } = setup()
    const shelfPose = new Map()
    for (const e of rig.entries) {
      shelfPose.set(e.id, [e.position.clone(), e.quaternion.clone()])
    }
    rig.beginWallPage(0, wall.slots, [1024, 512])
    rig.setWall(wall, shelf.inverse, true)
    rig.setWall(null, shelf.inverse)
    while (rig.stepWall(1 / 60, false));
    expect(rig.wallUp).toBe(false)
    expect(rig.wallState()).toEqual({ up: false, amount: 0, landed: false })
    for (const e of rig.entries) {
      const [p, q] = shelfPose.get(e.id)
      expect(e.position.distanceTo(p)).toBeLessThan(1e-6)
      expect(e.quaternion.angleTo(q)).toBeLessThan(1e-6)
    }
    expect(rig.wallMeshes.every((m) => m.visible === false)).toBe(true)
    expect(rig.pickable('g5')).toBe(true)
  })

  it('turns a page: the new page flies in on the other buffer while the old goes home', () => {
    const rig = buildCaseRig({ plan })
    const shelf = toShelfFor(plan)
    const games = plan.entries.map((e) => wallGame(e.id, e.size))
    const one = layoutWall({ games, aspect: 16 / 9, page: 0 })
    const two = layoutWall({ games, aspect: 16 / 9, page: 1 })
    rig.beginWallPage(0, one.slots, [2048, 1024])
    rig.setWall(one, shelf.inverse, true)
    rig.beginWallPage(1, two.slots, [2048, 1024])
    rig.setWall(two, shelf.inverse)
    const leaving = rig.byId.get(one.ids[0])
    const arriving = rig.byId.get(two.ids[0])
    expect(leaving.wallGoal).toBe(0)
    expect(arriving.wallGoal).toBe(1)
    expect(leaving.wallBuf).toBe(0)
    expect(arriving.wallBuf).toBe(1)
    while (rig.stepWall(1 / 60, false));
    expect(leaving.wallMix).toBe(0)
    expect(leaving.wallBuf).toBe(-1)
    expect(arriving.wallMix).toBe(1)
    expect(rig.wallMeshes[0].visible).toBe(false)
    expect(rig.wallMeshes[1].visible).toBe(true)
  })

  it('a hovered case on the wall comes toward the camera, not out of the shelf', () => {
    const { rig, wall, shelf } = setup()
    rig.beginWallPage(0, wall.slots, [1024, 512])
    rig.setWall(wall, shelf.inverse, true)
    const e = rig.byId.get(wall.ids[0])
    const rest = new THREE.Vector3()
    const hover = new THREE.Vector3()
    const q = new THREE.Quaternion()
    const q2 = new THREE.Quaternion()
    restPose(e, { pop: 0 }, rest, q)
    restPose(e, { pop: 1 }, hover, q2)
    expect(hover.distanceTo(rest)).toBeCloseTo(WALL_POP, 5)
    expect(q.angleTo(q2)).toBeLessThan(1e-6)
    // Toward the camera: the wall's `dir` is away from it.
    const { dir } = wallBasis()
    const world = hover
      .clone()
      .sub(rest)
      .transformDirection(shelf.group.matrixWorld)
    expect(world.x * dir[0] + world.y * dir[1] + world.z * dir[2]).toBeLessThan(
      -0.99,
    )
  })

  it('dims finished covers on the wall only, and lights them when dim goes off', () => {
    const { rig, wall, shelf } = setup(15)
    rig.beginWallPage(0, wall.slots, [1024, 512])
    rig.setWall(wall, shelf.inverse, true)
    rig.setWallDim(true)
    const finished = rig.byId.get(
      wall.ids.find((id) => rig.byId.get(id).item.status === 'finished'),
    )
    const backlog = rig.byId.get(
      wall.ids.find((id) => rig.byId.get(id).item.status === 'backlog'),
    )
    const dimOf = (e) =>
      e.shellMesh.geometry.getAttribute('aDim').getX(e.shellSlot)
    expect(dimOf(finished)).toBeCloseTo(WALL_DIM)
    expect(dimOf(backlog)).toBe(0)
    // A finished game off the wall is not dimmed.
    const off = rig.entries.find(
      (e) => !wall.ids.includes(e.id) && e.item.status === 'finished',
    )
    expect(dimOf(off)).toBe(0)
    const tile = rig.wallMeshes[0].geometry.getAttribute('aDim')
    expect(tile.getX(finished.wallSlot)).toBeCloseTo(WALL_DIM)
    rig.setWallDim(false)
    expect(dimOf(finished)).toBe(0)
  })

  it('gives each case on the page its own atlas tile inside the atlas', () => {
    const { rig, wall } = setup(33)
    const rects = rig.beginWallPage(0, wall.slots, [2048, 1024])
    expect(rects.size).toBe(wall.slots.length)
    for (const r of rects.values()) {
      expect(r.x + r.width).toBeLessThanOrEqual(2048)
      expect(r.y + r.height).toBeLessThanOrEqual(1024)
    }
    // Tiles keep the cover's shape.
    const [id] = wall.ids
    const e = rig.byId.get(id)
    const r = rects.get(id)
    expect(r.width / r.height).toBeCloseTo(e.faces.frontW / e.faces.frontH, 1)
  })

  it('a case that is not matched never goes to the wall', () => {
    const { rig, wall, shelf } = setup()
    const id = wall.ids[1]
    rig.setMatched(new Set(wall.ids.filter((x) => x !== id)))
    rig.beginWallPage(0, wall.slots, [1024, 512])
    rig.setWall(wall, shelf.inverse, true)
    expect(rig.byId.get(id).wallGoal).toBe(0)
    expect(rig.pickable(id)).toBe(false)
  })

  describe('page turns', () => {
    const pageOf = (rig, ids) =>
      layoutWall({
        games: ids.map((id) => wallGame(id, rig.byId.get(id).size)),
        aspect: 16 / 9,
      })

    it('does not strip the covers of a page still flying home on a fast double turn', () => {
      const { rig, shelf } = setup()
      const one = pageOf(rig, ['g0', 'g1', 'g2', 'g3'])
      const two = pageOf(rig, ['g4', 'g5', 'g6', 'g7'])
      const three = pageOf(rig, ['g8', 'g9', 'g10', 'g11'])
      const size = [1024, 512]
      rig.beginWallPage(0, one.slots, size)
      rig.setWall(one, shelf.inverse, true)
      // Turn to page two, 0.3 s in turn to page three: well inside 0.8 s.
      rig.beginWallPage(1, two.slots, size)
      rig.setWall(two, shelf.inverse)
      rig.stepWall(0.3)
      expect(rig.beginWallPage(0, three.slots, size)).toBeNull()
      rig.setWall(three, shelf.inverse)
      // Page one is on its way home and keeps its tiles on buffer 0.
      for (const id of ['g0', 'g1', 'g2', 'g3']) {
        const e = rig.byId.get(id)
        expect(e.wallMix).toBeGreaterThan(0)
        expect(e.wallBuf).toBe(0)
        expect(e.wallSlot).toBeGreaterThanOrEqual(0)
      }
      // Once they have landed the third page takes the buffer by itself.
      for (let t = 0; t < 40; t++) rig.stepWall(0.05)
      for (const id of ['g8', 'g9', 'g10', 'g11']) {
        expect(rig.byId.get(id).wallBuf).toBe(0)
      }
      expect(rig.byId.get('g0').wallBuf).toBe(-1)
      expect(rig.wallMeshes[0].visible).toBe(true)
    })

    it('starts a turn at once when nobody is still flying home from its buffer', () => {
      const { rig, shelf } = setup()
      const one = pageOf(rig, ['g0', 'g1'])
      const two = pageOf(rig, ['g2', 'g3'])
      rig.beginWallPage(0, one.slots, [1024, 512])
      rig.setWall(one, shelf.inverse, true)
      expect(rig.beginWallPage(1, two.slots, [1024, 512])).not.toBeNull()
    })

    it('keeps a loaded cover for the current and the previous page only', () => {
      const { rig, shelf } = setup()
      const image = { width: 4, height: 4 }
      const one = pageOf(rig, ['g0', 'g1'])
      const two = pageOf(rig, ['g2', 'g3'])
      const three = pageOf(rig, ['g4', 'g5'])
      const size = [1024, 512]
      rig.beginWallPage(0, one.slots, size)
      rig.setWall(one, shelf.inverse, true)
      rig.paintWallCover('g0', image)
      expect(rig.byId.get('g0').wallImage).toBe(image)
      rig.beginWallPage(1, two.slots, size)
      rig.setWall(two, shelf.inverse, true)
      expect(rig.byId.get('g0').wallImage).toBe(image)
      rig.beginWallPage(0, three.slots, size)
      expect(rig.byId.get('g0').wallImage).toBeNull()
    })
  })
})
