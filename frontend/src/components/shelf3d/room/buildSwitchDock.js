import * as THREE from 'three'
import { STAND, createKit, xf } from './buildProps.js'
import { createTracker } from './tracker.js'

/** On the TV stand, left of the CRT (the mockup's position and yaw). */
export const DOCK_AT = {
  x: STAND.x - 2.2,
  y: STAND.h,
  z: STAND.z0 + 2.9,
  ry: -0.5,
}

const BLACK = { color: 0x202024, rough: 0.5 }
const INNER = { color: 0x2b2b31, rough: 0.5 }
const GLASS = { color: 0x0c0c12, rough: 0.15, coat: 1 }
const KEY = { color: 0x1d1a24, rough: 0.5 }
/** The tablet's origin above the dock's, and each Joy-Con's offset from it. */
const TAB_Y = 1.02
const RAIL_X = 1.03

/**
 * The Switch in its dock, ported from the mockup: a black dock with a lit
 * back panel, the tablet standing in it with a dark glass front, and a blue
 * left and red right Joy-Con with their stick and four buttons. No logos.
 *
 * Merged per part (vertex colours): five draw calls. Nothing here is a pick
 * target. Returns `{ group, dispose }`; named children `dock`, `tablet`,
 * `joyConLeft` and `joyConRight` sit in the dock's frame inside `group`, which is
 * placed at `DOCK_AT`.
 */
export function buildSwitchDock() {
  const track = createTracker()
  const group = new THREE.Group()
  group.name = 'switchDock'
  group.position.set(DOCK_AT.x, DOCK_AT.y, DOCK_AT.z)
  group.rotation.y = DOCK_AT.ry
  const named = (name, x = 0, y = 0, z = 0) => {
    const g = new THREE.Group()
    g.name = name
    g.position.set(x, y, z)
    group.add(g)
    return g
  }

  const dock = named('dock')
  {
    const kit = createKit(track)
    kit.rbox(1.73, 1.0, 0.52, BLACK, 0.07, xf(0, 0.5, 0))
    kit.rbox(1.5, 0.62, 0.06, INNER, 0.02, xf(0, 0.42, 0.27))
    kit.build(dock)
  }

  const tablet = named('tablet', 0, TAB_Y, -0.02)
  {
    const kit = createKit(track)
    kit.rbox(1.72, 1.0, 0.14, BLACK, 0.03)
    kit.rbox(1.52, 0.86, 0.02, GLASS, 0.005, xf(0, 0, 0.075))
    kit.build(tablet)
  }

  // Joy-Con: a rounded rail with a stick (left) or four buttons (right) on its face
  const joyCon = (name, s, color) => {
    const part = named(name, s * RAIL_X, TAB_Y, -0.02)
    const kit = createKit(track)
    kit.rbox(0.34, 1.0, 0.15, { color, rough: 0.5 }, 0.07)
    const face = (dx, dy, r, h = 0.06, z = 0.09) =>
      kit.cyl(r, r, h, KEY, 12, xf(dx, dy, z, Math.PI / 2))
    face(0, s < 0 ? 0.22 : 0.22 * -0.3, 0.065)
    for (const [dx, dy] of [
      [0, 0.1],
      [0.08, 0],
      [-0.08, 0],
      [0, -0.1],
    ]) {
      kit.cyl(
        0.025,
        0.025,
        0.04,
        KEY,
        8,
        xf(dx, (s < 0 ? -0.18 : 0.22) + dy, 0.085, Math.PI / 2),
      )
    }
    kit.build(part)
    return part
  }
  joyCon('joyConLeft', -1, 0x12b5e0)
  joyCon('joyConRight', 1, 0xff4634)

  return { group, dispose: () => track.dispose() }
}
