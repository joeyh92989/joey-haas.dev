import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import {
  COL,
  RX as rotX,
  brickMaterial,
  createKit,
  figure,
  inert,
  loose,
  place,
} from './bricks.js'
import { createTracker, makeCanvas, rng } from './tracker.js'

/** Height of the rug's top surface, and the size of one stud on the rug, in room units. */
export const RUG_Y = 0.09
export const RUG_STUD = 0.11

/** A half-built grey hull with its coloured inner bricks showing. `m` places its near-left corner. */
function hull(kit, m) {
  const {
    white: W,
    lgrey: LG,
    dgrey: DG,
    red: R,
    yellow: Y,
    blue: BL,
    green: G,
  } = COL
  const p = kit.part()
  p.b(0, 0, 0, 8, 8, 1, LG).b(0, 0, 8, 8, 8, 1, LG)
  p.b(0, 1, 0, 8, 2, 3, DG).b(0, 1, 2, 2, 6, 3, W).b(6, 1, 2, 2, 6, 3, W)
  p.b(2, 1, 2, 4, 2, 3, R).b(2, 1, 4, 2, 4, 3, Y).b(4, 1, 4, 2, 4, 3, BL)
  p.b(0, 1, 8, 2, 8, 3, W).b(6, 1, 8, 2, 4, 3, W).b(2, 1, 8, 4, 2, 3, G)
  p.b(0, 4, 0, 8, 2, 3, W).b(0, 4, 2, 2, 4, 3, W).b(6, 4, 2, 2, 4, 3, W)
  p.b(0, 4, 6, 2, 4, 1, LG)
  p.b(0, 7, 0, 4, 2, 1, DG)
  p.bake(m)
}

/** A finished armour panel lying flat, waiting to go on. */
function panel(kit, m) {
  const { white: W, lgrey: LG, dgrey: DG } = COL
  kit
    .part()
    .b(0, 0, 0, 5, 8, 1, LG)
    .b(1, 1, 1, 2, 3, 1, DG)
    .b(1, 1, 5, 3, 2, 1, W)
    .bake(m)
}

/** Loose bricks, mostly grey: [w, d, h, colour, x, z, yaw] on the rug. */
const BITS = [
  [2, 4, 3, COL.lgrey, 0.2, 7.5, 0.4],
  [2, 2, 3, COL.dgrey, -1.3, 7.9, 1.1],
  [1, 4, 3, COL.lgrey, -0.35, 6.75, -0.3],
  [2, 4, 1, COL.lgrey, 1.45, 7.35, 0.9],
  [1, 2, 3, COL.white, 1.9, 7.3, 0.2],
  [2, 2, 1, COL.dgrey, -1.7, 6.9, 0.6],
  [1, 1, 3, COL.orange, 1.05, 7.2, 0],
  [2, 6, 1, COL.dgrey, -0.75, 7.35, 1.3],
  [1, 2, 1, COL.red, 2.15, 6.45, 0.7],
  [2, 3, 3, COL.white, -1.9, 8.4, -0.6],
  [1, 1, 1, COL.lgrey, -1.2, 8.7, 0.3],
  [2, 2, 3, COL.blue, 2.85, 6.2, 0.5],
  [1, 3, 1, COL.lgrey, -0.9, 6.3, 0.15],
  [1, 1, 3, COL.lgrey, 1.75, 6.75, 0.8],
]

/** Paints one isometric brick drawing: a block `w` x `d` studs and `h` tall, no words. */
function drawBlock(g, cx, cy, w, d, h, fill) {
  const u = 9
  const pt = (x, y, z) => [
    cx + x * u - z * u,
    cy + x * u * 0.5 + z * u * 0.5 - y * u * 0.5,
  ]
  const shade = (k) =>
    '#' + new THREE.Color(fill).multiplyScalar(k).getHexString()
  const poly = (pts, c) => {
    g.fillStyle = c
    g.beginPath()
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
    g.closePath()
    g.fill()
    g.strokeStyle = 'rgba(20,24,40,.55)'
    g.lineWidth = 1
    g.stroke()
  }
  poly([pt(0, h, 0), pt(w, h, 0), pt(w, h, d), pt(0, h, d)], shade(1))
  poly([pt(w, h, 0), pt(w, h, d), pt(w, 0, d), pt(w, 0, 0)], shade(0.62))
  poly([pt(0, h, d), pt(w, h, d), pt(w, 0, d), pt(0, 0, d)], shade(0.8))
  g.fillStyle = shade(0.86)
  for (let i = 0; i < w; i++)
    for (let j = 0; j < d; j++) {
      const [x, y] = pt(i + 0.5, h, j + 0.5)
      g.beginPath()
      g.ellipse(x, y - 1.5, 3.6, 2, 0, 0, 7)
      g.fill()
      g.stroke()
    }
}

