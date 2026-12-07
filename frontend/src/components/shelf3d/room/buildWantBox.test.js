import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PROP_BOXES } from './hitProxies.js'
import {
  MAX_PER_BAY,
  WANT_BAYS,
  buildWantBox,
  paintTabs,
  wantAnchor,
  wantBounds,
} from './buildWantBox.js'
import { PROP_VIEWS, VIEWS, WANT_AT } from './targets.js'

// jsdom has no 2D context; the builder skips painting and still builds.
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})
afterEach(() => vi.restoreAllMocks())

function meshes(group) {
  const found = []
  group.traverse((o) => o.isMesh && found.push(o))
  return found
}

const FULL = { buy_now: 9, preorders: 9, later: 9 }

describe('buildWantBox', () => {
  it('is at most four draw calls, with three tabs on one atlas', () => {
    const box = buildWantBox({ counts: FULL })
    const all = meshes(box.group)
    expect(all.length).toBeLessThanOrEqual(4)
    expect(all.map((m) => m.name).sort()).toEqual([
      'wantCases',
      'wantTabs',
      'wantWood',
    ])
    const tabs = all.find((m) => m.name === 'wantTabs')
    // Three cards: four vertices and two triangles each, on one texture.
    expect(tabs.geometry.attributes.position.count).toBe(WANT_BAYS.length * 4)
    expect(tabs.geometry.index.count / 3).toBe(WANT_BAYS.length * 2)
    expect(tabs.material.map).toBeTruthy()
    expect(WANT_BAYS.map((b) => b.label)).toEqual([
      'Out now',
      'Preorders',
      'Later',
    ])
    box.dispose()
  })

  it('keeps the triangles low, also with every bay full', () => {
    const full = buildWantBox({ counts: FULL })
    expect(full.triangles()).toBeLessThanOrEqual(400)
    expect(full.triangles()).toBeGreaterThan(100)
    const empty = buildWantBox({
      counts: { buy_now: 0, preorders: 0, later: 0 },
    })
    expect(empty.triangles()).toBeLessThan(full.triangles())
    full.dispose()
    empty.dispose()
  })

  it('shows at most seven cases a bay and restacks on setCounts', () => {
    const box = buildWantBox()
    const cases = box.group.getObjectByName('wantCases')
    expect(cases.count).toBe(WANT_BAYS.length * 3)
    expect(box.setCounts({ buy_now: 20, preorders: 2, later: 0 })).toBe(true)
    expect(cases.count).toBe(MAX_PER_BAY + 2)
    expect(box.setCounts({ buy_now: 20, preorders: 2, later: 0 })).toBe(false)
    box.dispose()
  })

  it('moves each tab behind the last case of its bay', () => {
    const box = buildWantBox({ counts: { buy_now: 1, preorders: 1, later: 1 } })
    const tabs = box.group.getObjectByName('wantTabs')
    const x1 = tabs.geometry.attributes.position.getX(0)
    box.setCounts({ buy_now: 7, preorders: 1, later: 1 })
    const x7 = tabs.geometry.attributes.position.getX(0)
    expect(x7).toBeGreaterThan(x1)
    // The other bays' tabs stay put.
    expect(tabs.geometry.attributes.position.getX(4)).toBeCloseTo(x1 - 0, 5)
    box.dispose()
  })

  it('is never a pick target', () => {
    const box = buildWantBox({ counts: FULL })
    box.group.updateMatrixWorld(true)
    const ray = new THREE.Raycaster(
      new THREE.Vector3(WANT_AT.x, 20, WANT_AT.z),
      new THREE.Vector3(0, -1, 0),
    )
    expect(ray.intersectObject(box.group, true)).toEqual([])
    box.dispose()
  })

  it('keeps real colours: no theme argument, vertex-coloured wood', () => {
    const box = buildWantBox({ counts: FULL })
    expect(buildWantBox.length).toBeLessThanOrEqual(1)
    expect(box.group.getObjectByName('wantWood').material.vertexColors).toBe(
      true,
    )
    box.dispose()
  })

  it('disposes the geometry, materials and atlas it made, once', () => {
    const box = buildWantBox({ counts: FULL })
    const spies = []
    box.group.traverse((o) => {
      if (o.geometry) spies.push(vi.spyOn(o.geometry, 'dispose'))
      if (o.material) {
        spies.push(vi.spyOn(o.material, 'dispose'))
        if (o.material.map) spies.push(vi.spyOn(o.material.map, 'dispose'))
      }
      if (o.isInstancedMesh) spies.push(vi.spyOn(o, 'dispose'))
    })
    expect(spies.length).toBeGreaterThanOrEqual(7)
    box.dispose()
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1)
  })
})

