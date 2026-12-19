import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { RECESS_Z } from '../../../lib/shelf3dMatch.js'
import { planBookcase } from './buildBookcase.js'
import {
  buildCaseRig,
  caseGoals,
  clipWanted,
  stepCaseMotion,
  dimFor,
  FINISHED_DIM,
  FLY_SPRING,
  HOVER_SLIDE,
  HOVER_SPRING,
  OUT_PART,
  flightPhases,
  hoverTarget,
  restPose,
  showDistance,
  showFrame,
  SHEET_PANEL_PX,
} from './caseShells.js'

const PLATFORMS = [
  'Nintendo Switch',
  'Nintendo Switch 2',
  'Nintendo 64',
  'PlayStation 2',
]
const items = Array.from({ length: 60 }, (_, i) => ({
  id: `g${i}`,
  title: `Game ${i}`,
  platform: PLATFORMS[i % 4],
  status: i === 5 ? 'active' : 'backlog',
  favorite: i % 9 === 0,
  year: 2000 + (i % 25),
}))
const numbers = new Map(items.map((it, i) => [it.id, i + 1]))

describe('hover targets', () => {
  it('N64 slides 0.45 units (4.5 cm) straight out and does not turn', () => {
    expect(HOVER_SLIDE).toBe(0.45)
    expect(hoverTarget(1, 'n64')).toEqual({ slide: 0.45, turn: 0 })
    expect(hoverTarget(1, 'disc')).toEqual({ slide: 0.45, turn: 0 })
    expect(hoverTarget()).toEqual({ slide: 0.45, turn: 0 })
  })

  it('Switch and Switch 2 slide out and turn about 25 to 30 degrees', () => {
    for (const kind of ['switch', 'switch2']) {
      const t = hoverTarget(1, kind)
      expect(t.slide).toBeGreaterThanOrEqual(HOVER_SLIDE)
      expect(Math.abs(t.turn)).toBeGreaterThan((25 * Math.PI) / 180 - 1e-9)
      expect(Math.abs(t.turn)).toBeLessThan((30 * Math.PI) / 180 + 1e-9)
    }
  })

  it('scales with the pop', () => {
    expect(hoverTarget(0, 'switch')).toEqual({ slide: 0, turn: 0 })
    expect(hoverTarget(0.5, 'n64').slide).toBeCloseTo(0.225)
    const full = hoverTarget(1, 'switch')
    const half = hoverTarget(0.5, 'switch')
    expect(half.slide).toBeCloseTo(full.slide / 2)
    expect(half.turn).toBeCloseTo(full.turn / 2)
  })

  it('springs in about 0.2 s, and a pick takes about 0.7 s', () => {
    const settleTime = (spring) => {
      const m = { pop: 0, vpop: 0, fly: 0, vfly: 0 }
      let t = 0
      const goals =
        spring === HOVER_SPRING ? { pop: 1, fly: 0 } : { pop: 0, fly: 1 }
      while (!stepCaseMotion(m, goals, 1 / 120) && t < 3) t += 1 / 120
      return t
    }
    expect(settleTime(HOVER_SPRING)).toBeGreaterThan(0.1)
    expect(settleTime(HOVER_SPRING)).toBeLessThan(0.45)
    expect(FLY_SPRING.stiffness).toBeLessThan(HOVER_SPRING.stiffness)
    expect(settleTime(FLY_SPRING)).toBeGreaterThan(0.5)
    expect(settleTime(FLY_SPRING)).toBeLessThan(1.4)
  })
})

describe('flightPhases', () => {
  it('comes out over the first 42% and only then turns and flies', () => {
    expect(OUT_PART).toBe(0.42)
    const early = flightPhases(0.3)
    expect(early.out).toBeGreaterThan(0.3)
    expect(early.out).toBeLessThan(1)
    expect(early.move).toBe(0)
    expect(flightPhases(0.42)).toEqual({ out: 1, move: 0 })
    const after = flightPhases(0.5)
    expect(after.out).toBe(1)
    expect(after.move).toBeGreaterThan(0)
    expect(flightPhases(1)).toEqual({ out: 1, move: 1 })
    expect(flightPhases(0)).toEqual({ out: 0, move: 0 })
  })
})

