import * as THREE from 'three'

/**
 * A small brick kit: bricks, plates, tiles, slopes and studs written into one
 * merged geometry with vertex colours, so a whole scene is one draw call.
 * Ported from the mockup's `shared/bricks.js`, plus slopes and tiles.
 *
 * Grid: x and z are in studs, y is in plates (a plate is `PLATE` of a stud; a
 * brick is three plates). A stud is drawn on every top cell that no other
 * piece of the same part covers. There is no logo on any stud.
 */

/** Height of one plate, in studs. */
export const PLATE = 0.4

/** Brick colours (hex, sRGB). */
export const COL = {
  white: 0xf1f0ea,
  lgrey: 0xa3a8ae,
  dgrey: 0x545a63,
  black: 0x1c1d22,
  red: 0xc4281b,
  orange: 0xe9781a,
  yellow: 0xf3c01f,
  blue: 0x1e5aa8,
  green: 0x2f9a4a,
  tan: 0xd8c08c,
  brown: 0x6b4226,
  glass: 0x1a2a40,
  skin: 0xf5cd2f,
}

/** Floats per triangle in a flat buffer: three vertices of [px, py, pz, nx, ny, nz]. */
const TRI = 18

const matrix = () => new THREE.Matrix4()
/** Translation matrix. */
export const T = (x, y, z) => matrix().makeTranslation(x, y, z)
/** Rotation about x. */
export const RX = (a) => matrix().makeRotationX(a)
/** Rotation about y. */
export const RY = (a) => matrix().makeRotationY(a)
/** Rotation about z. */
export const RZ = (a) => matrix().makeRotationZ(a)
/** Scale matrix. */
export const S = (x, y, z) => matrix().makeScale(x, y, z)
/** Product of matrices left to right, without changing any of them. */
export const mul = (...ms) => ms.reduce((a, b) => a.clone().multiply(b))

/** Placement: a position in room units, a yaw, and the size of one stud in room units. */
export const place = (x, y, z, yaw, stud) =>
  mul(T(x, y, z), RY(yaw), S(stud, stud, stud))

/** A cylinder along z, `len` long. */
export const tube = (r, len, seg = 14) =>
  new THREE.CylinderGeometry(r, r, len, seg).rotateX(Math.PI / 2)
/** Where a tube from z0 to z1 sits, centred on (x, y). */
export const tubeAt = (x, y, z0, z1) => T(x, y, (z0 + z1) / 2)
/** A cylinder along x. */
export const axle = (r, len, seg = 14) =>
  new THREE.CylinderGeometry(r, r, len, seg).rotateZ(Math.PI / 2)

/** A chamfered box as flat [px,py,pz,nx,ny,nz] vertices: 44 triangles. */
export function boxBuf(x0, y0, z0, x1, y1, z1, chamfer) {
  const out = []
  const ctr = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]
  const h = [(x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2]
  const c = Math.min(chamfer, h[0] * 0.45, h[1] * 0.45, h[2] * 0.45)
  const P = (axis, s) =>
    [0, 1, 2].map((a) => ctr[a] + s[a] * (a === axis ? h[a] : h[a] - c))
  const tri = (a, b, d, n) => {
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const uz = b[2] - a[2]
    const wx = d[0] - a[0]
    const wy = d[1] - a[1]
    const wz = d[2] - a[2]
    const dot =
      (uy * wz - uz * wy) * n[0] +
      (uz * wx - ux * wz) * n[1] +
      (ux * wy - uy * wx) * n[2]
    for (const p of dot >= 0 ? [a, b, d] : [a, d, b])
      out.push(p[0], p[1], p[2], n[0], n[1], n[2])
  }
  const quad = (a, b, d, e, n) => {
    tri(a, b, d, n)
    tri(a, d, e, n)
  }
  for (let ax = 0; ax < 3; ax++) {
    const b1 = (ax + 1) % 3
    const b2 = (ax + 2) % 3
    for (const s of [-1, 1]) {
      const sg = (u, w) => {
        const q = [0, 0, 0]
        q[ax] = s
        q[b1] = u
        q[b2] = w
        return q
      }
      const n = [0, 0, 0]
      n[ax] = s
      quad(
        P(ax, sg(-1, -1)),
        P(ax, sg(1, -1)),
        P(ax, sg(1, 1)),
        P(ax, sg(-1, 1)),
        n,
      )
    }
    for (const s1 of [-1, 1])
      for (const s2 of [-1, 1]) {
        const sg = (t) => {
          const q = [0, 0, 0]
          q[ax] = t
          q[b1] = s1
          q[b2] = s2
          return q
        }
        const n = [0, 0, 0]
        n[b1] = s1 * Math.SQRT1_2
        n[b2] = s2 * Math.SQRT1_2
        quad(P(b1, sg(-1)), P(b1, sg(1)), P(b2, sg(1)), P(b2, sg(-1)), n)
      }
  }
  const k = 0.57735
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1]) {
        const s = [sx, sy, sz]
        tri(P(0, s), P(1, s), P(2, s), [sx * k, sy * k, sz * k])
      }
  return out
}

