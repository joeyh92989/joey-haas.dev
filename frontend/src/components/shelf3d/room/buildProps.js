import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { lampDefault, lampLevels, setBulbColor } from './lighting.js'
import { createTracker, makeCanvas } from './tracker.js'

/**
 * The TV stand (the mockup's `STAND`). `x` and `z0` equal `TV_STAND_AT` in
 * `buildShell.js`; they are repeated here so this file does not import the
 * shell (a test pins the two together).
 */
export const STAND = {
  x: 2.9,
  z0: 0.3,
  w: 9.2,
  d: 3.7,
  h: 4.5,
  t: 0.24,
  mid: 2.25,
}

/** The CRT's screen: its size and where it sits (tube centre, in the CRT group's frame). */
const CRT = { W: 5.0, H: 4.25, sw: 3.95, sh: 3.02, sy: 0.32, screenZ: 1.08 }
const CRT_AT = { x: STAND.x + 1.1, z: STAND.z0 + 2.2, ry: -0.34 }

/**
 * The CRT screen's pose in room units: the centre of the glass, its yaw, and
 * its width and height. `CrtScreen` mounts the interactive screen here.
 */
export function crtScreenPose() {
  const at = new THREE.Vector3(0, CRT.H / 2 + 0.12 + CRT.sy, CRT.screenZ)
  at.applyEuler(new THREE.Euler(0, CRT_AT.ry, 0)).add(
    new THREE.Vector3(CRT_AT.x, STAND.h, CRT_AT.z),
  )
  return {
    position: at.toArray(),
    rotationY: CRT_AT.ry,
    width: CRT.sw,
    height: CRT.sh,
  }
}

const IDENTITY = new THREE.Matrix4()
const EULER = new THREE.Euler()
const QUAT = new THREE.Quaternion()
const POS = new THREE.Vector3()
const SCALE = new THREE.Vector3()

/**
 * A transform from position, XYZ Euler rotation and scale, as a three
 * `Object3D` would compose them (the mockup's `put` plus `rotation.set`).
 */
export function xf(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) {
  return new THREE.Matrix4().compose(
    POS.set(x, y, z),
    QUAT.setFromEuler(EULER.set(rx, ry, rz)),
    SCALE.set(s, s, s),
  )
}

/** The scale-only variant: a squashed sphere or cylinder (the mockup's `.scale.set`). */
export function xfs(x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) {
  return new THREE.Matrix4().compose(
    POS.set(x, y, z),
    QUAT.setFromEuler(EULER.set(rx, ry, rz)),
    SCALE.set(sx, sy, sz),
  )
}

/**
 * Collects static geometry and merges it per material when built, so a prop
 * with hundreds of small meshes costs a handful of draw calls. Colours are
 * baked into vertex colours, so one material serves every colour at a given
 * roughness and clearcoat; only `rough` and `coat` split the draw calls.
 *
 * Every mesh it builds casts and receives shadows and has a no-op `raycast`:
 * the room's props are never pick targets. Everything it creates goes through
 * the tracker, so the builder's `dispose()` frees it.
 *
 * @param {ReturnType<typeof createTracker>} track
 */