describe('restPose', () => {
  const plan = planBookcase(items)
  const entry = plan.entries.find((e) => e.kind === 'switch')
  const p = new THREE.Vector3()
  const q = new THREE.Quaternion()

  it('rests at home', () => {
    restPose(entry, { pop: 0 }, p, q)
    expect(p.x).toBeCloseTo(entry.home[0])
    expect(p.z).toBeCloseTo(entry.home[2])
  })

  const n64 = plan.entries.find((e) => e.kind === 'n64')
  const flat = (e) => ({ ...e, tilt: 0 })

  it('an N64 slides straight out 0.45 units when hovered, spine square', () => {
    restPose(n64, { pop: 0 }, p, q)
    const rest = p.clone()
    const restQ = q.clone()
    restPose(n64, { pop: 1 }, p, q)
    expect(p.z - rest.z).toBeCloseTo(0.45)
    expect(p.x).toBeCloseTo(rest.x)
    expect(p.y).toBeCloseTo(rest.y)
    expect(q.angleTo(restQ)).toBeCloseTo(0)
  })

  it('a thin case slides out and turns about its left edge, cover toward the viewer', () => {
    for (const kind of ['switch', 'switch2']) {
      const e = flat(plan.entries.find((x) => x.kind === kind))
      const { slide, turn } = hoverTarget(1, kind)
      restPose(e, { pop: 0 }, p, q)
      const rest = p.clone()
      restPose(e, { pop: 1 }, p, q)
      expect(q.angleTo(new THREE.Quaternion())).toBeCloseTo(Math.abs(turn))
      expect(p.y).toBeCloseTo(rest.y)
      // The left edge stays put in x and the case's centre has come forward.
      const left = new THREE.Vector3(-e.size[0] / 2, 0, 0)
        .applyQuaternion(q)
        .add(p)
      expect(left.x).toBeCloseTo(e.pivotX)
      expect(p.z).toBeGreaterThan(rest.z)
      // The right edge comes toward the viewer (the cover turns to face it).
      const right = new THREE.Vector3(e.size[0] / 2, 0, 0)
        .applyQuaternion(q)
        .add(p)
      expect(right.z).toBeGreaterThan(p.z)
      expect(left.z - rest.z).toBeCloseTo(slide)
    }
  })

  it('a pick takes a hovered thin case out of its slot and out of the turn', () => {
    const e = flat(entry)
    restPose(e, { pop: 1, out: 0 }, p, q)
    const hoverQ = q.clone()
    expect(q.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.3)
    restPose(e, { pop: 1, out: 0.5 }, p, q)
    const mid = q.angleTo(new THREE.Quaternion())
    expect(mid).toBeGreaterThan(0)
    expect(mid).toBeLessThan(hoverQ.angleTo(new THREE.Quaternion()))
    restPose(e, { pop: 1, out: 1 }, p, q)
    expect(q.angleTo(new THREE.Quaternion())).toBeCloseTo(0)
  })

  it('a leaning end case yaws after it leans (Ry after Rz), turned about pivotX', () => {
    // The plan's row ends lean only when a row has room, so lean one by hand.
    const lean = { ...entry, tilt: 0.08 }
    const { slide, turn } = hoverTarget(1, 'switch')
    restPose(lean, { pop: 1 }, p, q)
    const up = new THREE.Vector3(0, 1, 0)
    const lean1 = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 0, 1),
      -lean.tilt,
    )
    const yaw1 = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      turn,
    )
    const want = up.clone().applyQuaternion(lean1).applyQuaternion(yaw1)
    const got = up.clone().applyQuaternion(q)
    expect(got.distanceTo(want)).toBeLessThan(1e-9)
    const swapped = up.clone().applyQuaternion(yaw1).applyQuaternion(lean1)
    expect(got.distanceTo(swapped)).toBeGreaterThan(1e-3)
    // Turned about the left edge, not about its own centre.
    const dx = lean.home[0] - lean.pivotX
    expect(p.x).toBeCloseTo(lean.pivotX + dx * Math.cos(turn))
    expect(p.z).toBeCloseTo(lean.home[2] + slide - dx * Math.sin(turn))
    expect(Math.abs(p.x - lean.home[0])).toBeGreaterThan(1e-3)
  })

  it('a pick brings the case all the way out of its slot', () => {
    restPose(n64, { pop: 1, out: 0 }, p, q)
    const hov = p.z
    restPose(n64, { pop: 1, out: 1 }, p, q)
    expect(p.z).toBeCloseTo(n64.home[2] + n64.size[2] * 1.04)
    expect(p.z).toBeGreaterThan(hov)
    expect(p.x).toBeCloseTo(n64.home[0])
    restPose(entry, { pop: 1, out: 1 }, p, q)
    expect(p.z).toBeCloseTo(entry.home[2] + entry.size[2] * 1.04)
  })

  it('sets an unmatched case back by RECESS_Z', () => {
    restPose(entry, { pop: 0, matched: true }, p, q)
    const lit = p.z
    restPose(entry, { pop: 0, matched: false }, p, q)
    expect(lit - p.z).toBeCloseTo(RECESS_Z)
  })
})