/**
 * A wedge (a slope piece) as a flat buffer: 8 triangles, flat shaded. It is
 * full height at the side opposite `low` and comes down to nothing at the
 * `low` side (`'nx'`, `'px'`, `'nz'` or `'pz'`: the face it slopes toward).
 */
export function wedgeBuf(x0, y0, z0, x1, y1, z1, low) {
  const along = low === 'nx' || low === 'px'
  const sign = low === 'px' || low === 'pz' ? -1 : 1
  const lo0 = along ? x0 : z0
  const lo1 = along ? x1 : z1
  const o0 = along ? z0 : x0
  const o1 = along ? z1 : x1
  // u runs from the low side (0) to the high side (1); v is across.
  const point = (u, y, v) => {
    const a = sign > 0 ? lo0 + u * (lo1 - lo0) : lo1 - u * (lo1 - lo0)
    const b = o0 + v * (o1 - o0)
    return along ? [a, y, b] : [b, y, a]
  }
  const centre = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]
  const out = []
  const tri = (a, b, c) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    let n = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ]
    const len = Math.hypot(...n) || 1
    n = n.map((q) => q / len)
    const away =
      n[0] * (a[0] - centre[0]) +
      n[1] * (a[1] - centre[1]) +
      n[2] * (a[2] - centre[2])
    for (const p of away >= 0 ? [a, b, c] : [a, c, b])
      out.push(p[0], p[1], p[2], n[0], n[1], n[2])
  }
  const q = (a, b, c, d) => {
    tri(a, b, c)
    tri(a, c, d)
  }
  const l0 = point(0, y0, 0)
  const l1 = point(0, y0, 1)
  const h0 = point(1, y0, 0)
  const h1 = point(1, y0, 1)
  const t0 = point(1, y1, 0)
  const t1 = point(1, y1, 1)
  q(l0, l1, h1, h0) // bottom
  q(h0, h1, t1, t0) // the tall end
  q(l0, t0, t1, l1) // the slope
  tri(l0, h0, t0) // one side
  tri(l1, t1, h1) // the other
  return out
}

/** One stud, centred on (0, 0, 0) at its base: n sides and a cap (22 triangles at 8, 16 at 6). */
const makeStud = (n) => {
  const out = []
  const r = 0.3
  const h = 0.21
  const pt = (i, y) => {
    const a = (i / n) * Math.PI * 2
    return [Math.cos(a) * r, y, Math.sin(a) * r, Math.cos(a), 0, Math.sin(a)]
  }
  for (let i = 0; i < n; i++) {
    const a = pt(i, 0)
    const b = pt(i + 1, 0)
    const c = pt(i + 1, h)
    const d = pt(i, h)
    out.push(...a, ...c, ...b, ...a, ...d, ...c)
  }
  const up = (p) => [p[0], p[1], p[2], 0, 1, 0]
  for (let i = 1; i < n - 1; i++)
    out.push(...up(pt(0, h)), ...up(pt(i + 1, h)), ...up(pt(i, h)))
  return out
}
const STUD = makeStud(8)
const STUD_LOW = makeStud(6)

