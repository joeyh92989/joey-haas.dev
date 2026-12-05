import * as THREE from 'three'
import { createKit, inert, xf, xfs } from './buildProps.js'
import { createTracker, makeCanvas } from './tracker.js'

/** Where the console sits on the rug, and the controller in front of it (the mockup's). */
export const N64_AT = { x: 4.55, z: 5.9, ry: -0.5 }
export const PAD_AT = { x: 0.25, z: 8.7, ry: -0.85 }

const LABEL = { w: 184, h: 90 }

const BODY = { color: 0x4b4a53, rough: 0.75 }
const BODY2 = { color: 0x55545e, rough: 0.75 }
const DEEP = { color: 0x1c1b20, rough: 0.75 }
const GREY = { color: 0xb9bcc6, rough: 0.55 }
const DARK = { color: 0x2c2b31, rough: 0.55 }
const MID = { color: 0x8d9099, rough: 0.55 }

/** A side profile (z, y) swept across `width`, with rounded ends. */
function sweep(shape, width, bevel) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2,
    bevelEnabled: true,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelThickness: bevel,
    bevelSegments: 2,
    curveSegments: 6,
  })
  g.rotateY(-Math.PI / 2).translate(width / 2 - bevel, 0, 0)
  return g
}

function consoleShapes() {
  const low = new THREE.Shape()
  low.moveTo(-0.84, 0.05)
  low.lineTo(0.8, 0.05)
  low.quadraticCurveTo(0.87, 0.05, 0.87, 0.13)
  low.lineTo(0.87, 0.3)
  low.quadraticCurveTo(0.87, 0.385, 0.76, 0.39)
  low.lineTo(0.3, 0.455)
  low.lineTo(-0.78, 0.47)
  low.quadraticCurveTo(-0.87, 0.47, -0.87, 0.38)
  low.lineTo(-0.87, 0.13)
  low.quadraticCurveTo(-0.87, 0.05, -0.84, 0.05)
  const hump = new THREE.Shape()
  hump.moveTo(0.42, 0.36)
  hump.bezierCurveTo(0.24, 0.44, 0.16, 0.72, -0.04, 0.73)
  hump.lineTo(-0.72, 0.735)
  hump.quadraticCurveTo(-0.86, 0.735, -0.86, 0.6)
  hump.lineTo(-0.86, 0.36)
  hump.lineTo(0.42, 0.36)
  return { low, hump }
}

function padShape() {
  const s = new THREE.Shape()
  s.moveTo(-0.5, 0.42)
  s.lineTo(0.5, 0.42)
  s.bezierCurveTo(0.8, 0.42, 0.88, 0.15, 0.86, -0.1)
  s.bezierCurveTo(0.86, -0.5, 0.78, -0.86, 0.63, -0.86)
  s.bezierCurveTo(0.47, -0.86, 0.43, -0.5, 0.34, -0.3)
  s.quadraticCurveTo(0.25, -0.2, 0.18, -0.3)
  s.bezierCurveTo(0.17, -0.6, 0.15, -1.02, 0, -1.02)
  s.bezierCurveTo(-0.15, -1.02, -0.17, -0.6, -0.18, -0.3)
  s.quadraticCurveTo(-0.25, -0.2, -0.34, -0.3)
  s.bezierCurveTo(-0.43, -0.5, -0.47, -0.86, -0.63, -0.86)
  s.bezierCurveTo(-0.78, -0.86, -0.86, -0.5, -0.86, -0.1)
  s.bezierCurveTo(-0.88, 0.15, -0.8, 0.42, -0.5, 0.42)
  return s
}

/**
 * The cartridge, to real proportions (11.6 x 7.5 x 1.8 cm, 1 unit = 10 cm; the
 * mockup's `cart.js`): the top edge is one arc across the whole width, the
 * front plate has a hole that is the label well, and the bottom steps in to a
 * narrower tongue with the connector edge.
 */
const CART = {
  w: 1.16,
  h: 0.75,
  t: 0.18,
  shoulder: 0.66, // the top edge's height at the sides; the crown is at `h`
  tongueW: 1.0,
  tongueH: 0.1,
  stepH: 0.15,
  plate: 0.03, // the front plate's thickness = the label well's depth
  well: { x: 0.44, y0: 0.25, inset: 0.07 },
}

