import * as THREE from 'three'
import {
  COL,
  PLATE,
  RX as rotX,
  RY as rotY,
  RZ as rotZ,
  T,
  axle,
  brickMaterial,
  createKit,
  figure,
  inert,
  mul,
  tube,
  tubeAt,
} from './bricks.js'
import { RX } from './buildShell.js'
import { createTracker } from './tracker.js'

/** One stud in the mockup's Hoth scene, in room units (1 = 10 cm). */
export const MOCKUP_STUD = 0.095
/** The polish: the whole scene is 1.5x the mockup so the AT-AT reads in the 1280 view. */
export const SCALE = 1.5
/** One stud in this scene, in room units. */
export const STUD = MOCKUP_STUD * SCALE

/** The snow baseplate, in studs: it runs along the shelf (x) and toward the room (z). */
export const BASE = { w: 37, d: 16 }

/**
 * Where the bookcase is, for the numbers the scene needs. `z` is the
 * bookcase's centre along the wall (the mockup's `SHELF_ZC`: 6.59 for 109
 * games), `topY` the height of its top, `width` the interior width.
 */
export const BOOKCASE = {
  z: 6.59,
  topY: 7.296,
  width: 7.3,
  easelX: 7.3 / 2 - 1.3,
}

// Side panels of the bookcase, from the mockup.
const SIDE = 0.24
// Gap between the baseplate's left end and the bookcase's left outside edge.
const LEFT_MARGIN = 0.25
// The easel on the bookcase top: its width, and the gap kept clear of it.
const EASEL_W = 1.25
const EASEL_GAP = 0.05

/**
 * Snow colours per theme. Dusk: a high-albedo, slightly cool white that the
 * lamp and the glow lift. Afternoon: pulled down a step so the warm sun and
 * the high exposure do not flatten it to white.
 */
export const SNOW = {
  dark: { top: 0xfbfdff, side: 0xf0f4fb, base: 0xe2e9f4, ice: 0xa9dcf5 },
  light: { top: 0xe3e8f0, side: 0xd2d9e4, base: 0xc3ccda, ice: 0x93c4e0 },
}

const G1 = 0xa3a8ae
const G2 = 0xb4b8bd
const G3 = 0x8f959d