describe('where it stands', () => {
  it('is on the floor at the rug corner, clear of the console and the beanbag', () => {
    const [x0, y0, z0, x1, y1, z1] = wantBounds()
    expect(y0).toBe(0)
    expect(y1).toBeLessThan(2.5)
    // Not over the console's proxy box.
    const n64 = PROP_BOXES.n64
    const overlapsN64 = x0 < n64[3] && x1 > n64[0] && z0 < n64[5] && z1 > n64[2]
    expect(overlapsN64).toBe(false)
    // The beanbag's footprint (an ellipse at 5.4, 15.2, radii 2.7 by 2.35).
    const nearest = {
      x: Math.min(Math.max(5.4, x0), x1),
      z: Math.min(Math.max(15.2, z0), z1),
    }
    const inside =
      ((nearest.x - 5.4) / 2.7) ** 2 + ((nearest.z - 15.2) / 2.35) ** 2 < 1
    expect(inside).toBe(false)
    // Well off the bookcase on the right wall (x 10.84).
    expect(x1).toBeLessThan(8)
    expect(PROP_BOXES.want).toEqual(wantBounds())
  })

  /** The aspect-correct camera the room draws at, for a view. */
  function camera(view, aspect) {
    const D = 36
    const a = (view.a * Math.PI) / 180
    const p = (view.pitch * Math.PI) / 180
    const t = new THREE.Vector3(view.tx, view.ty, view.tz)
    const cam = new THREE.PerspectiveCamera(
      (2 * Math.atan(view.halfW / D / aspect) * 180) / Math.PI,
      aspect,
      6,
      140,
    )
    cam.position.set(
      t.x - Math.cos(a) * Math.cos(p) * D,
      t.y + Math.sin(p) * D,
      t.z + Math.sin(a) * Math.cos(p) * D,
    )
    cam.lookAt(t)
    cam.updateMatrixWorld()
    return cam
  }
  const ndc = (cam, [x, y, z]) => new THREE.Vector3(x, y, z).project(cam)

  it.each([
    ['the 16:9 room view', VIEWS.room, 16 / 9],
    ["the phone's portrait view", VIEWS.hero, 3 / 4],
  ])('is inside %s, clear of the stage edges', (_name, view, aspect) => {
    const cam = camera(view, aspect)
    // The crate's four floor corners, turned as the group is (its own 1.25 by 3.64).
    const turned = buildWantBox({ counts: FULL })
    turned.group.updateMatrixWorld(true)
    const corners = [
      [-0.625, -1.82],
      [0.625, -1.82],
      [-0.625, 1.82],
      [0.625, 1.82],
    ].map(([x, z]) => {
      const v = new THREE.Vector3(x, 0, z).applyMatrix4(
        turned.group.matrixWorld,
      )
      return [v.x, v.y, v.z]
    })
    turned.dispose()
    for (const [x, y, z] of [wantAnchor(), ...corners]) {
      const p = ndc(cam, [x, y, z])
      expect(Math.abs(p.x)).toBeLessThan(0.95)
      expect(Math.abs(p.y)).toBeLessThan(0.95)
    }
  })

  it('has a view that frames it', () => {
    const cam = camera(PROP_VIEWS.want, 16 / 9)
    const p = ndc(cam, wantAnchor())
    expect(Math.abs(p.x)).toBeLessThan(0.5)
    expect(Math.abs(p.y)).toBeLessThan(0.8)
  })
})

describe('paintTabs', () => {
  it('writes each bay name and its count, a dash with no numbers', () => {
    const log = []
    const g = new Proxy(
      {},
      {
        get: (t, name) =>
          name in t ? t[name] : (...args) => log.push([name, ...args]),
        set: (t, name, value) => {
          t[name] = value
          return true
        },
      },
    )
    paintTabs(g, { buy_now: 8, preorders: 13, later: 11 })
    expect(log.filter((c) => c[0] === 'fillText').map((c) => c[1])).toEqual([
      'Out now',
      '8',
      'Preorders',
      '13',
      'Later',
      '11',
    ])
    log.length = 0
    paintTabs(g, null)
    expect(
      log
        .filter((c) => c[0] === 'fillText')
        .map((c) => c[1])
        .filter((t) => t === '–'),
    ).toHaveLength(3)
  })
})
