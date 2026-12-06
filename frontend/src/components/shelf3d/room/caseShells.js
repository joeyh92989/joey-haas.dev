import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { isMatched, RECESS_Z } from '../../../lib/shelf3dMatch.js'
import {
  drawCaseFront,
  coverTint,
  drawCaseSpine,
  spineArtSize,
  tintFor,
} from '../../../lib/roomCaseArt.js'
import { FRONT_Z, sizeOf } from './buildBookcase.js'
import { atlasUvs, buildAtlas, packRects } from './spineAtlas.js'
import { createTracker, makeCanvas } from './tracker.js'
import { snap, step } from '../../../lib/spring.js'
import { easeInOut } from './stages.js'
import { WALL_PAGE_MAX, wallBasis, wallPoint } from './coverWall.js'
import { isDimmable } from '../../../lib/shelf.js'

const DEG = Math.PI / 180

/**
 * How far a hovered case slides out, as a fraction of its depth, and how far
 * it turns (radians), by kind: 50% and 30 degrees; an N64 box is bigger, so
 * 40% and 26 degrees.
 */
export const HOVER = {
  switch: { slide: 0.5, turn: 30 * DEG },
  switch2: { slide: 0.5, turn: 30 * DEG },
  disc: { slide: 0.5, turn: 30 * DEG },
  n64: { slide: 0.4, turn: 26 * DEG },
}
/** The Playing game on its easel lifts out along its `out` vector by this much. */
const FACE_LIFT = 0.22

/** How far a hovered case has slid and turned at `pop` (0 to 1). */
export function hoverTarget(kind, pop = 1) {
  const h = HOVER[kind] ?? HOVER.disc
  return { slide: h.slide * pop, turn: -h.turn * pop }
}

/**
 * Where a case's spring is headed: popped out while hovered or selected, flown
 * to the middle of the frame while selected.
 */
export function caseGoals({ active, selected }) {
  return { pop: active || selected ? 1 : 0, fly: selected ? 1 : 0 }
}

const REST_DISTANCE = 1e-3
const REST_SPEED = 1e-2

/**
 * Steps a case's hover (`pop`) and flight (`fly`) springs by `dt` seconds
 * (`lib/spring.js`; reduced motion snaps) and writes them back to `motion`
 * (`{ pop, vpop, fly, vfly }`). Returns true once both are at rest on their
 * goals, so a demand-driven frame loop asks for another frame only while this
 * returns false.
 */
export function stepCaseMotion(motion, goals, dt, reduced = false) {
  const move = reduced ? snap : step
  const p = move(motion.pop, motion.vpop, goals.pop, dt)
  const f = move(motion.fly, motion.vfly, goals.fly, dt)
  motion.pop = p.value
  motion.vpop = p.velocity
  motion.fly = f.value
  motion.vfly = f.velocity
  const resting =
    Math.abs(motion.pop - goals.pop) < REST_DISTANCE &&
    Math.abs(motion.fly - goals.fly) < REST_DISTANCE &&
    Math.abs(motion.vpop) < REST_SPEED &&
    Math.abs(motion.vfly) < REST_SPEED
  if (resting) {
    motion.pop = goals.pop
    motion.vpop = 0
    motion.fly = goals.fly
    motion.vfly = 0
  }
  return resting
}

/** Per-instance dim (0 lit, 1 dimmed) for a game under the `matched` set. */
export function dimFor(matched, id) {
  return isMatched(matched, id) ? 0 : 1
}

/** How far a printed plane floats off its box face; with polygon offset it wins the depth test. */
const DECAL = 0.003
const DECAL_OFFSET = {
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -2,
}
const INSET = { switch: 0.0045, switch2: 0.0045, disc: 0.006, n64: 0.003 }
const UP = new THREE.Vector3(0, 1, 0)
const Z = new THREE.Vector3(0, 0, 1)

/** The spine and front face rectangles of a case, inset from its box. */
export function facesOf(kind, size) {
  const inset = INSET[kind]
  return {
    spineW: size[0] - inset * 2,
    spineH: size[1] - inset * 2,
    frontW: size[2] - inset * 2,
    frontH: size[1] - inset * 2,
  }
}

const _q = new THREE.Quaternion()
const _e = new THREE.Euler()

/** Covers a wall buffer holds: a page. */
const WALL_SLOTS = WALL_PAGE_MAX

/** A hovered cover on the wall comes this far toward the camera. */
export const WALL_POP = 0.55
/** Seconds a case takes between its shelf slot and its ledge slot, and the stagger across a page. */
export const WALL_SECONDS = 0.62
export const WALL_STAGGER = 0.2
/** How far a dimmed (Dim finished) cover is dimmed: less than a search miss. */
export const WALL_DIM = 0.55

const _wallPos = new THREE.Vector3()