/** The four-legged walker, about 22 studs tall. `m` places the ground point under its body; it faces +z. */
export function walker(kit, m) {
  const DG = COL.dgrey
  const body = kit.part()
  body.b(-2, 27, -6, 4, 12, 3, DG)
  body.b(-3, 30, -8, 6, 8, 3, G1).b(-3, 30, 0, 6, 8, 3, G2)
  body.b(-3, 33, -8, 3, 16, 3, G2).b(0, 33, -8, 3, 16, 3, G1)
  body.b(-3, 36, -8, 6, 6, 3, G1).b(-3, 36, -2, 6, 10, 3, G3)
  body.b(-3, 39, -7, 6, 14, 3, G2)
  body.b(-3, 42, -7, 6, 7, 3, G1).b(-3, 42, 0, 6, 6, 3, G2)
  body.b(-2, 45, -6, 4, 11, 1, DG).b(-1, 46, -4, 2, 6, 1, G1)
  body.b(-2, 33, -9, 4, 1, 6, DG)
  body.raw(-4.4, 13.9, -8, 4.4, 14.4, 8, DG)
  // neck
  body.geo(tube(1.4, 3.2), tubeAt(0, 13.3, 7.6, 10.8), DG)
  body.geo(tube(1.62, 0.4), tubeAt(0, 13.3, 8.5, 8.9), G1)
  body.geo(tube(1.62, 0.4), tubeAt(0, 13.3, 9.5, 9.9), G1)
  // head: stepped block, visor slit, cheek and chin guns
  body.b(-2.5, 28, 10.5, 5, 6, 3, G1).b(-2.5, 31, 10.5, 5, 5, 3, G2)
  body.b(-2, 34, 10.5, 4, 4, 2, G1).b(-1.5, 36, 11, 3, 2, 1, DG)
  body.raw(-1.8, 12.72, 15.4, 1.8, 13.28, 15.6, 0x3c0d0d, null, 0.02)
  body.b(-3.5, 29, 11.5, 1, 3, 3, DG).b(2.5, 29, 11.5, 1, 3, 3, DG)
  body.b(-1.5, 26, 12.5, 3, 3, 2, DG)
  for (const s of [-1, 1]) {
    body.geo(tube(0.2, 2.4, 8), tubeAt(s * 3, 12.1, 14.3, 16.7), DG)
    body.geo(tube(0.28, 3.8, 8), tubeAt(s * 0.9, 10.7, 14.4, 18.2), DG)
    body.geo(tube(0.38, 0.5, 8), tubeAt(s * 0.9, 10.7, 17.4, 17.9), G3)
  }
  // legs: a tilted thigh, a vertical shin, a round foot
  const lean = { '1,1': 0.3, '-1,1': -0.16, '1,-1': -0.22, '-1,-1': 0.24 }
  for (const sx of [1, -1])
    for (const sz of [1, -1]) {
      const a = lean[`${sx},${sz}`]
      const hx = sx * 4.2
      const hy = 12.0
      const hz = sz * 5.2
      const kx = hx
      const ky = hy - 5.6 * Math.cos(a)
      const kz = hz + 5.6 * Math.sin(a)
      body.geo(axle(1.5, 0.5), T(hx + sx * 1.2, hy, hz), DG)
      body.geo(axle(1.1, 0.5), T(kx + sx * 1.2, ky, kz), DG)
      body.geo(
        new THREE.CylinderGeometry(1.9, 2.05, 0.9, 16),
        T(kx, 0.45, kz),
        G1,
      )
      body.geo(
        new THREE.CylinderGeometry(1.3, 1.5, 0.5, 14),
        T(kx, 1.15, kz),
        DG,
      )
      const thigh = kit.part()
      for (let i = 0; i < 4; i++)
        thigh.b(-1, i * 3, -1, 2, 2, 3, i % 2 ? G3 : G1, false)
      thigh.b(-1, 12, -1, 2, 2, 2, G2, false)
      thigh.bake(mul(m, T(kx, ky, kz), rotX(-a)))
      const shin = kit.part()
      for (let i = 0; i < 4; i++)
        shin.b(-1, i * 3, -1, 2, 2, 3, i % 2 ? G2 : G1, false)
      shin.bake(
        mul(
          m,
          T(kx, 1.4, kz),
          new THREE.Matrix4().makeScale(1, (ky - 1.4) / 4.8, 1),
        ),
      )
    }
  body.bake(m)
  // angled side armour, studs facing out
  const flip = (s) => new THREE.Matrix4().makeScale(s, 1, 1)
  for (const side of [1, -1]) {
    kit
      .part()
      .b(0, 0, 0, 5, 16, 1, G1)
      .b(1, 1, 2, 2, 3, 1, DG)
      .b(1, 1, 9, 3, 4, 1, G3)
      .b(3, 1, 6, 1, 2, 1, DG)
      .b(0, 1, 14, 2, 2, 1, G2)
      .bake(
        mul(
          m,
          flip(side),
          T(4.6, 14.2, -8),
          rotZ(Math.PI / 2 + 0.3),
          new THREE.Matrix4().makeScale(1, -1, 1),
        ),
      )
    kit
      .part()
      .b(0, 0, 0, 3, 16, 1, G3)
      .b(1, 1, 4, 1, 6, 1, DG)
      .bake(mul(m, flip(side), T(4.6, 14.2, -8), rotZ(-(Math.PI / 2 + 0.35))))
  }
}

/**
 * The snow base: `BASE.w` x `BASE.d` studs with stepped banks (bricks, slopes
 * and tiles), ice, a trench wall and a dish turret. Origin at its back-left corner.
 */