export function createKit(track) {
  /** @type {Map<string, { material: THREE.Material, geometries: THREE.BufferGeometry[] }>} */
  const buckets = new Map()
  const base = new THREE.Matrix4()
  const world = new THREE.Matrix4()
  const color = new THREE.Color()

  function bucketFor({ rough = 0.75, coat = 0 }) {
    const key = `${rough}|${coat}`
    let bucket = buckets.get(key)
    if (!bucket) {
      const params = { vertexColors: true, roughness: rough }
      const material = coat
        ? new THREE.MeshPhysicalMaterial({
            ...params,
            clearcoat: coat,
            clearcoatRoughness: 0.15,
          })
        : new THREE.MeshStandardMaterial(params)
      bucket = { material: track.material(material), geometries: [] }
      buckets.set(key, bucket)
    }
    return bucket
  }

  const kit = {
    /**
     * Adds a geometry (the kit takes it over) in `hex`, at `matrix` inside the
     * current `within` frame.
     *
     * @param {THREE.BufferGeometry} geometry
     * @param {{ color: number, rough?: number, coat?: number }} spec
     * @param {THREE.Matrix4} [matrix]
     */
    add(geometry, spec, matrix = IDENTITY) {
      const flat = geometry.index ? geometry.toNonIndexed() : geometry
      if (flat !== geometry) geometry.dispose()
      for (const name of Object.keys(flat.attributes)) {
        if (name !== 'position' && name !== 'normal' && name !== 'uv') {
          flat.deleteAttribute(name)
        }
      }
      flat.clearGroups()
      flat.applyMatrix4(world.multiplyMatrices(base, matrix))
      color.set(spec.color)
      const count = flat.attributes.position.count
      const colors = new Float32Array(count * 3)
      for (let i = 0; i < count; i++) color.toArray(colors, i * 3)
      flat.setAttribute('color', new THREE.BufferAttribute(colors, 3))
      bucketFor(spec).geometries.push(flat)
      return kit
    },
    /** Runs `fn` with `matrix` applied to everything it adds (like a parent group). */
    within(matrix, fn) {
      const saved = base.clone()
      base.multiply(matrix)
      fn()
      base.copy(saved)
    },
    /** A rounded box (a plain box where the rounding would be invisible). */
    rbox(w, h, d, spec, r = 0.05, matrix) {
      const radius = Math.min(r, w / 2.01, h / 2.01, d / 2.01)
      const geometry =
        radius < 0.02
          ? new THREE.BoxGeometry(w, h, d)
          : new RoundedBoxGeometry(w, h, d, radius >= 0.1 ? 2 : 1, radius)
      return kit.add(geometry, spec, matrix)
    },
    cyl(rt, rb, h, spec, seg = 20, matrix) {
      return kit.add(new THREE.CylinderGeometry(rt, rb, h, seg), spec, matrix)
    },
    ball(r, spec, seg = 20, matrix) {
      return kit.add(
        new THREE.SphereGeometry(r, seg, Math.round(seg * 0.7)),
        spec,
        matrix,
      )
    },
    /**
     * Merges what was added into one mesh per material, adds them to `group`
     * and returns the meshes. The kit is empty afterwards.
     *
     * @param {THREE.Object3D} group
     */
    build(group) {
      const meshes = []
      for (const { material, geometries } of buckets.values()) {
        if (geometries.length === 0) continue
        const merged = mergeGeometries(geometries)
        for (const g of geometries) g.dispose()
        const mesh = new THREE.Mesh(track.geometry(merged), material)
        mesh.castShadow = mesh.receiveShadow = true
        mesh.raycast = () => {}
        group.add(mesh)
        meshes.push(mesh)
      }
      buckets.clear()
      return meshes
    },
  }
  return kit
}

/** A mesh that is drawn but never hit by the pointer. */
export function inert(mesh) {
  mesh.raycast = () => {}
  return mesh
}

/**
 * Soft dark patches under things (the cheap stand-in for ambient occlusion),
 * merged into one transparent mesh. Each blob is `[x, z, w, d, y, strength]`.
 */
function buildBlobs(track, blobs) {
  const { canvas, context } = makeCanvas(128, 128)
  if (context) {
    const grad = context.createRadialGradient(64, 64, 0, 64, 64, 64)
    grad.addColorStop(0, 'rgba(255,255,255,1)')
    grad.addColorStop(0.45, 'rgba(255,255,255,.6)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    context.fillStyle = grad
    context.fillRect(0, 0, 128, 128)
  }
  const material = track.material(
    new THREE.MeshBasicMaterial({
      map: track.canvasTexture(canvas, { srgb: false }),
      color: 0x0a0624,
      transparent: true,
      depthWrite: false,
      opacity: 0.625,
      vertexColors: true,
    }),
  )
  const geometries = blobs.map(([x, z, w, d, y, strength]) => {
    const g = new THREE.PlaneGeometry(w, d)
    g.rotateX(-Math.PI / 2)
    g.translate(x, y, z)
    const n = g.attributes.position.count
    const colors = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) colors.set([1, 1, 1, strength / 1.25], i * 4)
    g.setAttribute('color', new THREE.BufferAttribute(colors, 4))
    return g
  })
  const merged = mergeGeometries(geometries)
  for (const g of geometries) g.dispose()
  const mesh = inert(new THREE.Mesh(track.geometry(merged), material))
  mesh.name = 'contactShadows'
  mesh.renderOrder = 1
  return { mesh, material }
}