/** One step panel: the parts to pick, an arrow, and the build so far. Dots count the step. */
function drawStep(g, x, y, n) {
  g.fillStyle = '#f6f8fb'
  g.strokeStyle = '#8fa0b6'
  g.lineWidth = 2
  g.beginPath()
  g.roundRect(x, y, 86, 54, 8)
  g.fill()
  g.stroke()
  drawBlock(g, x + 26, y + 22, 2, 1, 1, n % 2 ? '#c4281b' : '#f3c01f')
  drawBlock(g, x + 62, y + 24, 1, 2, 1, '#a3a8ae')
  drawBlock(g, x + 120, y + 62, 4, 6, 1, '#a3a8ae')
  drawBlock(g, x + 120, y + 57, 4, 1, 2, '#545a63')
  if (n > 0) drawBlock(g, x + 111, y + 62, 1, 4, 2, '#f1f0ea')
  if (n > 1) drawBlock(g, x + 138, y + 75, 1, 4, 2, '#f1f0ea')
  if (n > 2) drawBlock(g, x + 120, y + 48, 4, 1, 2, '#c4281b')
  g.strokeStyle = '#27324a'
  g.lineWidth = 3
  g.beginPath()
  g.moveTo(x + 44, y + 64)
  g.lineTo(x + 70, y + 84)
  g.stroke()
  g.fillStyle = '#27324a'
  g.beginPath()
  g.moveTo(x + 76, y + 89)
  g.lineTo(x + 62, y + 86)
  g.lineTo(x + 70, y + 76)
  g.fill()
  for (let i = 0; i <= n; i++) {
    g.beginPath()
    g.arc(x + 10 + i * 10, y - 9, 3, 0, 7)
    g.fill()
  }
}

/** The booklet's two pages (512 x 360), painted when there is a 2D context. */
function pagesCanvas() {
  const { canvas, context: g } = makeCanvas(512, 360)
  if (!g) return canvas
  g.fillStyle = '#dfe6ee'
  g.fillRect(0, 0, 512, 360)
  g.fillStyle = '#c9d3df'
  g.fillRect(252, 0, 8, 360)
  drawStep(g, 22, 34, 0)
  drawStep(g, 22, 204, 1)
  drawStep(g, 280, 34, 2)
  drawStep(g, 280, 204, 3)
  return canvas
}

/** The open booklet as one geometry: two pages, tilted up a little at the spine. */
function bookletGeometry() {
  const pages = [-1, 1].map((side) => {
    const page = new THREE.PlaneGeometry(1.25, 1.76)
    const uv = page.attributes.uv
    for (let i = 0; i < uv.count; i++)
      uv.setX(i, uv.getX(i) * 0.5 + (side > 0 ? 0.5 : 0))
    page.rotateX(-Math.PI / 2)
    page.translate(side * 0.625, 0, 0)
    page.rotateZ(side * 0.09)
    return page
  })
  const merged = mergeGeometries(pages)
  for (const page of pages) page.dispose()
  return merged
}

/**
 * The build in progress on the rug near the N64: a half-built grey hull with
 * its coloured inner bricks showing, a finished panel, loose bricks (mostly
 * grey), one figure, and an open instruction booklet with abstract step
 * drawings and no text. Positions are the mockup's, in room units.
 *
 * Two draw calls: one merged brick mesh (`bricks`) and one for the booklet.
 * Nothing is pickable, nothing moves.
 *
 * Returns `{ group, dispose, stats }`. Named children: `bricks`, `booklet`.
 *
 * @param {{ theme?: 'dark'|'light' }} [options]
 */
export function buildRugBuild({ theme = 'dark' } = {}) {
  const track = createTracker()
  const kit = createKit()
  const P = RUG_STUD
  hull(kit, place(1.0, RUG_Y, 5.75, 0.35, P))
  panel(kit, place(2.55, RUG_Y, 7.05, -0.5, P))
  const random = rng(77)
  for (const [w, d, h, color, x, z, yaw] of BITS)
    loose(
      kit,
      place(
        x + (random() - 0.5) * 0.06,
        RUG_Y,
        z + (random() - 0.5) * 0.06,
        yaw,
        P,
      ),
      w,
      d,
      h,
      color,
    )
  // one brick resting on another, tipped
  loose(
    kit,
    place(0.2, RUG_Y + P * 1.2, 7.5, 1.2, P).multiply(rotX(0.32)),
    2,
    2,
    3,
    COL.dgrey,
  )
  figure(kit, place(2.3, RUG_Y, 5.4, 0.5, P), {
    legs: COL.dgrey,
    torso: COL.lgrey,
    hat: 'helmet',
    hatColor: COL.black,
  })

  const bricks = new THREE.Mesh(
    track.geometry(kit.geometry()),
    brickMaterial(track, theme),
  )
  bricks.name = 'bricks'
  bricks.castShadow = true
  bricks.receiveShadow = true

  const booklet = new THREE.Mesh(
    track.geometry(bookletGeometry()),
    track.material(
      new THREE.MeshStandardMaterial({
        map: track.canvasTexture(pagesCanvas()),
        roughness: 0.55,
        side: THREE.DoubleSide,
      }),
    ),
  )
  booklet.name = 'booklet'
  booklet.receiveShadow = true
  booklet.position.set(-0.75, RUG_Y + 0.012, 5.35)
  booklet.rotation.y = 0.5

  const group = new THREE.Group()
  group.name = 'rugBuild'
  group.add(bricks, booklet)
  inert(group)
  return { group, stats: kit.stats(), dispose: () => track.dispose() }
}