/**
 * A case's pose at rest or part-way through a hover, in the bookcase's frame.
 * A stand-up case slides forward and turns about its left edge, so its right
 * side swings out into the room; the Playing game lifts off the easel. An
 * unmatched case sits `RECESS_Z` further back. Writes `position` and
 * `quaternion`.
 *
 * A case on the cover wall (`entry.wallMix` above 0, with `wallPos`, `wallQuat`
 * and `wallOut` set by `rig.setWall`) is that pose blended toward its ledge
 * slot, where a hover brings it `WALL_POP` toward the camera instead of out of
 * the shelf. Its `home` is never touched: leaving the wall is the blend going
 * back to 0.
 *
 * @param {ReturnType<import('./buildBookcase.js').planBookcase>['entries'][number]} entry
 * @param {{ pop?: number, matched?: boolean }} state `pop` is the hover, 0 to 1.
 * @param {THREE.Vector3} position
 * @param {THREE.Quaternion} quaternion
 */
export function restPose(
  entry,
  { pop = 0, matched = true },
  position,
  quaternion,
) {
  const mix = entry.wallMix ?? 0
  if (mix <= 0 || !entry.wallPos) {
    shelfPose(entry, pop, matched, position, quaternion)
    return
  }
  shelfPose(entry, pop * (1 - mix), matched, position, quaternion)
  _wallPos.copy(entry.wallPos).addScaledVector(entry.wallOut, WALL_POP * pop)
  position.lerp(_wallPos, mix)
  quaternion.slerp(entry.wallQuat, mix)
}

function shelfPose(entry, pop, matched, position, quaternion) {
  const [hx, hy, hz] = entry.home
  if (entry.mode === 'stand') {
    const { slide, turn } = hoverTarget(entry.kind, pop)
    const px = entry.pivotX
    const pz = FRONT_Z + 0.01
    const dx = hx - px
    const dz = hz + slide * entry.size[2] - (matched ? 0 : RECESS_Z) - pz
    const cos = Math.cos(turn)
    const sin = Math.sin(turn)
    position.set(px + dx * cos + dz * sin, hy, pz - dx * sin + dz * cos)
    quaternion
      .setFromAxisAngle(UP, turn)
      .multiply(_q.setFromAxisAngle(Z, -entry.tilt))
  } else {
    const [ox, oy, oz] = entry.out
    const len = Math.hypot(ox, oy, oz)
    const k = (pop * FACE_LIFT) / len
    position.set(hx + ox * k, hy + oy * k, hz + oz * k)
    quaternion.setFromEuler(_e.set(...entry.euler, 'XYZ'))
  }
}

/**
 * Adds a per-instance dim and, optionally, a per-instance atlas rectangle, to
 * a standard material's program. `aDim` (0 lit, 1 dimmed) darkens and
 * desaturates the colour; `aUv` (u, v, du, dv) maps a plane into the atlas.
 */
export function instancedLook(material, { atlas }) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = `attribute float aDim;\nvarying float vDim;\n${atlas ? 'attribute vec4 aUv;\n' : ''}${shader.vertexShader.replace(
      '#include <uv_vertex>',
      `#include <uv_vertex>\n\tvDim = aDim;${atlas ? '\n\tvMapUv = aUv.xy + uv * aUv.zw;' : ''}`,
    )}`
    shader.fragmentShader = `varying float vDim;\n${shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
	float lum = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( lum ) * 0.3, vDim * 0.85 );`,
    )}`
  }
  material.customProgramCacheKey = () => (atlas ? 'room-atlas-dim' : 'room-dim')
  return material
}

/**
 * Cuts away the part of a moving case that would pass through its right-hand
 * neighbour: anything right of `uClip.x` and behind `uClip.y` (the shelf's
 * front) and below `uClip.z` (the neighbour's top), in the bookcase's frame.
 * `uClip.x` of 1e5 switches it off. Drives `uShelfInv` itself each frame
 * through the returned `update(group)`.
 */