export function snowBase(kit, m, snow) {
  const { top: W, side: W1, base: W2, ice: ICE } = snow
  const DG = COL.dgrey
  const p = kit.part()
  p.b(0, 0, 0, BASE.w, BASE.d, 1, W2, 'low')
  // back banks, stepped, with a smooth cap
  p.b(0, 1, 0, 12, 3, 1, W1).b(1, 2, 0, 9, 3, 1, W1).b(2, 3, 0, 6, 2, 1, W)
  p.tile(2, 4, 0, 3, 2, W)
  p.b(23, 1, 0, 10, 3, 1, W1).b(25, 2, 0, 6, 2, 1, W).tile(26, 3, 0, 3, 2, W)
  // snowbanks along the front edge and the sides: tiles stepping up to slopes
  p.b(16, 1, 12, 13, 3, 2, W1, false)
    .tile(18, 3, 12, 9, 2, W)
    .tile(20, 4, 13, 5, 1, W)
  p.slope(16, 1, 15, 13, 1, 2, W1, 'pz').slope(14, 1, 12, 2, 3, 2, W1, 'px')
  p.slope(29, 1, 12, 1, 3, 2, W1, 'nx').slope(18, 3, 14, 9, 1, 1, W, 'pz')
  p.slope(0, 1, 3, 12, 1, 1, W1, 'pz').slope(23, 1, 3, 10, 1, 1, W1, 'pz')
  p.slope(12, 1, 0, 1, 3, 1, W1, 'px').slope(33, 1, 0, 1, 3, 1, W1, 'nx')
  p.tile(0, 1, 6, 2, 5, W).slope(2, 1, 6, 1, 5, 1, W1, 'px')
  p.b(0, 1, 12, 5, 4, 2, W1, false).tile(0, 3, 13, 3, 3, W)
  p.slope(5, 1, 12, 1, 4, 2, W1, 'px').slope(0, 4, 13, 3, 1, 1, W, 'pz')
  p.slope(3, 3, 13, 1, 3, 1, W, 'px')
  // ice and a trench wall
  p.b(1, 1, 12, 1, 2, 3, ICE).b(2, 1, 13, 1, 1, 6, ICE)
  p.b(35, 1, 1, 2, 2, 3, ICE)
    .b(35, 4, 2, 1, 1, 3, ICE)
    .b(11, 1, 14, 2, 1, 2, ICE)
  p.b(31, 1, 4, 1, 4, 3, W).b(31, 1, 8, 1, 4, 3, W).b(31, 4, 6, 1, 3, 1, W)
  // dish turret
  p.geo(
    new THREE.CylinderGeometry(1.3, 1.5, 1.0, 14),
    T(33.6, PLATE + 0.5, 14),
    G1,
  )
  p.geo(
    new THREE.CylinderGeometry(1.7, 0.7, 0.55, 16),
    T(33.6, PLATE + 1.3, 14),
    W,
  )
  p.geo(axle(0.2, 3.2, 8), mul(T(32.0, PLATE + 1.75, 14), rotZ(-0.2)), DG)
  p.bake(m)
}

/** A small wedge-shaped speeder, facing +z. */
export function speeder(kit, m) {
  const { white: W, orange: OR, lgrey: LG, dgrey: DG, glass: GL } = COL
  const p = kit.part()
  p.b(-3, 0, -3, 6, 3, 1, W).b(-2, 0, 0, 4, 2, 1, W).b(-1, 0, 2, 2, 2, 1, W)
  p.b(-2, 1, -3, 4, 2, 1, W).b(-1, 1, -1, 2, 2, 2, GL).b(-1, 2, -3, 2, 2, 1, LG)
  p.b(-3, 1, -1, 1, 1, 1, OR).b(2, 1, -1, 1, 1, 1, OR).b(-1, 1, 1, 2, 1, 1, OR)
  p.b(-3, 1, -3, 1, 2, 1, DG).b(2, 1, -3, 1, 2, 1, DG)
  for (const s of [-1, 1])
    p.geo(tube(0.18, 3.2, 8), tubeAt(s * 3.2, 0.2, -1, 2.2), DG)
  p.bake(m)
}

