import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useShelfSelectionState } from './SelectionContext.jsx'
import { artFontsReady } from './RoomCases.jsx'
import { instancedLook } from './room/caseShells.js'
import {
  LEDGE,
  WALL_PAGE_MAX,
  isWideCover,
  placeCard,
  tagBoxes,
  wallBasis,
  wallHighlight,
  wallPoint,
} from './room/coverWall.js'
import {
  STICKER_TILES,
  TAG_PX,
  TILE_H,
  buildStickerAtlas,
  buildTagAtlas,
  tagFields,
} from './room/tagAtlas.js'
import { createTracker } from './room/tracker.js'

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0)
const _m = new THREE.Matrix4()
const _p = new THREE.Vector3()
const _s = new THREE.Vector3()
const _b = new THREE.Matrix4()
const _v1 = new THREE.Vector3()
const _v2 = new THREE.Vector3()
const _v3 = new THREE.Vector3()

/** The wall plane's orientation: right, up, and the camera's side as +z (a plane faces the camera). */
function wallQuaternion(out = new THREE.Quaternion()) {
  const { right, up, dir } = wallBasis()
  _b.makeBasis(
    _v1.fromArray(right),
    _v2.fromArray(up),
    _v3.fromArray(dir).negate(),
  )
  return out.setFromRotationMatrix(_b)
}

/** The sticker quads: the heart's size, the ribbon's, and how far the heart sits in from the corner. */
const HEART = 0.52
const RIBBON = 0.95
const HEART_INSET = 0.16

/** Writes a plane's matrix: centre `(u, v)` and `depth` (toward the camera is negative), `w` by `h`. */
function setPlane(mesh, i, u, v, depth, w, h, quat) {
  _p.fromArray(wallPoint(u, v, depth))
  _m.compose(_p, quat, _s.set(w, h, 1))
  mesh.setMatrixAt(i, _m)
}

/** An instanced plane mesh with an atlas `map` and a per-instance rectangle, for `count` quads. */
function atlasQuads(track, count, map) {
  const geometry = track.geometry(new THREE.PlaneGeometry(1, 1))
  geometry.setAttribute(
    'aUv',
    new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4),
  )
  geometry.setAttribute(
    'aDim',
    new THREE.InstancedBufferAttribute(new Float32Array(count), 1),
  )
  const material = track.material(
    instancedLook(
      new THREE.MeshBasicMaterial({
        map,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
      { atlas: true },
    ),
  )
  const mesh = track.instanced(
    new THREE.InstancedMesh(geometry, material, count),
  )
  mesh.frustumCulled = false
  mesh.raycast = () => {}
  mesh.renderOrder = 2
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, ZERO)
  return mesh
}

/**
 * The cover wall's furniture and paper (#758), inside the canvas: three
 * ledges, a tag under every cover (status mark, rating, ×N, Key or Code) with
 * the title under it, and the heart and ribbon stickers. Each is one instanced
 * mesh, three draw calls with the ledges' fourth; nothing here is a DOM
 * element over the canvas. The tags and stickers come from small atlases drawn
 * on the canvas (`room/tagAtlas.js`) and show once the covers have landed and
 * no case is shown. It also puts the hover card and the keyboard ring (DOM
 * nodes, `WallCard`) beside the highlighted cover, each frame, with no React
 * render.
 *
 * @param {object} props
 * @param {ReturnType<import('./room/coverWall.js').layoutWall>|null} props.wall
 * @param {Array<object>} props.items
 * @param {Map<*, number>} props.numbers
 * @param {{ current: { amount: number, landed: boolean } }} props.status The wall's flight (`RoomCases`).
 * @param {{ current: HTMLElement|null }} props.cardRef The hover card's node.
 * @param {{ current: HTMLElement|null }} props.ringRef The keyboard ring's node.
 * @param {*} [props.focusId] The keyboard's highlighted cover.
 * @param {boolean} [props.ring] The keyboard is in the wall: draw the ring.
 */