function geoBuf(geometry) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry
  const p = g.attributes.position.array
  const n = g.attributes.normal.array
  const out = []
  for (let i = 0; i < p.length; i += 3)
    out.push(p[i], p[i + 1], p[i + 2], n[i], n[i + 1], n[i + 2])
  return out
}

/**
 * A kit: `part()` makes a sub-assembly, `bake(matrix)` writes it in, and
 * `geometry()` returns everything as one `BufferGeometry` (position, normal and
 * colour attributes, non-indexed). `stats()` counts triangles, studs and pieces.
 */
export function createKit() {
  const pos = []
  const nor = []
  const col = []
  const C = new THREE.Color()
  const v = new THREE.Vector3()
  const n = new THREE.Vector3()
  const tmp = new THREE.Matrix4()
  let studs = 0
  let pieces = 0

  function emit(buf, m, hex) {
    C.set(hex)
    const order = m.determinant() < 0 ? [0, 2, 1] : [0, 1, 2]
    for (let i = 0; i < buf.length; i += TRI) {
      for (const k of order) {
        const o = i + k * 6
        v.set(buf[o], buf[o + 1], buf[o + 2]).applyMatrix4(m)
        n.set(buf[o + 3], buf[o + 4], buf[o + 5]).transformDirection(m)
        pos.push(v.x, v.y, v.z)
        nor.push(n.x, n.y, n.z)
        col.push(C.r, C.g, C.b)
      }
    }
  }

  function part() {
    const boxes = []
    const extras = []
    const api = {
      /** A brick or plate: lower corner (x, z) in studs, y and height h in plates. */
      b(x, y, z, w, d, h, color, withStuds = true) {
        boxes.push({ x, y, z, w, d, h, color, withStuds })
        return api
      },
      /** A tile: a plate with a smooth top. */
      tile(x, y, z, w, d, color) {
        return api.b(x, y, z, w, d, 1, color, false)
      },
      /** A slope: h plates tall at the high end, sloping down toward `low`. No studs. */
      slope(x, y, z, w, d, h, color, low) {
        boxes.push({ x, y, z, w, d, h, color, withStuds: false, low })
        return api
      },
      /** A free box in stud units, no studs. `m` is an optional local matrix. */
      raw(x0, y0, z0, x1, y1, z1, color, m = null, c = 0.05) {
        extras.push({ buf: boxBuf(x0, y0, z0, x1, y1, z1, c), m, color })
        return api
      },
      /** Any geometry, with a local matrix, in stud units. The geometry is disposed. */
      geo(geometry, m, color) {
        extras.push({ buf: geoBuf(geometry), m, color })
        geometry.dispose()
        return api
      },
      /** Writes the part into the kit through `m`. */
      bake(m) {
        for (const b of boxes) {
          pieces++
          const x0 = b.x + 0.012
          const z0 = b.z + 0.012
          const x1 = b.x + b.w - 0.012
          const z1 = b.z + b.d - 0.012
          const y0 = b.y * PLATE + 0.006
          const y1 = (b.y + b.h) * PLATE - 0.006
          emit(
            b.low
              ? wedgeBuf(x0, y0, z0, x1, y1, z1, b.low)
              : boxBuf(x0, y0, z0, x1, y1, z1, 0.045),
            m,
            b.color,
          )
          if (!b.withStuds) continue
          for (let i = 0; i < b.w; i++)
            for (let j = 0; j < b.d; j++) {
              const cx = b.x + i + 0.5
              const cz = b.z + j + 0.5
              if (cx > b.x + b.w || cz > b.z + b.d) continue
              const covered = boxes.some(
                (o) =>
                  o !== b &&
                  Math.abs(o.y - (b.y + b.h)) < 0.01 &&
                  cx > o.x &&
                  cx < o.x + o.w &&
                  cz > o.z &&
                  cz < o.z + o.d,
              )
              if (covered) continue
              studs++
              emit(
                b.withStuds === 'low' ? STUD_LOW : STUD,
                tmp.copy(m).multiply(T(cx, (b.y + b.h) * PLATE - 0.006, cz)),
                b.color,
              )
            }
        }
        for (const e of extras) {
          pieces++
          emit(e.buf, e.m ? tmp.copy(m).multiply(e.m) : m, e.color)
        }
        return api
      },
    }
    return api
  }

  function geometry() {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    g.computeBoundingBox()
    g.computeBoundingSphere()
    return g
  }
  return {
    part,
    geometry,
    stats: () => ({ triangles: pos.length / 9, studs, pieces }),
  }
}

