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
import { buildAtlas } from './spineAtlas.js'
import { createTracker, makeCanvas } from './tracker.js'
import { snap, step } from '../../../lib/spring.js'
import { isDimmable } from '../../../lib/shelf.js'

/**
 * How far a hovered N64 or keep case slides straight out of its slot, in room
 * units (1 = 10 cm): 4.5 cm, spine still square to the viewer, with no turn.
 */
export const HOVER_SLIDE = 0.45
/**
 * A hovered Switch or Switch 2 case is only 1.1 cm thick, so a plain slide
 * barely shows (#1248). It slides `slide` and yaws `turn` radians about its
 * left edge (`entry.pivotX`), negative so the right edge, and with it the
 * cover, comes toward the viewer; the cut at its right-hand neighbour hides
 * where it would pass through.
 */
const THIN_HOVER = { slide: 0.6, turn: -0.49 }
/** The share of a pick's flight spent coming all the way out of the slot. */
export const OUT_PART = 0.42
/** A pick's flight takes about this long, seconds. */
const FLY_SECONDS = 0.7
/** The Playing game on its easel lifts out along its `out` vector by this much. */
const FACE_LIFT = 0.22
/** A stand-up case, fully out, clears the shelf's front by its depth times this. */
const FULL_OUT = 1.04

// Critically damped springs (`lib/spring.js`): omega = sqrt(stiffness), and a
// critically damped spring is within 1% after about 4.6 / omega seconds.
const settle = (seconds) => {
  const stiffness = (4.6 / seconds) ** 2
  return { stiffness, damping: 2 * Math.sqrt(stiffness) }
}
/** The hover slide takes about 0.2 s. */
export const HOVER_SPRING = settle(0.2)
/** A pick's flight takes about `FLY_SECONDS`. */
export const FLY_SPRING = settle(FLY_SECONDS)

const smooth = (t) => {
  const k = Math.min(1, Math.max(0, t))
  return k * k * (3 - 2 * k)
}

/**
 * How far a hovered case of `kind` has slid and turned at `pop` (0 to 1):
 * Switch and Switch 2 slide `THIN_HOVER.slide` and turn `THIN_HOVER.turn`
 * (radians, about the case's left edge); every other kind slides
 * `HOVER_SLIDE` straight out and does not turn.
 */
export function hoverTarget(pop = 1, kind = 'n64') {
  const { slide, turn } =
    kind === 'switch' || kind === 'switch2'
      ? THIN_HOVER
      : { slide: HOVER_SLIDE, turn: 0 }
  // `|| 0` turns the -0 of a zero turn (0 * negative) into 0.
  return { slide: slide * pop, turn: turn * pop || 0 }
}

/**
 * The two parts of a pick's flight at `fly` (0 to 1): `out`, the case coming
 * all the way out of its slot over the first `OUT_PART` of the flight
 * (smoothstep), and `move`, the turn to the camera and the flight to the show
 * pose over the rest (smoothstep). While `out` is under 1, `move` is 0.
 */
export function flightPhases(fly) {
  return {
    out: smooth(fly / OUT_PART),
    move: smooth((fly - OUT_PART) / (1 - OUT_PART)),
  }
}

/**
 * The flight's parts for a case of `mode`: a stand-up case comes out first
 * (`flightPhases`); the Playing game on its easel has nothing to come out of,
 * so it flies over the whole flight.
 */
export function flightFor(mode, fly) {
  return mode === 'stand' ? flightPhases(fly) : { out: 0, move: smooth(fly) }
}

/**
 * Whether a moving case's cut against its right-hand neighbour is on. A thin
 * stand-up case stays cut while it is yawed (`out` under 1: hovered, or coming
 * out of its slot); once square it is off, as on the show flight. Every other
 * case is cut only for the first 0.2 of a flight.
 *
 * @param {{ mode: string, kind: string }} entry
 * @param {{ fly: number }} motion
 */
export function clipWanted(entry, { fly }) {
  const thin =
    entry.mode === 'stand' &&
    (entry.kind === 'switch' || entry.kind === 'switch2')
  return thin ? flightFor(entry.mode, fly).out < 1 : fly < 0.2
}

/**
 * Where a case's spring is headed: popped out while hovered or selected, flown
 * to the show pose while selected. `held` keeps the flight at 0: the camera is
 * still moving to the case's section, and the case comes out only after it.
 */