export default function CoverWall({
  wall,
  items,
  numbers,
  status,
  cardRef,
  ringRef,
  focusId = null,
  ring = false,
}) {
  const invalidate = useThree((s) => s.invalidate)
  const stagePx = useThree((s) => s.size.width)
  const selection = useShelfSelectionState()
  const itemById = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items],
  )
  const highlight = wallHighlight(wall, { ...selection, focusId })
  const live = useRef({ highlight, selected: selection.selectedId, ring, wall })
  useEffect(() => {
    live.current = { highlight, selected: selection.selectedId, ring, wall }
    invalidate()
  }, [highlight, selection.selectedId, ring, wall, invalidate])

  const previous = useRef(null)
  const parts = useMemo(() => buildParts(), [])

  useEffect(() => {
    const { group, track } = parts
    return () => {
      group.remove(...group.children)
      track.dispose()
    }
  }, [parts])

  // The sticker atlas, once.
  useEffect(() => {
    drawStickerAtlas(parts)
    invalidate()
  }, [parts, invalidate])

  // The ledges, for this page's rows.
  useEffect(() => {
    writeLedges(parts.ledges, wall?.ledges ?? [])
    invalidate()
  }, [parts, wall, invalidate])

  // The tags and stickers for this page. Drawn after the fonts load; whether a
  // cover is wide enough for the word and the number depends on the canvas's width.
  useEffect(() => {
    if (!wall) return undefined
    let cancelled = false
    artFontsReady().then(() => {
      if (cancelled) return
      const rows = wall.slots.map((slot) => {
        const item = itemById.get(slot.id)
        return {
          slot,
          fields: item ? tagFields(item, numbers.get(slot.id)) : null,
        }
      })
      writePaper(parts, previous, rows, wall, stagePx)
      invalidate()
    })
    return () => {
      cancelled = true
    }
  }, [parts, wall, itemById, numbers, stagePx, invalidate])

  const slotById = useMemo(
    () => new Map((wall?.slots ?? []).map((slot) => [slot.id, slot])),
    [wall],
  )
  const slotsRef = useRef(slotById)
  useEffect(() => {
    slotsRef.current = slotById
  }, [slotById])

  useFrame(({ camera, size }) => {
    const now = live.current
    const shown = stepWallParts(parts, status.current, now.selected)
    placeOverlay({
      card: cardRef.current,
      ring: ringRef.current,
      slot:
        shown && now.highlight != null
          ? slotsRef.current.get(now.highlight)
          : null,
      ringOn: now.ring,
      camera,
      size,
    })
  })

  return <primitive object={parts.group} />
}

/** The meshes: three ledges, the tags' and the stickers' quads, in one group. */
function buildParts() {
  const track = createTracker()
  const ledgeMaterial = track.material(
    new THREE.MeshStandardMaterial({
      color: 0xdddbec,
      roughness: 0.55,
      transparent: true,
      opacity: 0,
    }),
  )
  const ledges = track.instanced(
    new THREE.InstancedMesh(
      track.geometry(new THREE.BoxGeometry(1, 1, 1)),
      ledgeMaterial,
      3,
    ),
  )
  ledges.frustumCulled = false
  ledges.raycast = () => {}
  ledges.visible = false
  const tags = atlasQuads(track, WALL_PAGE_MAX, null)
  const stickers = atlasQuads(track, WALL_PAGE_MAX * 2, null)
  tags.visible = stickers.visible = false
  const group = new THREE.Group()
  group.name = 'cover-wall'
  group.add(ledges, tags, stickers)
  return {
    track,
    group,
    ledges,
    tags,
    stickers,
    ledgeMaterial,
    stickerUvs: null,
  }
}

/** Draws the sticker atlas (the heart and the ribbon) and puts it on the stickers. */
function drawStickerAtlas(parts) {
  const { stickers, track } = parts
  const { canvas, uvs } = buildStickerAtlas()
  stickers.material.map = track.canvasTexture(canvas)
  stickers.material.needsUpdate = true
  parts.stickerUvs = uvs
}

/** Stands a ledge under each row of the page; the rest are hidden. */
function writeLedges(ledges, rows) {
  const quat = wallQuaternion()
  ledges.count = Math.max(1, rows.length)
  for (let i = 0; i < 3; i++) {
    const row = rows[i]
    if (!row) {
      ledges.setMatrixAt(i, ZERO)
      continue
    }
    _p.fromArray(wallPoint(0, row.v, 0.12))
    _m.compose(_p, quat, _s.set(row.w, LEDGE.h, LEDGE.d))
    ledges.setMatrixAt(i, _m)
  }
  ledges.instanceMatrix.needsUpdate = true
}

/**
 * Draws a page's tag atlas and lays its quads: a tag and title under each
 * cover, a heart at the top right of each favourite and the ribbon at the
 * upper left of each upcoming game (sticker slot `i`, and `WALL_PAGE_MAX + i`).
 * The previous page's tag texture is freed.
 */