/** One loose brick or plate, w x d studs and h plates, centred on its footprint. */
export function loose(kit, m, w, d, h, color) {
  kit
    .part()
    .b(-w / 2, 0, -d / 2, w, d, h, color)
    .bake(m)
}

/** A toy figure about 4.6 studs tall, facing +z. */
export function figure(
  kit,
  m,
  { legs, torso, arms = torso, hat, hatColor, raise = 0 },
) {
  const { skin: SK, black: BK } = COL
  const p = kit.part()
  p.raw(-0.98, 0, -0.48, -0.06, 1.5, 0.48, legs)
  p.raw(0.06, 0, -0.48, 0.98, 1.5, 0.48, legs)
  p.raw(-1, 1.5, -0.48, 1, 1.86, 0.48, legs)
  p.raw(-0.95, 1.86, -0.46, 0.95, 3.36, 0.46, torso)
  for (const s of [-1, 1]) {
    const a = mul(
      T(s * 1.18, 3.2, 0),
      RZ(s * 0.16),
      RX(s > 0 ? -0.25 - raise : -0.25),
    )
    p.raw(-0.24, -1.35, -0.26, 0.24, 0, 0.26, arms, a)
    p.geo(
      new THREE.CylinderGeometry(0.2, 0.2, 0.34, 8),
      mul(a, T(0, -1.5, 0)),
      SK,
    )
  }
  p.geo(new THREE.CylinderGeometry(0.3, 0.3, 0.14, 8), T(0, 3.43, 0), SK)
  p.geo(new THREE.CylinderGeometry(0.62, 0.62, 1.02, 14), T(0, 4.01, 0), SK)
  p.raw(-0.3, 4.05, 0.6, -0.14, 4.21, 0.64, BK, null, 0.01)
  p.raw(0.14, 4.05, 0.6, 0.3, 4.21, 0.64, BK, null, 0.01)
  if (hat === 'helmet') {
    p.geo(
      new THREE.SphereGeometry(0.76, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.58),
      T(0, 4.25, -0.03),
      hatColor,
    )
    p.raw(-0.5, 4.3, 0.66, 0.5, 4.5, 0.76, COL.orange, null, 0.02)
  } else if (hat === 'hair') {
    p.geo(
      new THREE.SphereGeometry(0.72, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5),
      T(0, 4.3, -0.05),
      hatColor,
    )
  } else p.geo(new THREE.CylinderGeometry(0.3, 0.3, 0.2, 8), T(0, 4.62, 0), SK)
  p.bake(m)
}

/** Look of the brick material per theme: how much the lamp-lit snow glows. */
const LOOK = {
  dark: { glow: 0xe6eeff, glowIntensity: 0.4, envMapIntensity: 1.6 },
  light: { glow: 0x000000, glowIntensity: 0, envMapIntensity: 1.2 },
}

/**
 * The glossy ABS material for a merged brick mesh: vertex colours, low
 * roughness, a clearcoat. In the dark theme a faint cool emissive, scaled by
 * each vertex's colour, lets the white snow catch light that grey bricks do
 * not. Registered with `track` so `track.dispose()` frees it.
 */
export function brickMaterial(track, theme = 'dark') {
  const look = theme === 'light' ? LOOK.light : LOOK.dark
  const material = track.material(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.2,
      metalness: 0,
      clearcoat: 0.7,
      clearcoatRoughness: 0.15,
      emissive: look.glow,
      emissiveIntensity: look.glowIntensity,
      envMapIntensity: look.envMapIntensity,
    }),
  )
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n#ifdef USE_COLOR\ntotalEmissiveRadiance *= vColor.rgb;\n#endif',
    )
  }
  material.customProgramCacheKey = () => 'brick-glow'
  return material
}

/** Makes an object and everything under it unpickable (`raycast` does nothing). */
export function inert(object) {
  object.traverse((o) => {
    o.raycast = () => {}
  })
  return object
}