describe('buildCaseRig', () => {
  const plan = planBookcase(items)
  const rig = buildCaseRig({ plan, numbers })

  it('has one shell instance and one spine per game, by kind', () => {
    const kinds = rig.shellMeshes.map((m) => m.userData.kind).sort()
    expect(kinds).toEqual(['disc', 'n64', 'switch', 'switch2'])
    expect(rig.shellMeshes.reduce((n, m) => n + m.count, 0)).toBe(items.length)
    expect(rig.spineMesh.count).toBe(items.length)
  })

  it('maps instance to id and back for every game', () => {
    for (const item of items) {
      const { mesh, instanceId } = rig.instanceOf(item.id)
      expect(rig.idAt(mesh, instanceId)).toBe(item.id)
    }
    const seen = new Set()
    for (const mesh of rig.shellMeshes) {
      for (let i = 0; i < mesh.count; i++) seen.add(rig.idAt(mesh, i))
    }
    expect(seen.size).toBe(items.length)
  })

  it('returns null for an instance that is not there', () => {
    expect(rig.idAt(rig.shellMeshes[0], 9999)).toBeNull()
    expect(rig.idAt(null, 0)).toBeNull()
    expect(rig.instanceOf('missing')).toBeNull()
  })

  it('keeps every game in its slot when the search changes', () => {
    const before = items.map((it) => rig.instanceOf(it.id).instanceId)
    rig.setMatched(new Set(['g1', 'g2']))
    rig.setMatched(null)
    expect(items.map((it) => rig.instanceOf(it.id).instanceId)).toEqual(before)
  })

  it('dims unmatched cases through aDim and pushes them back', () => {
    const entry = rig.byId.get('g4')
    const { mesh, instanceId } = rig.instanceOf('g4')
    const attr = mesh.geometry.getAttribute('aDim')
    const m = new THREE.Matrix4()
    mesh.getMatrixAt(instanceId, m)
    const litZ = new THREE.Vector3().setFromMatrixPosition(m).z

    rig.setMatched(new Set(['g1']))
    expect(attr.getX(instanceId)).toBe(1)
    expect(
      rig.spineMesh.geometry.getAttribute('aDim').getX(entry.spineSlot),
    ).toBe(1)
    const lit = rig.instanceOf('g1')
    expect(lit.mesh.geometry.getAttribute('aDim').getX(lit.instanceId)).toBe(0)
    mesh.getMatrixAt(instanceId, m)
    expect(litZ - new THREE.Vector3().setFromMatrixPosition(m).z).toBeCloseTo(
      RECESS_Z,
    )

    rig.setMatched(null)
    expect(attr.getX(instanceId)).toBe(0)
    mesh.getMatrixAt(instanceId, m)
    expect(new THREE.Vector3().setFromMatrixPosition(m).z).toBeCloseTo(litZ)
  })

  it('dims finished cases with Dim finished, and keeps a search miss at full dim', () => {
    const entry = rig.byId.get('g3')
    const done = rig.byId.get('g4')
    const was = [entry.item.status, done.item.status]
    entry.item.status = 'finished'
    done.item.status = 'finished'
    const dim = (id) => {
      const { mesh, instanceId } = rig.instanceOf(id)
      return mesh.geometry.getAttribute('aDim').getX(instanceId)
    }
    rig.setDimFinished(true)
    expect(dim('g3')).toBeCloseTo(FINISHED_DIM)
    expect(dim('g6')).toBe(0)
    rig.setMatched(new Set(['g3']))
    expect(dim('g3')).toBeCloseTo(FINISHED_DIM)
    expect(dim('g4')).toBe(1)
    rig.setDimFinished(false)
    expect(dim('g3')).toBe(0)
    rig.setMatched(null)
    ;[entry.item.status, done.item.status] = was
  })

  it('hides and restores a case for its own meshes', () => {
    const { mesh, instanceId } = rig.instanceOf('g3')
    const m = new THREE.Matrix4()
    rig.setHidden('g3', true)
    mesh.getMatrixAt(instanceId, m)
    expect(m.determinant()).toBe(0)
    rig.setHidden('g3', false)
    mesh.getMatrixAt(instanceId, m)
    expect(m.determinant()).not.toBe(0)
  })

  it('builds a moving case with a shell, a spine and a front, and disposes', () => {
    const moving = rig.createMovingCase(rig.byId.get('g2'))
    expect(moving.group.children).toHaveLength(3)
    moving.dispose()
  })

  it('takes a decoded image for its cover, and ignores one that has not loaded (#979)', () => {
    const moving = rig.createMovingCase(rig.byId.get('g2'))
    expect(() => moving.setCover(null)).not.toThrow()
    expect(() => moving.setCover({ width: 0 })).not.toThrow()
    // A texture-shaped value (the old cache's) draws nothing: the image is the cover.
    expect(() =>
      moving.setCover({ image: { width: 4, height: 6 } }),
    ).not.toThrow()
    moving.dispose()
  })

  it('packs the spine atlas without overlap (every game has a rect)', () => {
    const { rects, width, height } = rig.atlas.spine
    expect(rects).toHaveLength(items.length)
    for (const r of rects) {
      expect(r.x + r.width).toBeLessThanOrEqual(width)
      expect(r.y + r.height).toBeLessThanOrEqual(height)
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i]
        const b = rects[j]
        const apart =
          a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y
        expect(apart).toBe(true)
      }
    }
  })
})