/** Paints the dusk poster (a sun over layered hills) onto a 256 x 340 canvas. */
function paintDusk(canvas) {
  const g = canvas.getContext('2d')
  if (!g) return
  const sky = g.createLinearGradient(0, 0, 0, 340)
  sky.addColorStop(0, '#2c2a6e')
  sky.addColorStop(0.55, '#c9698a')
  sky.addColorStop(1, '#ffb27a')
  g.fillStyle = sky
  g.fillRect(0, 0, 256, 340)
  g.fillStyle = '#ffe1a6'
  g.beginPath()
  g.arc(128, 178, 54, 0, 7)
  g.fill()
  ;['#5a3f8f', '#3d2f77', '#241f52'].forEach((col, i) => {
    g.fillStyle = col
    g.beginPath()
    g.moveTo(0, 340)
    for (let x = 0; x <= 256; x += 8) {
      g.lineTo(
        x,
        214 + i * 34 + Math.sin(x / (30 + i * 9) + i * 2) * (20 - i * 5),
      )
    }
    g.lineTo(256, 340)
    g.fill()
  })
}

/** Paints the wide print (blocks and an arc) onto a 384 x 200 canvas. */
function paintBlocks(canvas) {
  const q = canvas.getContext('2d')
  if (!q) return
  q.fillStyle = '#efe6d4'
  q.fillRect(0, 0, 384, 200)
  q.fillStyle = '#e2674a'
  q.beginPath()
  q.arc(120, 200, 100, Math.PI, 0)
  q.fill()
  q.fillStyle = '#2b3a8c'
  q.fillRect(212, 36, 112, 164)
  q.fillStyle = '#f2b84b'
  q.beginPath()
  q.arc(268, 96, 40, 0, 7)
  q.fill()
  q.fillStyle = '#2aa59a'
  q.fillRect(40, 30, 130, 14)
}

const WOOD = { color: 0xd08f45, rough: 0.55 }
const WHITE = { color: 0xdddbec, rough: 0.55 }

/** Smooth profile -> lathe geometry. */
function lathe(profile, segments) {
  return new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  )
}

/**
 * The room's decorative props, ported from the mockup's `room.js`: the TV
 * stand with the loose cases lying on its shelf, the CRT's body, the side
 * table with its lamp and a paperback, the beanbag, two framed prints with
 * original abstract art, the outlet's two plugs and the cables to the wall, and
 * the soft contact shadows under all of it. Positions are the mockup's.
 *
 * Nothing here is a pick target (`raycast` is a no-op everywhere) and nothing
 * takes focus. The CRT's screen is not built here: `CrtScreen` mounts it at
 * `crtScreenPose()` so it can take clicks. The N64 and the Switch dock are in
 * `buildN64.js` and `buildSwitchDock.js`.
 *
 * Returns `{ group, setTheme, dispose }`. `setTheme(theme)` sets the lamp shade's
 * and bulb's glow and the contact shadows' strength from a `THEMES` entry (the
 * builder calls it once for `theme`, so a flip needs no rebuild).
 * `dispose()` frees every geometry, material and texture the builder created.
 * Named children: `tvStand`, `looseCases`, `crt`, `sideTable`, `lamp`,
 * `beanbag`, `print`, `printWide`, `cables`, `contactShadows`.
 *
 * @param {import('./lighting.js').THEMES['dark']} theme
 */