/** A clear stand: a foot and a rod `h` plates tall. */
export function clearStand(kit, m, h) {
  kit
    .part()
    .b(-1, 0, -1, 2, 2, 1, 0x9fd2ee)
    .b(-0.5, 1, -0.5, 1, 1, h, 0xb9e0f4, false)
    .bake(m)
}

/**
 * The brick-built Hoth scene for the bookcase top: an AT-AT (1.5x the
 * mockup's), a snow baseplate with stepped snowbanks, ice, two troopers, a
 * dish turret and a snowspeeder on a clear stand. One merged mesh, one draw
 * call, glossy ABS, no logos; nothing is pickable and nothing moves.
 *
 * The group sits on the bookcase top at the mockup's placement: its x runs
 * along the shelf (room +z), its z toward the room (room -x). It leaves the
 * easel at the shelf's right-hand end clear.
 *
 * Returns `{ group, dispose, stats }`. Named children: `bricks` (the mesh).
 * `stats` is `{ triangles, studs, pieces }`.
 *
 * @param {{ theme?: 'dark'|'light', bookcase?: { z: number, topY: number, width: number, easelX: number } }} [options]
 */
export function buildHoth({ theme = 'dark', bookcase = BOOKCASE } = {}) {
  const track = createTracker()
  const snow = theme === 'light' ? SNOW.light : SNOW.dark
  const kit = createKit()
  const origin = new THREE.Matrix4()
  const at = (x, y, z, ...rest) =>
    rest.reduce((a, b) => a.multiply(b), origin.clone().multiply(T(x, y, z)))
  snowBase(kit, origin, snow)
  walker(kit, at(14, PLATE, 8, rotY(Math.PI / 2)))
  clearStand(kit, at(4.5, PLATE, 12), 16)
  speeder(
    kit,
    at(
      4.5,
      PLATE * 18 + 0.3,
      12,
      rotY(Math.PI / 2 - 0.35),
      rotZ(0.3),
      rotX(-0.18),
    ),
  )
  const cold = {
    legs: snow.side,
    torso: COL.tan,
    arms: COL.tan,
    hat: 'helmet',
    hatColor: snow.side,
  }
  figure(kit, at(34.4, PLATE, 5.4, rotY(-Math.PI / 2 + 0.2)), {
    ...cold,
    raise: 1.2,
  })
  figure(kit, at(34.2, PLATE, 9.4, rotY(-Math.PI / 2 - 0.25)), {
    ...cold,
    torso: snow.side,
    arms: snow.side,
    hatColor: COL.tan,
  })

  const mesh = new THREE.Mesh(
    track.geometry(kit.geometry()),
    brickMaterial(track, theme),
  )
  mesh.name = 'bricks'
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.scale.setScalar(STUD)

  const group = new THREE.Group()
  group.name = 'hoth'
  group.add(mesh)
  // Local x -> room +z, local z -> room -x, the base's back-left corner at the
  // bookcase's left end, just in front of the back panel.
  group.rotation.y = -Math.PI / 2
  // The base starts near the bookcase's left end, but is pulled left if the
  // easel (1.25 wide, centred on `easelX`) would otherwise be in its way.
  const leftEnd = bookcase.z - (bookcase.width + SIDE * 2) / 2 + LEFT_MARGIN
  const easelLeft = bookcase.z + bookcase.easelX - EASEL_W / 2 - EASEL_GAP
  group.position.set(
    RX - 0.16 - 0.1,
    bookcase.topY,
    Math.min(leftEnd, easelLeft - BASE.w * STUD),
  )
  inert(group)
  return { group, stats: kit.stats(), dispose: () => track.dispose() }
}