function writePaper(parts, previous, rows, wall, stagePx) {
  const { tags, stickers, track } = parts
  const quat = wallQuaternion()
  const live = rows.filter((r) => r.fields)
  const atlas = buildTagAtlas(
    live.map((r) => ({ fields: r.fields, w: r.slot.w })),
    { wide: live.map((r) => isWideCover(r.slot.w, wall.view.halfW, stagePx)) },
  )
  const texture = track.canvasTexture(atlas.canvas)
  const first = tags.material.map == null
  tags.material.map = texture
  if (first) tags.material.needsUpdate = true
  previous.current?.dispose()
  previous.current = texture
  const uv = tags.geometry.getAttribute('aUv')
  uv.array.fill(0)
  for (let i = 0; i < WALL_PAGE_MAX; i++) tags.setMatrixAt(i, ZERO)
  const tagH = TILE_H / TAG_PX
  live.forEach(({ slot }, i) => {
    const { tag } = tagBoxes(slot)
    // The tile holds the tag and the title: its top is the tag's top.
    setPlane(
      tags,
      i,
      slot.u,
      tag.v + tag.h / 2 - tagH / 2,
      -0.03,
      slot.w,
      tagH,
      quat,
    )
    uv.array.set(atlas.uvs.subarray(i * 4, i * 4 + 4), i * 4)
  })
  uv.needsUpdate = true
  tags.instanceMatrix.needsUpdate = true

  const suv = stickers.geometry.getAttribute('aUv')
  const tiles = parts.stickerUvs
  suv.array.fill(0)
  for (let i = 0; i < WALL_PAGE_MAX * 2; i++) stickers.setMatrixAt(i, ZERO)
  live.forEach(({ slot, fields }, i) => {
    const front = -(slot.t / 2) - 0.025
    if (fields.favourite && tiles) {
      const at = STICKER_TILES.heart * 4
      suv.array.set(tiles.subarray(at, at + 4), i * 4)
      setPlane(
        stickers,
        i,
        slot.u + slot.w / 2 - HEART_INSET,
        slot.v + slot.h / 2 - HEART_INSET,
        front,
        HEART,
        HEART,
        quat,
      )
    }
    if (fields.upcoming && tiles) {
      const at = STICKER_TILES.ribbon * 4
      suv.array.set(tiles.subarray(at, at + 4), (WALL_PAGE_MAX + i) * 4)
      setPlane(
        stickers,
        WALL_PAGE_MAX + i,
        slot.u - slot.w / 2 + RIBBON / 2,
        slot.v + slot.h / 2 - RIBBON / 2,
        front - 0.005,
        RIBBON,
        RIBBON,
        quat,
      )
    }
  })
  suv.needsUpdate = true
  stickers.instanceMatrix.needsUpdate = true
}

/**
 * Each frame: the ledges fade in with the flight, the tags and stickers show
 * once the covers have landed and no case is shown. Returns whether they show.
 */
function stepWallParts(parts, status, selected) {
  const { ledges, tags, stickers, ledgeMaterial } = parts
  const shown = status.landed && selected == null
  tags.visible = shown
  stickers.visible = shown
  ledgeMaterial.opacity = status.amount
  ledges.visible = status.amount > 0.01
  return shown
}

const _c = new THREE.Vector3()

/**
 * Puts the hover card beside the highlighted cover and the keyboard ring on it,
 * from the cover's corners projected through the camera (so they follow the
 * pointer parallax). Both nodes are written directly: this runs every drawn
 * frame and costs no React render.
 */
export function placeOverlay({ card, ring, slot, ringOn, camera, size }) {
  if (!slot) {
    if (card) card.style.visibility = 'hidden'
    if (ring) ring.style.visibility = 'hidden'
    return
  }
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const du of [-0.5, 0.5]) {
    for (const dv of [-0.5, 0.5]) {
      _c.fromArray(
        wallPoint(slot.u + du * slot.w, slot.v + dv * slot.h, -slot.t / 2),
      )
      _c.project(camera)
      const x = ((_c.x + 1) / 2) * size.width
      const y = ((1 - _c.y) / 2) * size.height
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  const rect = { left, top, right, bottom }
  if (card) {
    const at = placeCard(
      rect,
      { width: card.offsetWidth, height: card.offsetHeight },
      size,
    )
    card.style.transform = `translate3d(${Math.round(at.x)}px, ${Math.round(at.y)}px, 0)`
    card.style.visibility = 'visible'
  }
  if (ring) {
    if (ringOn) {
      Object.assign(ring.style, {
        visibility: 'visible',
        width: `${Math.round(right - left) + 8}px`,
        height: `${Math.round(bottom - top) + 8}px`,
        transform: `translate3d(${Math.round(left) - 4}px, ${Math.round(top) - 4}px, 0)`,
      })
    } else ring.style.visibility = 'hidden'
  }
}