describe('dimFor and showDistance', () => {
  it('dims only what the set leaves out', () => {
    expect(dimFor(null, 'a')).toBe(0)
    expect(dimFor(new Set(['a']), 'a')).toBe(0)
    expect(dimFor(new Set(['a']), 'b')).toBe(1)
  })

  it('floats the case so it fills the frame, but clear of the near plane', () => {
    expect(showDistance(17, 1.72, 6)).toBeGreaterThan(7.5 - 1e-9)
    expect(showDistance(60, 1.72, 6)).toBeCloseTo(7.5)
  })
})

describe('showFrame', () => {
  it('floats the case at about 60% of the stage height', () => {
    const f = showFrame({
      fov: 17,
      width: 1280,
      height: 720,
      tall: 1.72,
      near: 6,
      sidePanel: true,
    })
    expect(1.72 / f.frameH).toBeCloseTo(0.6, 1)
  })

  it('centres it in the stage part left of the 332 px sheet panel at 1280x720', () => {
    expect(SHEET_PANEL_PX).toBe(332)
    const f = showFrame({
      fov: 17,
      width: 1280,
      height: 720,
      tall: 1.72,
      near: 6,
      sidePanel: true,
    })
    const pxPerUnit = 720 / f.frameH
    // The case's middle is 166 px left of the stage's middle: at x = 474.
    expect(640 + f.right * pxPerUnit).toBeCloseTo(474)
    // Its widest reach (the tall side) stays clear of the right 332 px.
    expect(640 + f.right * pxPerUnit + (1.72 / 2) * pxPerUnit).toBeLessThan(
      1280 - SHEET_PANEL_PX,
    )
  })

  it('does not guess a side panel from the aspect: a wide stage with no side panel is a bottom sheet', () => {
    const f = showFrame({
      fov: 17,
      width: 1000,
      height: 600,
      tall: 1.72,
      near: 6,
    })
    expect(f.right).toBe(0)
  })

  it('holds the case in the part of the stage above the tallest bottom sheet, centred and smaller', () => {
    const f = showFrame({
      fov: 40,
      width: 390,
      height: 844,
      tall: 1.72,
      near: 6,
    })
    expect(f.right).toBe(0)
    // Measured up from the stage's bottom edge, as a share of its height.
    const bottom = 0.5 + f.up / f.frameH - 1.72 / f.frameH / 2
    const top = 0.5 + f.up / f.frameH + 1.72 / f.frameH / 2
    expect(bottom).toBeGreaterThan(0.45)
    expect(top).toBeLessThanOrEqual(1)
  })
})