/** Points along a circular arc from +x to -x (ends included). */
function cartArc({ r, cy }, x, n) {
  const pts = []
  for (let i = 0; i <= n; i++) {
    const px = x - (2 * x * i) / n
    pts.push([px, cy + Math.sqrt(r * r - px * px)])
  }
  return pts
}

/** The cartridge's outline and its label well, as [x, y] points. */
function cartOutlines() {
  const hw = CART.w / 2
  const tw = CART.tongueW / 2
  const s = CART.h - CART.shoulder
  const r = (hw * hw + s * s) / (2 * s)
  const top = { r, cy: CART.h - r }
  const body = [
    [-tw, 0],
    [tw, 0],
    [tw, CART.tongueH],
    [hw, CART.stepH],
    ...cartArc(top, hw, 10),
    [-hw, CART.stepH],
    [-tw, CART.tongueH],
  ]
  const wx = CART.well.x
  const well = [
    [-wx, CART.well.y0],
    [wx, CART.well.y0],
    ...cartArc({ r: r - CART.well.inset, cy: top.cy }, wx, 6),
  ]
  return { body, well }
}

const shapeOf = (pts) =>
  new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)))

/** Paints the plain label shown before (or without) a cover: dark blue with two original bars. */
function paintBlankLabel(context) {
  context.fillStyle = '#20264f'
  context.fillRect(0, 0, LABEL.w, LABEL.h)
  context.fillStyle = '#c8323a'
  context.fillRect(0, 0, LABEL.w, 14)
  context.fillStyle = '#e8c04a'
  context.fillRect(0, LABEL.h - 10, LABEL.w, 10)
}

/**
 * Paints a cover onto the cartridge label. A landscape cover fills the label,
 * top-biased. A portrait one would crop to a thin strip, so it is drawn whole
 * and centred over a darkened, blurred copy of itself (the show view's trick:
 * a tiny copy scaled up). A thin black border goes on last.
 *
 * @param {CanvasRenderingContext2D} context
 * @param {{ width: number, height: number } | null} image
 */
export function paintCartLabel(context, image) {
  context.fillStyle = '#20264f'
  context.fillRect(0, 0, LABEL.w, LABEL.h)
  if (!image) return paintBlankLabel(context)
  const aspect = image.width / image.height
  if (aspect >= 1.5) {
    const sc = Math.max(LABEL.w / image.width, LABEL.h / image.height)
    context.drawImage(
      image,
      (LABEL.w - image.width * sc) / 2,
      (LABEL.h - image.height * sc) * 0.3,
      image.width * sc,
      image.height * sc,
    )
  } else {
    const { canvas: tiny, context: tg } = makeCanvas(16, 8)
    if (tg) {
      tg.drawImage(
        image,
        0,
        image.height * 0.2,
        image.width,
        image.height * 0.5,
        0,
        0,
        16,
        8,
      )
      context.imageSmoothingQuality = 'high'
      context.drawImage(tiny, -8, -4, LABEL.w + 16, LABEL.h + 8)
      context.fillStyle = 'rgba(16,12,40,.45)'
      context.fillRect(0, 0, LABEL.w, LABEL.h)
    }
    const ch = LABEL.h - 8
    const cw = Math.min(LABEL.w - 8, ch * aspect)
    context.drawImage(image, (LABEL.w - cw) / 2, 4, cw, ch)
  }
  context.strokeStyle = '#111'
  context.lineWidth = 3
  context.strokeRect(1.5, 1.5, LABEL.w - 3, LABEL.h - 3)
}

/**
 * The N64 on the rug, ported from the mockup's round-2 model (real proportions,
 * 26 x 19 x 7.3 cm): a low front deck that slopes to four ports, a rounded hump
 * over the rear half with the cartridge slot, power and reset sliders, the
 * expansion lid; the cartridge (11.6 x 7.5 cm, shoulders, grip ridges, a
 * label); the three-prong controller with coloured buttons; and its cable into
 * port one. No logos or wordmarks anywhere.
 *
 * Each part is merged into one mesh (vertex colours), so the whole set is five
 * draw calls (console, cartridge body, label, controller, cable) and a light.
 * Nothing here is a pick target.
 *
 * Returns `{ group, setLabel, dispose }`. `setLabel(image)` paints a cover (an
 * `HTMLImageElement` or canvas) onto the cartridge's label; `null` restores the
 * plain label. Named children: `console`, `cartridge`, `controller`, `cable`.
 */