export function buildProps(theme) {
  const track = createTracker()
  const group = new THREE.Group()
  group.name = 'props'
  const named = (name, parent = group) => {
    const g = new THREE.Group()
    g.name = name
    parent.add(g)
    return g
  }

  // TV stand: a top, a middle shelf and two sides.
  {
    const stand = named('tvStand')
    stand.position.set(STAND.x, 0, STAND.z0)
    const kit = createKit(track)
    const { w, d, h, t, mid } = STAND
    kit.rbox(w, t, d, WHITE, 0.05, xf(0, h - t / 2, d / 2))
    kit.rbox(w - t * 2, t * 0.8, d - 0.1, WHITE, 0.05, xf(0, mid, d / 2 - 0.05))
    for (const s of [-1, 1]) {
      kit.rbox(
        t,
        h - t,
        d,
        WHITE,
        0.05,
        xf(s * (w / 2 - t / 2), (h - t) / 2, d / 2),
      )
    }
    kit.build(stand)

    // four slim cases lie on the middle shelf, covers up: dark, a red band, an art panel
    const cases = named('looseCases')
    cases.position.set(STAND.x, 0, STAND.z0)
    const ck = createKit(track)
    const palette = [0x2a2a38, 0x3a2a44, 0x23323f, 0x40313a]
    const art = [0xc8323a, 0x3d8fd1, 0xe0a63a, 0x4fa36a]
    const T = 0.11
    const spots = [
      [-2.6 - 0.04, 1.05, -0.25],
      [-2.6 + 0.03, 1.05, -0.1],
      [1.3 + 0.02, 1.05, 0.5],
      [1.3 - 0.04, 1.05, 0.62],
    ]
    spots.forEach(([x, depth, yaw], i) => {
      const second = i >= 2
      const k = second ? i - 2 : i
      const y = mid + t * 0.4 + 0.004 + (k + 0.5) * (T + 0.003)
      const z = d - depth / 2 - 0.3
      ck.within(xf(x, y, z, 0, yaw, 0), () => {
        ck.rbox(1.72, T, depth, { color: palette[i], rough: 0.5 }, 0.02)
        ck.rbox(
          1.5,
          0.012,
          depth * 0.82,
          { color: art[i], rough: 0.5 },
          0.005,
          xf(0.06, T / 2 + 0.004, 0),
        )
        ck.rbox(
          0.18,
          0.016,
          depth * 0.96,
          { color: 0xc8323a, rough: 0.5 },
          0.005,
          xf(-0.78, T / 2 + 0.004, 0),
        )
      })
    })
    ck.build(cases)
  }

  // CRT body: housing around the tube, tapering back, feet, vents, buttons, grille.
  {
    const crt = named('crt')
    crt.position.set(CRT_AT.x, STAND.h, CRT_AT.z)
    crt.rotation.y = CRT_AT.ry
    const kit = createKit(track)
    const body = { color: 0x3d3846, rough: 0.5 }
    const dark = { color: 0x1d1a24, rough: 0.5 }
    const { W, H, sw, sh, sy } = CRT
    const bz = 0.55
    kit.within(xf(0, H / 2 + 0.12, 0), () => {
      const top = (H - sh) / 2 - sy
      const bottom = (H - sh) / 2 + sy
      kit.rbox(W, top, 1.5, body, 0.1, xf(0, H / 2 - top / 2, bz))
      kit.rbox(W, bottom, 1.5, body, 0.1, xf(0, -H / 2 + bottom / 2, bz))
      for (const s of [-1, 1]) {
        kit.rbox(
          (W - sw) / 2,
          H,
          1.5,
          body,
          0.1,
          xf(s * (W / 2 - (W - sw) / 4), 0, bz),
        )
      }
      kit.rbox(W - 0.5, H - 0.4, 2.9, body, 0.25, xf(0, 0.05, -1.25))
      kit.rbox(W - 1.5, H - 1.3, 1.2, body, 0.2, xf(0, -0.1, -2.6))
      kit.rbox(sw + 0.1, sh + 0.1, 0.3, dark, 0.02, xf(0, sy, 0.9))
      for (const s of [-1, 1]) {
        for (let i = 0; i < 7; i++) {
          kit.rbox(
            0.06,
            0.09,
            1.9,
            dark,
            0,
            xf(s * (W / 2 - 0.23), 1.2 - i * 0.2, -1.35),
          )
        }
      }
      for (let i = 0; i < 9; i++) {
        kit.rbox(
          0.04,
          0.32,
          0.03,
          dark,
          0,
          xf(-1.9 + i * 0.1, -H / 2 + 0.38, 1.31),
        )
      }
      for (let i = 0; i < 3; i++) {
        kit.rbox(
          0.2,
          0.14,
          0.06,
          dark,
          0.02,
          xf(0.9 + i * 0.32, -H / 2 + 0.38, 1.31),
        )
      }
    })
    for (const s of [-1, 1]) {
      kit.rbox(0.5, 0.14, 2.6, dark, 0.03, xf(s * 1.7, 0.07, -0.4))
    }
    kit.build(crt)
    // the red power light, bright enough to bloom
    const led = inert(
      new THREE.Mesh(
        track.geometry(new THREE.SphereGeometry(0.055, 10, 8)),
        track.material(
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(4.5, 0.25, 0.2),
            toneMapped: false,
          }),
        ),
      ),
    )
    led.name = 'powerLight'
    led.position.set(2.05, H / 2 + 0.12 - H / 2 + 0.38, 1.32)
    crt.add(led)
  }

  // Side table, paperback, and the lamp with its glowing shade.
  let shadeMaterial
  let bulbMaterial
  {
    const table = named('sideTable')
    table.position.set(-5.9, 0, 3.9)
    const kit = createKit(track)
    const TH = 4.1
    kit.rbox(3.5, 0.22, 3.5, WOOD, 0.05, xf(0, TH - 0.11, 0))
    kit.rbox(
      3.1,
      0.42,
      3.1,
      { color: 0xb97a36, rough: 0.6 },
      0.03,
      xf(0, TH - 0.43, 0),
    )
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        kit.cyl(
          0.15,
          0.1,
          TH - 0.6,
          WOOD,
          8,
          xf(sx * 1.42, (TH - 0.6) / 2, sz * 1.42),
        )
      }
    }
    kit.rbox(
      1.25,
      0.16,
      0.9,
      { color: 0x4a63b8, rough: 0.6 },
      0.02,
      xf(0.95, TH + 0.08, 0.75, 0, 0.35, 0),
    )
    kit.build(table)

    const lamp = named('lamp')
    lamp.position.set(-5.9, 0, 3.9)
    const lk = createKit(track)
    lk.add(
      lathe(
        [
          [0, 0],
          [0.56, 0],
          [0.64, 0.07],
          [0.6, 0.16],
          [0.48, 0.24],
          [0.78, 0.6],
          [0.98, 1.05],
          [0.92, 1.5],
          [0.62, 1.9],
          [0.32, 2.1],
          [0.22, 2.32],
          [0.22, 2.55],
          [0, 2.55],
        ],
        28,
      ),
      { color: 0xf1e8dd, rough: 0.35 },
      xf(-0.2, TH, 0.1),
    )
    lk.build(lamp)
    shadeMaterial = track.material(
      new THREE.MeshStandardMaterial({
        color: 0xffb694,
        roughness: 0.9,
        emissive: 0xff8a5c,
        side: THREE.DoubleSide,
      }),
    )
    const shade = inert(
      new THREE.Mesh(
        track.geometry(new THREE.CylinderGeometry(1.0, 1.85, 1.8, 36, 1, true)),
        shadeMaterial,
      ),
    )
    shade.name = 'shade'
    shade.position.set(-0.2, TH + 3.3, 0.1)
    shade.castShadow = shade.receiveShadow = true
    bulbMaterial = track.material(
      new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
    )
    const bulb = inert(
      new THREE.Mesh(
        track.geometry(new THREE.SphereGeometry(0.42, 12, 10)),
        bulbMaterial,
      ),
    )
    bulb.name = 'bulb'
    bulb.position.set(-0.2, TH + 3.1, 0.1)
    lamp.add(shade, bulb)
  }

  // Beanbag, near the camera on the right.
  {
    const beanbag = named('beanbag')
    const kit = createKit(track)
    kit.add(
      lathe(
        [
          [0, 0],
          [1.7, 0],
          [2.25, 0.35],
          [2.35, 0.95],
          [1.95, 1.65],
          [1.1, 2.15],
          [0.35, 2.35],
          [0, 2.36],
        ],
        28,
      ),
      { color: 0xe2a13a, rough: 0.9 },
      xfs(5.4, 0, 15.2, 1.15, 1, 1),
    )
    kit.build(beanbag)
  }

  // Two framed prints on the right wall, with original abstract art.
  const frame = (name, w, h, paint, size, x, y, z) => {
    const f = named(name)
    f.position.set(x, y, z)
    f.rotation.y = -Math.PI / 2
    const kit = createKit(track)
    kit.rbox(w + 0.36, h + 0.36, 0.12, { color: 0x2a2440, rough: 0.5 }, 0.03)
    kit.add(
      new THREE.PlaneGeometry(w + 0.1, h + 0.1),
      { color: 0xf4f0e6, rough: 0.9 },
      xf(0, 0, 0.065),
    )
    kit.build(f)
    const { canvas } = makeCanvas(...size)
    paint(canvas)
    const art = inert(
      new THREE.Mesh(
        track.geometry(new THREE.PlaneGeometry(w - 0.3, h - 0.3)),
        track.material(
          new THREE.MeshStandardMaterial({
            map: track.canvasTexture(canvas),
            roughness: 0.8,
          }),
        ),
      ),
    )
    art.name = 'art'
    art.position.z = 0.07
    art.receiveShadow = true
    f.add(art)
  }
  frame('print', 2.7, 3.6, paintDusk, [256, 340], 10.94, 6.4, 13.6)
  frame('printWide', 4.6, 2.4, paintBlocks, [384, 200], 10.94, 10.6, 6.6)

  // The outlet's plugs and the cables from the console and TV to the wall.
  {
    const cables = named('cables')
    const kit = createKit(track)
    const tube = (points, r, hex = 0x34333a) => {
      const curve = new THREE.CatmullRomCurve3(
        points.map((p) => new THREE.Vector3(...p)),
        false,
        'centripetal',
      )
      kit.add(new THREE.TubeGeometry(curve, points.length * 8, r, 5), {
        color: hex,
        rough: 0.6,
      })
    }
    tube(
      [
        [5.2, 0.45, 5.1],
        [5.9, 0.1, 4.4],
        [6.6, 0.06, 3.6],
        [7.9, 0.06, 2.6],
        [8.3, 0.2, 1.2],
        [8.45, 1.0, 0.45],
        [8.45, 1.45, 0.3],
      ],
      0.035,
    )
    tube(
      [
        [STAND.x - 1.4, STAND.h + 1.2, 1.0],
        [STAND.x - 0.6, STAND.h + 0.2, 0.5],
        [STAND.x + 1.3, 2.2, 0.28],
        [7.6, 0.5, 0.3],
        [8.1, 0.8, 0.4],
        [8.2, 1.85, 0.32],
      ],
      0.04,
    )
    tube(
      [
        [STAND.x - 2.7, STAND.h + 0.3, 2.3],
        [STAND.x - 1.8, STAND.h + 0.05, 1.0],
        [STAND.x + 1, STAND.h + 0.05, 0.5],
        [STAND.x + 4.4, STAND.h + 0.06, 0.6],
        [7.7, 3.6, 0.3],
        [8.75, 2.4, 0.3],
        [8.7, 1.9, 0.32],
      ],
      0.03,
      0xd9d7e2,
    )
    kit.rbox(
      0.34,
      0.34,
      0.3,
      { color: 0x1d1a24, rough: 0.5 },
      0.06,
      xf(8.45, 1.42, 0.2),
    )
    kit.rbox(
      0.34,
      0.34,
      0.3,
      { color: 0xd9d7e2, rough: 0.5 },
      0.06,
      xf(8.32, 1.92, 0.2),
    )
    kit.build(cables)
  }

  const blobs = buildBlobs(track, [
    [
      STAND.x,
      STAND.z0 + STAND.d / 2 + 0.3,
      STAND.w + 2.4,
      STAND.d + 2.6,
      0.012,
      1.25,
    ],
    [
      STAND.x,
      STAND.z0 + STAND.d / 2,
      STAND.w - 0.6,
      STAND.d,
      STAND.mid + STAND.t * 0.4 + 0.012,
      0.7,
    ],
    [CRT_AT.x, CRT_AT.z - 0.3, 6.4, 5.4, STAND.h + 0.012, 1.1],
    [-5.9, 3.9, 5.6, 5.6, 0.02, 0.9],
    [5.4, 15.2, 7, 6.4, 0.02, 1.1],
    // under the N64 and its controller (see buildN64.js)
    [4.55, 5.9, 4.3, 3.6, 0.03, 1.2],
    [0.25, 8.7, 3, 3, 0.03, 1],
    // under the Switch dock (see buildSwitchDock.js)
    [STAND.x - 2.2, STAND.z0 + 2.9, 3, 1.6, STAND.h + 0.012, 0.9],
  ])
  group.add(blobs.mesh)

  function setTheme(next) {
    // the default switch position, so a build and a theme flip agree with
    // the light motion, which writes the same levels every frame
    const levels = lampLevels(next, lampDefault(next) === 1)
    shadeMaterial.emissiveIntensity = levels.shade
    setBulbColor(bulbMaterial, levels.bulb)
    blobs.material.opacity = next.contact * 1.25
  }
  setTheme(theme)

  return { group, setTheme, dispose: () => track.dispose() }
}