describe('a held pick', () => {
  it('keeps the flight at 0 while held and goes when released', () => {
    expect(caseGoals({ active: true, selected: true, held: true })).toEqual({
      pop: 1,
      fly: 0,
    })
    expect(caseGoals({ active: true, selected: true, held: false }).fly).toBe(1)
    expect(caseGoals({ active: true, selected: false, held: false }).fly).toBe(
      0,
    )
  })
})

describe('stepCaseMotion', () => {
  it('moves toward the goals and reports rest only when it gets there', () => {
    const m = { pop: 0, vpop: 0, fly: 0, vfly: 0 }
    const goals = caseGoals({ active: true, selected: false })
    expect(goals).toEqual({ pop: 1, fly: 0 })
    expect(stepCaseMotion(m, goals, 1 / 60)).toBe(false)
    expect(m.pop).toBeGreaterThan(0)
    for (let i = 0; i < 600; i++) stepCaseMotion(m, goals, 1 / 60)
    expect(stepCaseMotion(m, goals, 1 / 60)).toBe(true)
    expect(m).toEqual({ pop: 1, vpop: 0, fly: 0, vfly: 0 })
  })

  it('snaps in one step under reduced motion', () => {
    const m = { pop: 0, vpop: 0, fly: 0, vfly: 0 }
    const goals = caseGoals({ active: true, selected: true })
    expect(stepCaseMotion(m, goals, 1 / 60, true)).toBe(true)
    expect(m.fly).toBe(1)
  })
})

describe('clipWanted', () => {
  const plan = planBookcase(items)
  const sw = plan.entries.find((e) => e.kind === 'switch' && e.mode === 'stand')
  const n64 = plan.entries.find((e) => e.kind === 'n64')

  it('keeps a turned thin case clipped past fly 0.2, until it is square', () => {
    expect(clipWanted(sw, { fly: 0 })).toBe(true)
    expect(clipWanted(sw, { fly: 0.2 })).toBe(true)
    expect(clipWanted(sw, { fly: 0.3 })).toBe(true)
    expect(clipWanted(sw, { fly: 0.41 })).toBe(true)
    expect(clipWanted(sw, { fly: 0.5 })).toBe(false)
    expect(clipWanted(sw, { fly: 1 })).toBe(false)
  })

  it('leaves an N64 as before: off from fly 0.2', () => {
    expect(clipWanted(n64, { fly: 0.19 })).toBe(true)
    expect(clipWanted(n64, { fly: 0.2 })).toBe(false)
    expect(clipWanted(n64, { fly: 1 })).toBe(false)
  })

  it('is off for a case on show flight', () => {
    expect(clipWanted({ ...sw, mode: 'easel' }, { fly: 0.5 })).toBe(false)
  })
})