function withClip(material) {
  const uniforms = {
    uClip: { value: new THREE.Vector3(1e5, FRONT_Z, 0) },
    uShelfInv: { value: new THREE.Matrix4() },
  }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = `uniform mat4 uShelfInv;\nvarying vec3 vShelf;\n${shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
	vShelf = ( uShelfInv * modelMatrix * vec4( transformed, 1.0 ) ).xyz;`,
    )}`
    shader.fragmentShader = `uniform vec3 uClip;\nvarying vec3 vShelf;\n${shader.fragmentShader.replace(
      'void main() {',
      `void main() {
	if ( vShelf.x > uClip.x && vShelf.z < uClip.y && vShelf.y < uClip.z ) discard;`,
    )}`
  }
  material.customProgramCacheKey = () => 'room-clip'
  return uniforms
}

/**
 * How far in front of the camera a shown case floats, so it fills about 60%
 * of the frame's height (its tall side is `tall`), but never closer than the
 * near plane with room to spare.
 */
export function showDistance(fovDegrees, tall, near, fill = 0.6) {
  const tan = Math.tan((fovDegrees * Math.PI) / 360)
  return Math.max(tall / fill / (2 * tan), near + 1.5)
}

const _m = new THREE.Matrix4()
const _local = new THREE.Matrix4()
const _s = new THREE.Vector3()
const _one = new THREE.Vector3(1, 1, 1)
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0)

function instanceAttr(count) {
  return new THREE.InstancedBufferAttribute(new Float32Array(count), 1)
}

/**
 * The instanced cases: one `InstancedMesh` per shell kind (Switch, Switch 2,
 * N64, disc keep case, each only if a game needs it), one for every spine from
 * a single atlas, and one for the covers that show on the +x faces. Games map
 * to instances and back, picking by `instanceId`. Search dims through the
 * per-instance `aDim` attribute and pushes the case back; nothing is ever
 * moved to another slot.
 *
 * Plain three (no React); returns `{ group, meshes, ... }`, see below.
 *
 * @param {object} options
 * @param {ReturnType<import('./buildBookcase.js').planBookcase>} options.plan
 * @param {Map<*, number>} [options.numbers] Catalogue number by game id.
 */
export function buildCaseRig({ plan, numbers = new Map() }) {
  const track = createTracker()
  const entries = plan.entries.map((entry) => ({
    ...entry,
    tint: tintFor(entry.id),
    faces: facesOf(entry.kind, entry.size),
    number: numbers.get(entry.id),
    // current pose and flags
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    hidden: false,
    matched: true,
    // The cover wall (#758): the blend between the shelf slot (0) and the
    // ledge slot (1), its goal and linear clock, and the ledge pose.
    wallMix: 0,
    wallT: 0,
    wallGoal: 0,
    wallWait: 0,
    wallPos: null,
    wallQuat: null,
    wallOut: null,
    wallBuf: -1,
    wallSlot: -1,
    dimFinished: false,
    shellSlot: -1,
    spineSlot: -1,
    frontSlot: -1,
  }))
  const byId = new Map(entries.map((e) => [e.id, e]))

  /* ---- atlases ---- */
  const SPINE_SCALE = 0.46
  const spineDraw = (entry, art) => (ctx, w, h) => {
    ctx.scale(w / art.width, h / art.height)
    drawCaseSpine(ctx, {
      kind: entry.kind,
      item: entry.item,
      number: entry.number,
      tint: entry.tint,
      width: art.width,
      height: art.height,
      image: entry.coverImage ?? null,
      scratch: makeCanvas,
    })
  }
  const spineTiles = entries.map((entry) => {
    const art = spineArtSize(entry.kind, entry.faces.spineW, entry.faces.spineH)
    entry.spineArt = art
    return {
      width: Math.round(art.width * SPINE_SCALE),
      height: Math.round(art.height * SPINE_SCALE),
      draw: spineDraw(entry, art),
    }
  })
  const spineAtlas = buildAtlas(spineTiles, { width: 2048 })

  const exposed = entries.filter((e) => e.exposed)
  const frontTiles = exposed.map((entry) => {
    const w = entry.kind === 'n64' ? 192 : 128
    const h = Math.round((w * entry.faces.frontH) / entry.faces.frontW)
    return {
      width: w,
      height: h,
      draw: (ctx) =>
        drawCaseFront(ctx, {
          kind: entry.kind,
          item: entry.item,
          number: entry.number,
          tint: entry.tint,
          width: w,
          height: h,
        }),
    }
  })
  const frontAtlas = buildAtlas(frontTiles, { width: 1024 })

  const spineTexture = track.canvasTexture(spineAtlas.canvas)
  const frontTexture = track.canvasTexture(frontAtlas.canvas)

  /* ---- shells, one instanced mesh per kind ---- */
  const baseGeometry = {
    switch: track.geometry(
      new RoundedBoxGeometry(...sizeOf('switch'), 1, 0.009),
    ),
    n64: track.geometry(new THREE.BoxGeometry(0.34, 1.28, 1.85)),
    disc: track.geometry(new THREE.BoxGeometry(0.15, 1.7, 1.35)),
  }
  const geometryFor = (kind) =>
    kind === 'n64'
      ? baseGeometry.n64
      : kind === 'disc'
        ? baseGeometry.disc
        : baseGeometry.switch
  const shellSpec = {
    switch: { color: 0xc9ced0, rough: 0.15, coat: 0.8 },
    switch2: { color: 0xb30f1c, rough: 0.2, coat: 0.8 },
    disc: { color: 0x1b1b1e, rough: 0.25, coat: 0.6 },
    n64: { color: 0xffffff, rough: 0.9, coat: 0 },
  }
  const shellMaterial = (kind) => {
    const s = shellSpec[kind]
    return s.coat
      ? new THREE.MeshPhysicalMaterial({
          color: s.color,
          roughness: s.rough,
          clearcoat: s.coat,
          clearcoatRoughness: 0.15,
        })
      : new THREE.MeshStandardMaterial({ color: s.color, roughness: s.rough })
  }
  const shellMeshes = []
  const cardColour = (entry) =>
    new THREE.Color(entry.tint)
      .multiplyScalar(0.6)
      .lerp(new THREE.Color(0x101014), 0.72)
  for (const kind of ['switch', 'switch2', 'n64', 'disc']) {
    const list = entries.filter((e) => e.kind === kind)
    if (!list.length) continue
    const geometry = track.geometry(geometryFor(kind).clone())
    geometry.setAttribute('aDim', instanceAttr(list.length))
    const mesh = track.instanced(
      new THREE.InstancedMesh(
        geometry,
        track.material(instancedLook(shellMaterial(kind), { atlas: false })),
        list.length,
      ),
    )
    list.forEach((entry, i) => {
      entry.shellSlot = i
      entry.shellMesh = mesh
      if (kind === 'n64') mesh.setColorAt(i, cardColour(entry))
    })
    mesh.userData.ids = list.map((e) => e.id)
    mesh.userData.kind = kind
    mesh.castShadow = mesh.receiveShadow = true
    shellMeshes.push(mesh)
  }

  /* ---- spines: one plane per game, rect from the atlas ---- */
  const planeGeometry = (count, uvs) => {
    const g = track.geometry(new THREE.PlaneGeometry(1, 1))
    g.setAttribute('aUv', new THREE.InstancedBufferAttribute(uvs, 4))
    g.setAttribute('aDim', instanceAttr(count))
    return g
  }
  const atlasMaterial = (map, rough) =>
    track.material(
      instancedLook(
        new THREE.MeshStandardMaterial({
          map,
          roughness: rough,
          ...DECAL_OFFSET,
        }),
        { atlas: true },
      ),
    )
  const spineMesh = track.instanced(
    new THREE.InstancedMesh(
      planeGeometry(entries.length, spineAtlas.uvs),
      atlasMaterial(spineTexture, 0.55),
      entries.length,
    ),
  )
  entries.forEach((entry, i) => (entry.spineSlot = i))
  spineMesh.receiveShadow = true

  /* ---- covers on the exposed +x faces ---- */
  const frontMesh = track.instanced(
    new THREE.InstancedMesh(
      planeGeometry(exposed.length, frontAtlas.uvs),
      atlasMaterial(frontTexture, 0.6),
      exposed.length,
    ),
  )
  exposed.forEach((entry, i) => {
    entry.frontSlot = i
    entry.frontRect = frontAtlas.packed.rects[i]
  })
  frontMesh.receiveShadow = true

  /* ---- the cover wall's covers: two page buffers, each its own atlas ---- */
  const wallBuffers = [0, 1].map(() => {
    const { canvas, context } = makeCanvas(4, 4)
    const texture = track.canvasTexture(canvas, { anisotropy: 8 })
    const uvs = new Float32Array(WALL_SLOTS * 4)
    const geometry = track.geometry(new THREE.PlaneGeometry(1, 1))
    geometry.setAttribute('aUv', new THREE.InstancedBufferAttribute(uvs, 4))
    geometry.setAttribute('aDim', instanceAttr(WALL_SLOTS))
    const mesh = track.instanced(
      new THREE.InstancedMesh(
        geometry,
        atlasMaterial(texture, 0.6),
        WALL_SLOTS,
      ),
    )
    mesh.receiveShadow = true
    mesh.visible = false
    for (let i = 0; i < WALL_SLOTS; i++) mesh.setMatrixAt(i, ZERO)
    return {
      canvas,
      context,
      texture,
      mesh,
      uvs,
      rects: new Map(),
      size: [4, 4],
    }
  })
  const wallMeshes = wallBuffers.map((b) => b.mesh)

  const meshes = [...shellMeshes, spineMesh, frontMesh, ...wallMeshes]
  for (const mesh of meshes) {
    mesh.frustumCulled = false
    // Cases fly out of the shelf; never cull one or skip its ray.
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4)
  }

  const spineLocal = (e) =>
    new THREE.Matrix4()
      .makeScale(e.faces.spineW, e.faces.spineH, 1)
      .setPosition(0, 0, e.size[2] / 2 + DECAL)
  const frontLocal = (e) =>
    new THREE.Matrix4()
      .makeRotationY(Math.PI / 2)
      .scale(_s.set(e.faces.frontW, e.faces.frontH, 1))
      .setPosition(e.size[0] / 2 + DECAL, 0, 0)
  for (const e of entries) {
    e.spineLocal = spineLocal(e)
    e.wallFrontLocal = frontLocal(e)
    e.frontLocal = e.frontSlot >= 0 ? e.wallFrontLocal : null
  }

  /** Writes one case's instances from its stored pose. */
  function sync(entry) {
    const mesh = entry.shellMesh
    const wall = entry.wallBuf >= 0 ? wallBuffers[entry.wallBuf] : null
    if (entry.hidden) {
      mesh.setMatrixAt(entry.shellSlot, ZERO)
      spineMesh.setMatrixAt(entry.spineSlot, ZERO)
      if (entry.frontSlot >= 0) frontMesh.setMatrixAt(entry.frontSlot, ZERO)
      if (wall) wall.mesh.setMatrixAt(entry.wallSlot, ZERO)
    } else {
      _m.compose(entry.position, entry.quaternion, _one)
      mesh.setMatrixAt(entry.shellSlot, _m)
      spineMesh.setMatrixAt(
        entry.spineSlot,
        _local.multiplyMatrices(_m, entry.spineLocal),
      )
      // On the wall the cover is the wall's own tile (any case, from its page's
      // atlas); the shelf's cover plane of an exposed case steps aside.
      const onWall = wall && entry.wallMix > 0
      if (entry.frontSlot >= 0) {
        frontMesh.setMatrixAt(
          entry.frontSlot,
          onWall ? ZERO : _local.multiplyMatrices(_m, entry.frontLocal),
        )
      }
      if (wall) {
        wall.mesh.setMatrixAt(
          entry.wallSlot,
          onWall ? _local.multiplyMatrices(_m, entry.wallFrontLocal) : ZERO,
        )
      }
    }
    mesh.instanceMatrix.needsUpdate = true
    spineMesh.instanceMatrix.needsUpdate = true
    if (entry.frontSlot >= 0) frontMesh.instanceMatrix.needsUpdate = true
    if (wall) wall.mesh.instanceMatrix.needsUpdate = true
  }

  /** 0 lit, 1 dimmed by a search, `WALL_DIM` dimmed as a finished game on the wall. */
  const dimOf = (entry) =>
    !entry.matched ? 1 : entry.dimFinished ? WALL_DIM : 0
  function setDim(entry) {
    const value = dimOf(entry)
    const set = (mesh, slot) => {
      const attr = mesh.geometry.getAttribute('aDim')
      attr.setX(slot, value)
      attr.needsUpdate = true
    }
    set(entry.shellMesh, entry.shellSlot)
    set(spineMesh, entry.spineSlot)
    if (entry.frontSlot >= 0) set(frontMesh, entry.frontSlot)
    if (entry.wallBuf >= 0) set(wallBuffers[entry.wallBuf].mesh, entry.wallSlot)
  }

  for (const entry of entries) {
    restPose(entry, { pop: 0, matched: true }, entry.position, entry.quaternion)
    sync(entry)
  }

  /* ---- the moving case: its own meshes, with a cover face ---- */
  function createMovingCase(entry, group = new THREE.Group()) {
    const own = createTracker()
    group.name = `case-${entry.id}`
    // Pointer events on the moving meshes name their game here.
    group.userData.caseId = entry.id
    const shellMat = own.material(shellMaterial(entry.kind))
    if (entry.kind === 'n64') shellMat.color.copy(cardColour(entry))
    const clips = [withClip(shellMat)]
    const shell = new THREE.Mesh(geometryFor(entry.kind), shellMat)
    shell.castShadow = shell.receiveShadow = true
    group.add(shell)

    // spine: a plane showing this game's rectangle of the atlas
    const spineUv = spineAtlas.uvs.subarray(
      entry.spineSlot * 4,
      entry.spineSlot * 4 + 4,
    )
    const spineGeo = own.geometry(
      new THREE.PlaneGeometry(entry.faces.spineW, entry.faces.spineH),
    )
    const uv = spineGeo.attributes.uv
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(
        i,
        spineUv[0] + uv.getX(i) * spineUv[2],
        spineUv[1] + uv.getY(i) * spineUv[3],
      )
    }
    const spineMat = own.material(
      new THREE.MeshStandardMaterial({
        map: spineTexture,
        roughness: 0.55,
        ...DECAL_OFFSET,
      }),
    )
    clips.push(withClip(spineMat))
    const spine = new THREE.Mesh(spineGeo, spineMat)
    spine.position.set(0, 0, entry.size[2] / 2 + DECAL)
    spine.receiveShadow = true
    group.add(spine)

    // front: a canvas texture, the title card until a cover arrives
    const fw = entry.kind === 'n64' ? 512 : 256
    const fh = Math.round((fw * entry.faces.frontH) / entry.faces.frontW)
    const { canvas, context } = makeCanvas(fw, fh)
    const paint = (image) => {
      if (!context) return
      context.clearRect(0, 0, fw, fh)
      drawCaseFront(context, {
        kind: entry.kind,
        item: entry.item,
        number: entry.number,
        tint: entry.tint,
        width: fw,
        height: fh,
        image,
        scratch: (w, h) => makeCanvas(w, h),
      })
    }
    paint(null)
    const frontTex = own.canvasTexture(canvas, { anisotropy: 8 })
    const frontMat = own.material(
      new THREE.MeshStandardMaterial({
        map: frontTex,
        roughness: entry.kind === 'n64' ? 0.78 : 0.5,
        ...DECAL_OFFSET,
      }),
    )
    clips.push(withClip(frontMat))
    const frontGeo = own.geometry(
      new THREE.PlaneGeometry(entry.faces.frontW, entry.faces.frontH),
    )
    const front = new THREE.Mesh(frontGeo, frontMat)
    front.rotation.y = Math.PI / 2
    front.position.x = entry.size[0] / 2 + DECAL
    front.receiveShadow = true
    group.add(front)

    // Drives the clip: where the neighbour's face is, and the bookcase's inverse.
    const inverse = new THREE.Matrix4()
    return {
      group,
      /** Redraws the front with the loaded cover (a texture whose `image` is drawable). */
      setCover(texture) {
        const image = texture?.image
        if (image && image.width) {
          paint(image)
          frontTex.needsUpdate = true
        }
      },
      /** `on` false switches the clip off (the case has left the shelf). */
      updateClip(on) {
        group.parent?.updateWorldMatrix(true, false)
        if (group.parent) inverse.copy(group.parent.matrixWorld).invert()
        const c = entry.clip
        for (const u of clips) {
          u.uShelfInv.value.copy(inverse)
          if (on && c) u.uClip.value.set(c.x, FRONT_Z, c.y)
          else u.uClip.value.set(1e5, FRONT_Z, 0)
        }
      },
      dispose() {
        group.remove(...group.children)
        own.dispose()
      },
    }
  }

  /* ---- the cover wall (#758): per-instance matrices, not new meshes ---- */
  const wallInfo = { dim: false }
  const _basis = new THREE.Matrix4()
  const _wv1 = new THREE.Vector3()
  const _wv2 = new THREE.Vector3()
  const _wv3 = new THREE.Vector3()
  const _camQ = new THREE.Quaternion()
  const _faceQ = new THREE.Quaternion()
  const _turnQ = new THREE.Quaternion()
  const _shelfQ = new THREE.Quaternion()

  /** Draws one case's front into its rectangle of a wall atlas. */
  function paintTile(ctx, entry, rect, image) {
    const { x, y, width, height } = rect
    ctx.save()
    ctx.beginPath()
    ctx.rect(x, y, width, height)
    ctx.clip()
    ctx.clearRect(x, y, width, height)
    ctx.translate(x, y)
    drawCaseFront(ctx, {
      kind: entry.kind,
      item: entry.item,
      number: entry.number,
      tint: entry.tint,
      width,
      height,
      image,
      scratch: (w, h) => makeCanvas(w, h),
    })
    ctx.restore()
  }

  /** Poses one case from its state and writes its instances (a hovered case draws itself). */
  function place(entry) {
    if (entry.hidden) return
    restPose(
      entry,
      { pop: 0, matched: entry.matched },
      entry.position,
      entry.quaternion,
    )
    sync(entry)
  }

  function refreshDim() {
    for (const entry of entries) {
      const next =
        wallInfo.dim && entry.wallGoal === 1 && isDimmable(entry.item)
      if (next === entry.dimFinished) continue
      entry.dimFinished = next
      setDim(entry)
    }
  }

  function refreshWallMeshes() {
    wallBuffers.forEach((b, i) => {
      b.mesh.visible = entries.some((e) => e.wallBuf === i)
    })
  }

  /** Lets go of a case's tile once it is home (its wall quad is already hidden by `sync`). */
  function releaseHome(entry) {
    if (entry.wallBuf < 0 || entry.wallMix > 0 || entry.wallGoal === 1) return
    entry.wallBuf = -1
    entry.wallSlot = -1
  }

  /** The page waiting for its buffer (a fast turn can ask before the last page's cases are home). */
  let pendingPage = null
  /** The ids of the last two pages, whose loaded covers are kept. */
  let keptIds = new Set()
  let lastIds = new Set()

  /**
   * Starts the pending page if its buffer is free: nobody still flying home
   * from the page that last used it. Returns the tiles' rects, or null while
   * it waits (`stepWall` tries again each frame).
   */
  function startPendingPage() {
    const { buffer, slots, size } = pendingPage
    const list = slots.map((s) => byId.get(s.id)).filter(Boolean)
    const listIds = new Set(list.map((e) => e.id))
    for (const e of entries) {
      if (e.wallBuf === buffer && e.wallMix > 0 && !listIds.has(e.id)) {
        return null
      }
    }
    pendingPage = null
    const b = wallBuffers[buffer]
    const [W, H] = size
    // Whoever still stands on this buffer and is home loses its tile.
    for (const e of entries) {
      if (e.wallBuf !== buffer || listIds.has(e.id)) continue
      b.mesh.setMatrixAt(e.wallSlot, ZERO)
      e.wallBuf = -1
      e.wallSlot = -1
    }
    // Only the last two pages keep their loaded covers.
    keptIds = new Set([...listIds, ...lastIds])
    lastIds = listIds
    for (const e of entries) if (!keptIds.has(e.id)) e.wallImage = null
    if (b.size[0] !== W || b.size[1] !== H) {
      b.canvas.width = W
      b.canvas.height = H
      b.size = [W, H]
      b.texture.dispose()
    }
    // The largest tile density at which the page fits the atlas.
    let density = 64
    for (const d of [256, 224, 192, 160, 144, 128, 112, 96, 80, 64]) {
      const sizes = list.map((e) => ({
        width: Math.ceil(e.faces.frontW * d),
        height: Math.ceil(e.faces.frontH * d),
      }))
      density = d
      if (packRects(sizes, { width: W }).height <= H) break
    }
    const sizes = list.map((e) => ({
      width: Math.ceil(e.faces.frontW * density),
      height: Math.ceil(e.faces.frontH * density),
    }))
    const packed = packRects(sizes, { width: W })
    const ctx = b.context
    if (ctx) ctx.clearRect(0, 0, W, H)
    b.rects.clear()
    list.forEach((e, i) => {
      const r = packed.rects[i]
      b.rects.set(e.id, r)
      if (e.wallBuf >= 0 && e.wallBuf !== buffer) {
        // It was on the other page's buffer: that tile goes.
        wallBuffers[e.wallBuf].mesh.setMatrixAt(e.wallSlot, ZERO)
      }
      e.wallBuf = buffer
      e.wallSlot = i
      if (ctx) paintTile(ctx, e, r, e.wallImage ?? e.coverImage ?? null)
    })
    b.uvs.fill(0)
    b.uvs.set(atlasUvs({ rects: packed.rects, width: W, height: H }))
    b.mesh.geometry.getAttribute('aUv').needsUpdate = true
    b.texture.needsUpdate = true
    for (const e of list) {
      setDim(e)
      place(e)
    }
    refreshWallMeshes()
    return b.rects
  }

  return {
    entries,
    byId,
    meshes,
    wallMeshes,
    /** True while a wall is up: only the cases on it can be picked. */
    wallUp: false,
    /**
     * Gives a wall page its cover atlas: one tile per slot, drawn with the
     * title card (or the cover, if the case already has one), packed as large
     * as `size` allows. Call it before `setWall` for the same page. `buffer`
     * (0 or 1) alternates per page, so the page leaving keeps its tiles while
     * it flies home. Returns the tile rectangles by id, or null while the buffer
     * still has a page flying home from it (a fast turn): the page then starts
     * by itself in `stepWall` once they have landed, and covers that load
     * meanwhile are kept (`paintWallCover`).
     *
     * @param {0|1} buffer
     * @param {Array<{ id: * }>} slots The page's slots, in `layoutWall`'s order.
     * @param {[number, number]} size The atlas size in px (by quality tier).
     */
    beginWallPage(buffer, slots, size) {
      pendingPage = { buffer, slots, size }
      return startPendingPage()
    },
    /**
     * Keeps a loaded cover for the wall (so a page visited again does not
     * load it twice) and draws it into its tile if the game has one now.
     * Returns true when the frame needs a redraw.
     */
    paintWallCover(id, image) {
      const e = byId.get(id)
      if (!e || !image?.width) return false
      e.wallImage = image
      if (e.wallBuf < 0) return false
      const b = wallBuffers[e.wallBuf]
      const r = b.rects.get(id)
      if (!r || !b.context) return false
      paintTile(b.context, e, r, image)
      b.texture.needsUpdate = true
      return true
    },
    /**
     * Sends the wall's cases to their ledge slots and everything else home.
     * `wall` is `layoutWall`'s result (or null: every case goes home);
     * `toShelf` the world-to-bookcase matrix. A case flies for
     * `WALL_SECONDS`, the page staggered by `WALL_STAGGER`; `cut` puts every
     * case at its goal at once (reduced motion).
     *
     * @param {object|null} wall
     * @param {THREE.Matrix4} toShelf
     * @param {boolean} [cut]
     */
    setWall(wall, toShelf, cut = false) {
      const slots = new Map((wall?.slots ?? []).map((s) => [s.id, s]))
      const { dir, right, up } = wallBasis()
      _basis.makeBasis(
        _wv1.fromArray(right),
        _wv2.fromArray(up),
        _wv3.fromArray(dir).negate(),
      )
      _camQ.setFromRotationMatrix(_basis)
      // Local +x (the cover) turned toward the camera, square.
      _faceQ.copy(_camQ).multiply(_turnQ.setFromAxisAngle(UP, -Math.PI / 2))
      _shelfQ.setFromRotationMatrix(toShelf)
      const count = Math.max(1, slots.size - 1)
      for (const e of entries) {
        const slot = slots.get(e.id)
        if (slot && e.matched) {
          const [x, y, z] = wallPoint(slot.u, slot.v)
          e.wallPos = (e.wallPos ?? new THREE.Vector3())
            .set(x, y, z)
            .applyMatrix4(toShelf)
          e.wallQuat = (e.wallQuat ?? new THREE.Quaternion())
            .copy(_shelfQ)
            .multiply(_faceQ)
          e.wallOut = (e.wallOut ?? new THREE.Vector3())
            .fromArray(dir)
            .negate()
            .transformDirection(toShelf)
          if (e.wallGoal !== 1) {
            e.wallGoal = 1
            e.wallWait = cut ? 0 : (slot.index / count) * WALL_STAGGER
          }
        } else if (e.wallGoal) {
          e.wallGoal = 0
          e.wallWait = cut ? 0 : Math.random() * 0.05
        }
        if (cut) {
          e.wallT = e.wallGoal
          e.wallMix = e.wallGoal
        } else if (e.wallGoal && e.wallT >= 1) {
          // Already on the wall and moved to another slot: it stays put,
          // `wallPos` is the new slot (a re-flow cuts, not flies).
          e.wallMix = 1
        }
        place(e)
        releaseHome(e)
      }
      this.wallUp = slots.size > 0
      refreshDim()
      refreshWallMeshes()
    },
    /**
     * Advances the cases' flights by `dt` seconds; returns true while any is
     * still moving or waiting its turn (the caller asks for another frame).
     */
    stepWall(dt, reduced = false) {
      let moving = false
      for (const e of entries) {
        if (e.wallT === e.wallGoal && e.wallMix === (e.wallGoal ? 1 : 0))
          continue
        if (reduced) e.wallT = e.wallGoal
        else if (e.wallWait > 0) {
          e.wallWait -= dt
          moving = true
          continue
        } else {
          const d = dt / WALL_SECONDS
          e.wallT = e.wallGoal
            ? Math.min(1, e.wallT + d)
            : Math.max(0, e.wallT - d)
          if (e.wallT !== e.wallGoal) moving = true
        }
        e.wallMix =
          e.wallT === 0 || e.wallT === 1 ? e.wallT : easeInOut(e.wallT)
        place(e)
        releaseHome(e)
      }
      if (pendingPage) {
        startPendingPage()
        if (pendingPage) moving = true
      }
      refreshWallMeshes()
      return moving
    },
    /**
     * Where the wall is: `up` (any case is going to or on it), `amount` (how
     * far the furthest has come, 0 to 1) and `landed` (every case on it has
     * arrived), for the room's dim and for when the tags show.
     */
    wallState() {
      let up = false
      let amount = 0
      let landed = true
      for (const e of entries) {
        if (e.wallGoal === 1) {
          up = true
          if (e.wallT < 1) landed = false
        }
        if (e.wallMix > amount) amount = e.wallMix
      }
      return { up, amount, landed: up && landed }
    },
    /** Dims the finished and abandoned covers on the wall (Dim finished). */
    setWallDim(on) {
      wallInfo.dim = Boolean(on)
      refreshDim()
    },
    /** Whether a click or hover may land on a case: lit, and on the wall when one is up. */
    pickable(id) {
      const e = byId.get(id)
      return Boolean(e?.matched && (!this.wallUp || e.wallGoal === 1))
    },
    shellMeshes,
    spineMesh,
    frontMesh,
    atlas: { spine: spineAtlas.packed, front: frontAtlas.packed },
    /** The game id at an instance of a shell mesh, or null. */
    idAt(mesh, instanceId) {
      return mesh?.userData?.ids?.[instanceId] ?? null
    },
    /** The `{ mesh, instanceId }` of a game's shell. */
    instanceOf(id) {
      const e = byId.get(id)
      return e ? { mesh: e.shellMesh, instanceId: e.shellSlot } : null
    },
    /** Dims the games the search leaves out and pushes them back; `null` lights all. */
    setMatched(matched) {
      for (const entry of entries) {
        const lit = isMatched(matched, entry.id)
        if (lit === entry.matched && entry.dimmedOnce) continue
        entry.matched = lit
        entry.dimmedOnce = true
        setDim(entry)
        if (!entry.hidden) {
          restPose(
            entry,
            { pop: 0, matched: lit },
            entry.position,
            entry.quaternion,
          )
          sync(entry)
        }
      }
      for (const mesh of [
        ...shellMeshes,
        spineMesh,
        frontMesh,
        ...wallMeshes,
      ]) {
        mesh.geometry.getAttribute('aDim').needsUpdate = true
      }
    },
    /** Hides a case's instances (its own meshes are drawn instead) or shows them again. */
    setHidden(id, hidden) {
      const entry = byId.get(id)
      if (!entry || entry.hidden === hidden) return
      entry.hidden = hidden
      if (!hidden) {
        restPose(
          entry,
          { pop: 0, matched: entry.matched },
          entry.position,
          entry.quaternion,
        )
      }
      sync(entry)
    },
    /**
     * Redraws one game's tile of the covers atlas with a loaded cover (the
     * Playing game's, on the easel, which shows without being hovered).
     */
    paintFront(id, image) {
      const entry = byId.get(id)
      const ctx = frontAtlas.canvas.getContext?.('2d')
      if (!entry?.frontRect || !ctx || !image?.width) return
      const { x, y, width, height } = entry.frontRect
      ctx.save()
      ctx.beginPath()
      ctx.rect(x, y, width, height)
      ctx.clip()
      ctx.clearRect(x, y, width, height)
      ctx.translate(x, y)
      drawCaseFront(ctx, {
        kind: entry.kind,
        item: entry.item,
        number: entry.number,
        tint: entry.tint,
        width,
        height,
        image,
        scratch: (w, h) => makeCanvas(w, h),
      })
      ctx.restore()
      frontTexture.needsUpdate = true
    },
    /**
     * Gives a game's cover to the art that uses its colours: a Switch 2 spine
     * carries it across, an N64 box takes its colour for the strip, the card
     * and the front. Redraws that game's tiles and returns true if anything
     * changed (the caller invalidates a demand-driven frame).
     */
    applyCover(id, image) {
      const entry = byId.get(id)
      if (!entry || !image?.width) return false
      if (entry.kind !== 'switch2' && entry.kind !== 'n64') return false
      entry.coverImage = image
      if (entry.kind === 'n64') {
        const tint = coverTint(image, makeCanvas)
        if (tint) {
          entry.tint = tint
          entry.shellMesh.setColorAt(entry.shellSlot, cardColour(entry))
          entry.shellMesh.instanceColor.needsUpdate = true
        }
      }
      const ctx = spineAtlas.canvas.getContext?.('2d')
      if (!ctx) return false
      const { x, y, width, height } = spineAtlas.packed.rects[entry.spineSlot]
      ctx.save()
      ctx.beginPath()
      ctx.rect(x, y, width, height)
      ctx.clip()
      ctx.clearRect(x, y, width, height)
      ctx.translate(x, y)
      spineDraw(entry, entry.spineArt)(ctx, width, height)
      ctx.restore()
      spineTexture.needsUpdate = true
      return true
    },
    createMovingCase,
    dispose: track.dispose,
  }
}