export function caseGoals({ active, selected, held = false }) {
  return {
    pop: active || selected ? 1 : 0,
    fly: selected && !held ? 1 : 0,
  }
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
  const p = move(motion.pop, motion.vpop, goals.pop, dt, HOVER_SPRING)
  const f = move(motion.fly, motion.vfly, goals.fly, dt, FLY_SPRING)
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

/** How far a finished game is dimmed by Dim finished: less than a search miss. */
export const FINISHED_DIM = 0.55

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
const Z = new THREE.Vector3(0, 0, 1)
const Y = new THREE.Vector3(0, 1, 0)
const _tilt = new THREE.Quaternion()

/** The spine and front face rectangles of a case, inset from its box. */
function facesOf(kind, size) {
  const inset = INSET[kind]
  return {
    spineW: size[0] - inset * 2,
    spineH: size[1] - inset * 2,
    frontW: size[2] - inset * 2,
    frontH: size[1] - inset * 2,
  }
}

const _e = new THREE.Euler()

/**
 * A case's pose at rest or part-way through a hover or a pick, in the
 * bookcase's frame. A stand-up case slides out of its slot (`hoverTarget`: an
 * N64 straight out, a Switch or Switch 2 out and turned about its left edge; a
 * pick, `out` 0 to 1, takes it the rest of the way out and turns it back
 * square); the Playing game lifts off the easel. An unmatched case sits
 * `RECESS_Z` further back. Writes `position` and `quaternion`.
 *
 * @param {ReturnType<import('./buildBookcase.js').planBookcase>['entries'][number]} entry
 * @param {{ pop?: number, out?: number, matched?: boolean }} state `pop` is
 *   the hover, 0 to 1; `out` is how far a pick has brought it out of the slot.
 * @param {THREE.Vector3} position
 * @param {THREE.Quaternion} quaternion
 */
export function restPose(
  entry,
  { pop = 0, out = 0, matched = true },
  position,
  quaternion,
) {
  const [hx, hy, hz] = entry.home
  if (entry.mode === 'stand') {
    const { slide, turn } = hoverTarget(pop, entry.kind)
    const full = entry.size[2] * FULL_OUT
    const z = hz + slide + (full - slide) * out - (matched ? 0 : RECESS_Z)
    const yaw = turn * (1 - out)
    // Turned about the left edge's vertical line (through the case's depth centre).
    const dx = hx - entry.pivotX
    position.set(entry.pivotX + dx * Math.cos(yaw), hy, z - dx * Math.sin(yaw))
    quaternion.setFromAxisAngle(Y, yaw)
    quaternion.multiply(_tilt.setFromAxisAngle(Z, -entry.tilt))
  } else {
    const [ox, oy, oz] = entry.out
    const len = Math.hypot(ox, oy, oz)
    const k = (pop * FACE_LIFT) / len
    position.set(hx + ox * k, hy + oy * k, hz + oz * k)
    quaternion.setFromEuler(_e.set(...entry.euler, 'XYZ'))
  }
}

/** Makes a ray pass through `object` (`on` false) or restores its own hit test. */
function setRaycast(object, on) {
  if (on) delete object.raycast
  else object.raycast = NO_RAYCAST
}
const NO_RAYCAST = () => {}

/**
 * Adds a per-instance dim and, optionally, a per-instance atlas rectangle, to
 * a standard material's program. `aDim` (0 lit, 1 dimmed) darkens and
 * desaturates the colour; `aUv` (u, v, du, dv) maps a plane into the atlas.
 */
function instancedLook(material, { atlas }) {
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

/** The record sheet's panel on a wide stage: `w-80` (320 px) and its 12 px inset (`RoomPanel`); the case stays clear of it. */
const SHEET_WIDTH_PX = 320
export const SHEET_PANEL_PX = SHEET_WIDTH_PX + 12
/**
 * Below `lg` the sheet is a bottom sheet of up to 64% of the viewport, over a
 * stage that is 3:4 on a phone (about 62% of the viewport): at the sheet's
 * tallest, this share of the stage's height stays above it. The case floats
 * in that part, with its middle at the middle of it.
 */
const SHEET_FREE = 0.55

/**
 * Where a shown case floats, in camera terms: `dist` in front of the eye, so
 * its tall side fills about `fill` of the stage's height, then `right` and `up`
 * (world units at that distance). On a wide stage the case is centred in the
 * part left of the panel (`SHEET_PANEL_PX`, 332 px), so `right` is -`SHEET_PANEL_PX / 2` px in
 * world units; without a side panel (below `lg`: the sheet is a bottom sheet) the case
 * is smaller and held up, in the part of the stage above the sheet.
 *
 * @param {object} input
 * @param {number} input.fov The camera's vertical field of view, degrees.
 * @param {number} input.width The stage's width, px.
 * @param {number} input.height The stage's height, px.
 * @param {number} input.tall The case's tall side.
 * @param {number} input.near The camera's near plane.
 * @param {number} [input.fill] Fraction of the stage's height.
 * @param {boolean} [input.sidePanel] The sheet is a side panel (from `lg`); otherwise a bottom sheet.
 * @returns {{ dist: number, frameH: number, right: number, up: number }}
 */
export function showFrame({
  fov,
  width,
  height,
  tall,
  near,
  fill = 0.6,
  sidePanel = false,
}) {
  const aspect = width / Math.max(1, height)
  // Not a side panel: a bottom sheet, so the case is smaller and held up.
  const used = sidePanel ? fill : Math.min(fill, SHEET_FREE * 0.8)
  const dist = showDistance(fov, tall, near, used)
  const frameH = 2 * dist * Math.tan((fov * Math.PI) / 360)
  // The frame is `frameH * aspect` wide and `width` px across: the panel's
  // half width, as a share of it, is how far the middle of the free part sits
  // left of the frame's middle.
  const panel = sidePanel ? SHEET_PANEL_PX / 2 / width : 0
  return {
    dist,
    frameH,
    right: panel ? -frameH * aspect * panel : 0,
    up: sidePanel ? frameH * 0.02 : frameH * (0.5 - SHEET_FREE / 2),
  }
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

  const meshes = [...shellMeshes, spineMesh, frontMesh]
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
    e.frontLocal = e.frontSlot >= 0 ? frontLocal(e) : null
  }

  /** Writes one case's instances from its stored pose. */
  function sync(entry) {
    const mesh = entry.shellMesh
    if (entry.hidden) {
      mesh.setMatrixAt(entry.shellSlot, ZERO)
      spineMesh.setMatrixAt(entry.spineSlot, ZERO)
      if (entry.frontSlot >= 0) frontMesh.setMatrixAt(entry.frontSlot, ZERO)
    } else {
      _m.compose(entry.position, entry.quaternion, _one)
      mesh.setMatrixAt(entry.shellSlot, _m)
      spineMesh.setMatrixAt(
        entry.spineSlot,
        _local.multiplyMatrices(_m, entry.spineLocal),
      )
      if (entry.frontSlot >= 0) {
        frontMesh.setMatrixAt(
          entry.frontSlot,
          _local.multiplyMatrices(_m, entry.frontLocal),
        )
      }
    }
    mesh.instanceMatrix.needsUpdate = true
    spineMesh.instanceMatrix.needsUpdate = true
    if (entry.frontSlot >= 0) frontMesh.instanceMatrix.needsUpdate = true
  }

  /** 0 lit, 1 dimmed by a search, `FINISHED_DIM` dimmed as a finished game. */
  const dimOf = (entry) =>
    !entry.matched ? 1 : entry.dimFinished ? FINISHED_DIM : 0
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
  }

  for (const entry of entries) {
    restPose(entry, { pop: 0, matched: true }, entry.position, entry.quaternion)
    sync(entry)
  }

  /* ---- the hover proxy: an unseen box at a case's home slot ---- */
  /**
   * What answers the pointer for a case that has slid out (#1264). The moving
   * meshes sit where the case has slid and turned to, over its neighbours, so
   * hit-testing them makes the hover flicker between the two. This invisible
   * box stays in the case's slot (the pose it has at rest, recessed if it is
   * unmatched), names the game in `userData.caseId`, and takes the same
   * pointer handlers. `setPickable(false)` makes it a no-op for a ray.
   */
  function createHoverProxy(entry, holder = new THREE.Group()) {
    const own = createTracker()
    const mesh = new THREE.Mesh(
      own.geometry(new THREE.BoxGeometry(...entry.size)),
      own.material(new THREE.MeshBasicMaterial()),
    )
    mesh.name = `hover-${entry.id}`
    mesh.visible = false
    mesh.userData.caseId = entry.id
    // The holder takes the pointer handlers, like a moving case's group.
    holder.userData.caseId = entry.id
    holder.add(mesh)
    // Home pose, recessed while the case is dimmed; `place` runs again when a
    // search changes that.
    const place = () => {
      restPose(
        entry,
        { pop: 0, matched: entry.matched },
        mesh.position,
        mesh.quaternion,
      )
      holder.updateWorldMatrix(true, true)
    }
    place()
    return {
      mesh,
      holder,
      place,
      setPickable: (on) => setRaycast(mesh, on),
      dispose() {
        holder.remove(mesh)
        own.dispose()
      },
    }
  }

  /* ---- the moving case: its own meshes, with a cover face ---- */
  function createMovingCase(entry, group = new THREE.Group()) {
    const own = createTracker()
    group.name = `case-${entry.id}`
    // Pointer events on the moving meshes name their game here.
    group.userData.caseId = entry.id
    // Marks the moving group (not the hover proxy's holder) for the touch pick.
    group.userData.moving = true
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
      /** Redraws the front with the loaded cover (a decoded image). */
      setCover(image) {
        if (image && image.width) {
          paint(image)
          frontTex.needsUpdate = true
        }
      },
      /** Whether a ray can hit the moving meshes (a selected case only, #1264). */
      setPickable(on) {
        group.traverse((o) => {
          if (o !== group) setRaycast(o, on)
        })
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

  return {
    entries,
    byId,
    meshes,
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
      for (const mesh of [...shellMeshes, spineMesh, frontMesh]) {
        mesh.geometry.getAttribute('aDim').needsUpdate = true
      }
    },
    /** Dims the finished and abandoned cases (the toolbar's Dim finished). */
    setDimFinished(on) {
      for (const entry of entries) {
        const next = Boolean(on) && isDimmable(entry.item)
        if (next === entry.dimFinished) continue
        entry.dimFinished = next
        setDim(entry)
      }
      for (const mesh of [...shellMeshes, spineMesh, frontMesh]) {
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
    createHoverProxy,
    dispose: track.dispose,
  }
}