describe('hover hit-testing (#1264)', () => {
  const rig = buildCaseRig({ plan: planBookcase(items), numbers })
  // Two neighbours on one shelf: the hovered one slides and turns toward the
  // viewer, so its moving meshes sit over the other's slot.
  const thin = (e) => e?.kind === 'switch' || e?.kind === 'switch2'
  const left = rig.entries.find(
    (e, i) => thin(e) && thin(rig.entries[i + 1]) && e.mode === 'stand',
  )
  const right = rig.entries[rig.entries.indexOf(left) + 1]

  /** A shelf with the left case popped (moving meshes at the hover pose) and a proxy for each. */
  function scene({ selected = false } = {}) {
    const shelf = new THREE.Group()
    const moving = rig.createMovingCase(left)
    restPose(
      left,
      { pop: 1, matched: left.matched },
      moving.group.position,
      moving.group.quaternion,
    )
    moving.setPickable(selected)
    const proxies = [left, right].map((entry) => {
      const proxy = rig.createHoverProxy(entry)
      proxy.setPickable(!selected || entry !== left)
      return proxy
    })
    shelf.add(moving.group, ...proxies.map((p) => p.mesh))
    shelf.updateMatrixWorld(true)
    return { shelf, moving, proxies }
  }
  // A ray straight at a case's home centre, from in front of the shelf.
  const hitAt = (shelf, entry) => {
    const [x, y, z] = entry.home
    const ray = new THREE.Raycaster(
      new THREE.Vector3(x, y, z + 20),
      new THREE.Vector3(0, 0, -1),
    )
    return ray.intersectObject(shelf, true)[0]?.object
  }
  const idOf = (object) =>
    object?.userData.caseId ?? object?.parent?.userData.caseId

  it('names the neighbour where the popped case slides over its slot', () => {
    const { shelf } = scene()
    expect(idOf(hitAt(shelf, right))).toBe(right.id)
  })

  it('keeps the popped case on its own home footprint', () => {
    const { shelf } = scene()
    expect(idOf(hitAt(shelf, left))).toBe(left.id)
  })

  it('answers with the moving meshes once the case is selected', () => {
    const { shelf, moving } = scene({ selected: true })
    moving.group.position.set(0, 0, 40)
    shelf.updateMatrixWorld(true)
    const ray = new THREE.Raycaster(
      new THREE.Vector3(0, 0, 60),
      new THREE.Vector3(0, 0, -1),
    )
    const hit = ray.intersectObject(shelf, true)[0]
    expect(hit?.object.parent).toBe(moving.group)
  })

  it('sits an unmatched case back in its recess', () => {
    const was = left.matched
    left.matched = false
    const proxy = rig.createHoverProxy(left)
    left.matched = was
    const home = new THREE.Vector3()
    restPose(left, { pop: 0, matched: false }, home, new THREE.Quaternion())
    expect(proxy.mesh.position.distanceTo(home)).toBeLessThan(1e-9)
    proxy.dispose()
  })

  it('frees the proxy geometry and material', () => {
    const proxy = rig.createHoverProxy(left)
    const geo = vi.fn()
    const mat = vi.fn()
    proxy.mesh.geometry.addEventListener('dispose', geo)
    proxy.mesh.material.addEventListener('dispose', mat)
    proxy.dispose()
    expect(geo).toHaveBeenCalled()
    expect(mat).toHaveBeenCalled()
  })
})