export function buildN64() {
  const track = createTracker()
  const group = new THREE.Group()
  group.name = 'n64'
  const named = (name) => {
    const g = new THREE.Group()
    g.name = name
    group.add(g)
    return g
  }
  const consoleM = xf(N64_AT.x, 0, N64_AT.z, 0, N64_AT.ry, 0)
  const padM = xf(PAD_AT.x, 0, PAD_AT.z, 0, PAD_AT.ry, 0)

  // console
  {
    const body = named('console')
    body.position.set(N64_AT.x, 0, N64_AT.z)
    body.rotation.y = N64_AT.ry
    const kit = createKit(track)
    const { low, hump } = consoleShapes()
    kit.add(sweep(low, 2.6, 0.08), BODY)
    kit.add(sweep(hump, 2.3, 0.13), BODY)
    // the two rounded feet under the front corners
    for (const sx of [-1, 1]) {
      kit.cyl(0.47, 0.5, 0.3, BODY, 24, xfs(sx * 0.84, 0.19, 0.64, 1, 1, 0.82))
    }
    // front: a recessed band with four ports
    kit.rbox(2.26, 0.2, 0.05, DEEP, 0.02, xf(0, 0.2, 0.93))
    for (const x of [-0.84, -0.28, 0.28, 0.84]) {
      kit.rbox(0.4, 0.165, 0.05, BODY2, 0.03, xf(x, 0.2, 0.945))
      kit.rbox(0.27, 0.085, 0.03, DEEP, 0.02, xf(x, 0.205, 0.965))
    }
    // top of the hump: the slot with its rim, and a slider in a track either side
    kit.rbox(1.44, 0.03, 0.34, BODY2, 0.012, xf(0, 0.735, -0.46))
    kit.rbox(1.3, 0.035, 0.22, DEEP, 0.01, xf(0, 0.74, -0.46))
    for (const sx of [-1, 1]) {
      kit.rbox(0.46, 0.02, 0.19, DEEP, 0.008, xf(sx * 0.62, 0.733, -0.12))
      kit.rbox(
        0.19,
        0.06,
        0.15,
        BODY2,
        0.02,
        xf(sx * 0.62 + (sx < 0 ? -0.1 : 0.02), 0.752, -0.12),
      )
    }
    // the expansion lid on the sloping deck, with three grooves
    kit.within(xf(0, 0.432, 0.56, 0.14), () => {
      kit.rbox(0.98, 0.02, 0.36, BODY2, 0.008)
      for (let i = 0; i < 3; i++) {
        kit.rbox(0.7, 0.012, 0.022, DEEP, 0.004, xf(0, 0.012, -0.09 + i * 0.09))
      }
    })
    kit.build(body)
    const led = inert(
      new THREE.Mesh(
        track.geometry(new THREE.SphereGeometry(0.032, 8, 6)),
        track.material(
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(4.5, 0.25, 0.2),
            toneMapped: false,
          }),
        ),
      ),
    )
    led.name = 'powerLight'
    led.position.set(0, 0.345, 0.925)
    body.add(led)
  }

  // cartridge: about two thirds shows above the slot
  const { canvas: labelCanvas, context: labelContext } = makeCanvas(
    LABEL.w,
    LABEL.h,
  )
  const labelTexture = track.canvasTexture(labelCanvas)
  if (labelContext) paintBlankLabel(labelContext)
  {
    const cart = named('cartridge')
    const at = new THREE.Vector3(0, 0.48, -0.46).applyMatrix4(consoleM)
    cart.position.copy(at)
    cart.rotation.y = N64_AT.ry
    const kit = createKit(track)
    const { body: outline, well } = cartOutlines()
    const zBack = -CART.t / 2
    const zFront = CART.t / 2
    const zSeam = zFront - CART.plate
    // back shell: a small bevel, so the seam with the front plate shows as a
    // line round the cartridge
    const bevel = 0.012
    const shell = new THREE.ExtrudeGeometry(shapeOf(outline), {
      depth: zSeam - zBack - bevel * 2,
      bevelEnabled: true,
      bevelSize: bevel,
      bevelOffset: -bevel,
      bevelThickness: bevel,
      bevelSegments: 1,
      curveSegments: 1,
    })
    shell.translate(0, 0, zBack + bevel)
    const CART_GREY = { color: 0x9d9fa8, rough: 0.55 }
    kit.add(shell, CART_GREY)
    // front plate, with the label well cut through it
    const plateShape = shapeOf(outline)
    plateShape.holes.push(
      new THREE.Path(well.map(([x, y]) => new THREE.Vector2(x, y))),
    )
    kit.add(
      new THREE.ExtrudeGeometry(plateShape, {
        depth: CART.plate,
        bevelEnabled: false,
        curveSegments: 1,
      }).translate(0, 0, zSeam),
      CART_GREY,
    )
    // grip ridges on the upper sides: beside the label on the front, wider on the back
    const RIDGE = { color: 0x82848d, rough: 0.55 }
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        const y = 0.34 + i * 0.062
        kit.add(
          new THREE.BoxGeometry(0.095, 0.026, 0.012),
          RIDGE,
          xf(sx * 0.515, y, zFront + 0.005),
        )
        if (i % 2 === 0) {
          kit.add(
            new THREE.BoxGeometry(0.2, 0.026, 0.012),
            RIDGE,
            xf(sx * 0.45, y + 0.031, zBack - 0.005),
          )
        }
      }
    }
    // the connector edge: a dark slot in the underside of the tongue, gold contacts in it
    kit.add(
      new THREE.BoxGeometry(CART.tongueW - 0.1, 0.03, CART.t - 0.07),
      DEEP,
      xf(0, 0.005, 0),
    )
    kit.add(
      new THREE.PlaneGeometry(CART.tongueW - 0.22, 0.03).rotateX(Math.PI / 2),
      { color: 0xc9a23c, rough: 0.35 },
      xf(0, -0.011, 0),
    )
    kit.build(cart)
    // the label, cut to the well and lying on its floor
    const labelGeo = track.geometry(new THREE.ShapeGeometry(shapeOf(well)))
    const lp = labelGeo.attributes.position
    const lu = labelGeo.attributes.uv
    const lx = CART.well.x
    const ly0 = CART.well.y0
    const ly1 = Math.max(...well.map((p) => p[1]))
    for (let i = 0; i < lp.count; i++) {
      lu.setXY(
        i,
        (lp.getX(i) + lx) / (2 * lx),
        (lp.getY(i) - ly0) / (ly1 - ly0),
      )
    }
    const label = inert(
      new THREE.Mesh(
        labelGeo,
        track.material(
          new THREE.MeshStandardMaterial({
            map: labelTexture,
            roughness: 0.45,
          }),
        ),
      ),
    )
    label.name = 'label'
    label.position.set(0, 0, zSeam + 0.003)
    cart.add(label)
  }

  // controller
  {
    const pad = named('controller')
    pad.position.set(PAD_AT.x, 0, PAD_AT.z)
    pad.rotation.y = PAD_AT.ry
    const kit = createKit(track)
    const shell = new THREE.ExtrudeGeometry(padShape(), {
      depth: 0.2,
      bevelEnabled: true,
      bevelSize: 0.06,
      bevelThickness: 0.07,
      bevelSegments: 2,
      curveSegments: 8,
    }).rotateX(-Math.PI / 2)
    kit.add(shell, GREY, xf(0, 0.08, 0))
    // the grips swell toward their ends
    for (const [x, z, len] of [
      [-0.63, 0.6, 0.3],
      [0, 0.72, 0.34],
      [0.63, 0.6, 0.3],
    ]) {
      kit.ball(1, GREY, 14, xfs(x, 0.2, z, 0.15, 0.13, len))
    }
    const top = 0.36
    // centre prong: the stick in its eight-sided gate
    kit.cyl(0.125, 0.135, 0.05, MID, 8, xf(0, top, 0.36))
    kit.cyl(0.09, 0.1, 0.06, DARK, 12, xf(0, top + 0.01, 0.36))
    kit.cyl(0.03, 0.035, 0.15, MID, 8, xf(0, top + 0.09, 0.36))
    kit.cyl(0.065, 0.055, 0.035, MID, 12, xf(0, top + 0.17, 0.36))
    kit.cyl(
      0.055,
      0.055,
      0.05,
      { color: 0xe23a2e, rough: 0.55 },
      12,
      xf(0, top, -0.06),
    )
    // left prong: the d-pad
    kit.rbox(0.3, 0.06, 0.1, DARK, 0.02, xf(-0.56, top, -0.02))
    kit.rbox(0.1, 0.06, 0.3, DARK, 0.02, xf(-0.56, top, -0.02))
    // right prong: B (green) left of A (blue), four yellow C buttons in a cross above
    kit.cyl(
      0.075,
      0.075,
      0.06,
      { color: 0x2f6fe0, rough: 0.55 },
      12,
      xf(0.5, top, 0.13),
    )
    kit.cyl(
      0.075,
      0.075,
      0.06,
      { color: 0x2fa85a, rough: 0.55 },
      12,
      xf(0.37, top, 0),
    )
    for (const [dx, dz] of [
      [0, -0.095],
      [0.095, 0],
      [-0.095, 0],
      [0, 0.095],
    ]) {
      kit.cyl(
        0.043,
        0.043,
        0.06,
        { color: 0xf0c530, rough: 0.55 },
        10,
        xf(0.64 + dx, top, -0.15 + dz),
      )
    }
    // shoulder buttons
    for (const sx of [-1, 1]) {
      kit.rbox(
        0.34,
        0.1,
        0.1,
        MID,
        0.04,
        xf(sx * 0.56, 0.22, -0.44, 0, sx * -0.25, 0),
      )
    }
    kit.build(pad)
  }

  // cable: out of the back of the pad, two lazy loops on the carpet, into port one
  {
    const cable = named('cable')
    const world = (m, x, y, z) =>
      new THREE.Vector3(x, y, z).applyMatrix4(m).toArray()
    const start = world(padM, 0, 0.2, -0.46)
    const lead = world(padM, 0, 0.07, -0.95)
    const port = world(consoleM, -0.84, 0.2, 0.99)
    const nose = world(consoleM, -0.84, 0.16, 1.3)
    const run = world(consoleM, -0.95, 0.06, 1.75)
    const pts = [start, lead]
    const loop = (cx, cz, rad, a0, a1, n) => {
      for (let i = 0; i <= n; i++) {
        const a = a0 + (a1 - a0) * (i / n)
        pts.push([
          cx + Math.cos(a) * rad,
          0.06 + (i % 2) * 0.012,
          cz + Math.sin(a) * rad * 0.8,
        ])
      }
    }
    loop(2.05, 8.5, 0.95, Math.PI * 1.1, Math.PI * 3.2, 12)
    loop(3.2, 7.85, 0.6, Math.PI * 1.0, Math.PI * 2.75, 10)
    pts.push(run, nose, port)
    const curve = new THREE.CatmullRomCurve3(
      pts.map((p) => new THREE.Vector3(...p)),
      false,
      'centripetal',
    )
    const kit = createKit(track)
    kit.add(new THREE.TubeGeometry(curve, pts.length * 8, 0.036, 5), {
      color: 0x34333a,
      rough: 0.55,
    })
    const plugAt = world(consoleM, -0.84, 0.2, 1.05)
    kit.rbox(
      0.3,
      0.12,
      0.16,
      { color: 0x5a5961, rough: 0.55 },
      0.03,
      xf(...plugAt, 0, N64_AT.ry, 0),
    )
    kit.build(cable)
  }

  return {
    group,
    setLabel(image) {
      if (!labelContext) return
      paintCartLabel(labelContext, image)
      labelTexture.needsUpdate = true
    },
    dispose: () => track.dispose(),
  }
}
