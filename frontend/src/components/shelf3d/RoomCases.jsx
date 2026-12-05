import { useFrame, useThree } from '@react-three/fiber'
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import * as THREE from 'three'
import { createCoverCache } from '../../lib/coverCache.js'
import { ART_FONTS } from '../../lib/roomCaseArt.js'
import { snap, step } from '../../lib/spring.js'
import { usePrefersReducedMotion } from '../../lib/usePrefersReducedMotion.js'
import { disposeCover, loadCover } from './coverLoader.js'
import { buildBookcase, planBookcase } from './room/buildBookcase.js'
import { buildCaseRig, restPose, showDistance } from './room/caseShells.js'
import {
  useShelfSelectionActions,
  useShelfSelectionState,
} from './SelectionContext.jsx'
import { useCoverTexture } from './useCoverTexture.js'

/** A hover asks for the cover only after this long, so a sweep requests none. */
const HOVER_COVER_MS = 150
/** Pointer travel (px, down to up) above which a click is a drag. */
const DRAG_PX = 4
/** Close enough to rest: snap and stop stepping so an idle shelf costs nothing. */
const REST_DISTANCE = 1e-3
const REST_SPEED = 1e-2
/** How far a shown case floats off its slot, side to side wobble (radians). */
const SHOW_WOBBLE = 0.07
const NO_NUMBERS = new Map()

/** A cross-origin-clean image, or null if it fails (IGDB allows CORS). */
function loadImage(url) {
  return new Promise((resolve) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = url
  })
}

/** Resolves once the document's fonts, and the art's, are loaded. */
async function artFontsReady() {
  const set = typeof document === 'undefined' ? null : document.fonts
  if (!set) return
  try {
    await Promise.all([set.ready, ...ART_FONTS.map((font) => set.load(font))])
  } catch {
    // A font that fails to load falls back to the stack; draw anyway.
  }
}

/** What the plan and the art read: when it changes, the bookcase is rebuilt. */
function artKey(items, numbers) {
  return items
    .map((i) =>
      [
        i.id,
        i.platform,
        i.status,
        i.title,
        i.year,
        i.favorite,
        numbers.get(i.id),
      ].join(),
    )
    .join('|')
}

const _pos = new THREE.Vector3()
const _quat = new THREE.Quaternion()
const _showPos = new THREE.Vector3()
const _showQuat = new THREE.Quaternion()
const _dir = new THREE.Vector3()
const _up = new THREE.Vector3()
const _right = new THREE.Vector3()
const _parentQuat = new THREE.Quaternion()
const _turn = new THREE.Quaternion()
const _wobble = new THREE.Quaternion()
const _euler = new THREE.Euler()
const Y = new THREE.Vector3(0, 1, 0)

/**
 * The cozy room's bookcase and every game's case (#741), inside the canvas.
 * Takes the page's `items` (all games in the current order: a search never
 * moves one), `numbers` and `matched` (`matchSet`: lit ids, or null for all).
 * Needs a `SelectionProvider`. Heavy: only from `RoomScene`.
 *
 * The cases are instanced (`room/caseShells.js`); a hovered or selected case
 * is drawn as its own meshes while it moves. See `room/README.md`.
 *
 * @param {object} props
 * @param {Array<{ id: *, title: string, platform?: string, status?: string,
 *   year?: number|null, favorite?: boolean, cover_url?: string|null }>} props.items
 * @param {Map<*, number>} [props.numbers]
 * @param {Set<*>|null} [props.matched]
 */
function RoomCases({ items, numbers = NO_NUMBERS, matched = null }) {
  const reduced = usePrefersReducedMotion()
  const { hoveredId, selectedId } = useShelfSelectionState()
  const { hover, unhover, select, deselect } = useShelfSelectionActions()
  const key = artKey(items, numbers)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const plan = useMemo(() => planBookcase(items), [key])

  const [rig, setRig] = useState(null)

  // The furniture, now; disposed with its inputs. (Under StrictMode the first
  // cleanup disposes a build that is then used again: three re-uploads it.)
  const bookcase = useMemo(() => buildBookcase(plan), [plan])
  useEffect(() => () => bookcase.dispose(), [bookcase])

  // The cases, once the fonts are in: the spines are drawn into one atlas.
  useEffect(() => {
    let cancelled = false
    let built = null
    artFontsReady().then(() => {
      if (cancelled) return
      built = buildCaseRig({ plan, numbers })
      setRig(built)
    })
    return () => {
      cancelled = true
      setRig(null)
      built?.dispose()
    }
    // `numbers` is part of `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan])

  // Switch 2 spines carry the cover and N64 boxes take its colour: load those
  // covers a few at a time once the cases stand, and redraw each tile.
  useEffect(() => {
    if (!rig) return undefined
    let cancelled = false
    const queue = items.filter(
      (item) =>
        item.cover_url &&
        ['switch2', 'n64'].includes(rig.byId.get(item.id)?.kind),
    )
    const next = async () => {
      while (!cancelled && queue.length) {
        const item = queue.shift()
        const image = await loadImage(item.cover_url)
        if (!cancelled && image) rig.applyCover(item.id, image)
      }
    }
    Promise.all([next(), next(), next()])
    return () => {
      cancelled = true
    }
    // `items` changing rebuilds the rig through `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rig])

  useEffect(() => {
    rig?.setMatched(matched)
  }, [rig, matched])

  // One cache per scene: its covers are disposed when the scene unmounts.
  const [covers] = useState(() =>
    createCoverCache({ load: loadCover, dispose: disposeCover }),
  )
  useEffect(() => () => covers.clear(), [covers])

  const itemById = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items],
  )

  // The Playing game stands face-out on the easel, so its cover loads at once.
  const playingCover = useCoverTexture(itemById.get(plan.playingId), {
    active: rig != null,
    cache: covers,
  })
  useEffect(() => {
    if (playingCover) rig?.paintFront(plan.playingId, playingCover.image)
  }, [rig, plan, playingCover])

  // Hover does not count while a case is selected (the pull would cut through it).
  const activeId = selectedId ?? hoveredId
  const [track, setTrack] = useState({ active: null, ids: [] })
  if (track.active !== activeId) {
    setTrack({
      active: activeId,
      ids:
        activeId == null || track.ids.includes(activeId)
          ? track.ids
          : [...track.ids, activeId],
    })
  }
  const activeRef = useRef(activeId)
  useEffect(() => {
    activeRef.current = activeId
  }, [activeId])
  const selectedRef = useRef(selectedId)
  useEffect(() => {
    selectedRef.current = selectedId
  }, [selectedId])
  const onRest = (id) => {
    if (activeRef.current === id) return
    setTrack((t) => ({ ...t, ids: t.ids.filter((x) => x !== id) }))
  }
  const show = useRef(new Map())

  const handlers = useMemo(() => {
    if (!rig) return null
    const idOf = (e) => rig.idAt(e.object, e.instanceId)
    return {
      onPointerOver: (e) => {
        const id = idOf(e)
        if (id == null || !rig.byId.get(id).matched) return
        e.stopPropagation()
        if (selectedRef.current != null) return
        hover(id)
        document.body.style.cursor = 'pointer'
      },
      onPointerOut: (e) => {
        const id = idOf(e)
        if (id == null) return
        unhover(id)
        document.body.style.cursor = ''
      },
      onClick: (e) => {
        const id = idOf(e)
        // A dimmed case is not pickable: a click on it is a click on empty space.
        if (id == null || !rig.byId.get(id).matched) {
          deselect()
          return
        }
        e.stopPropagation()
        // R3F fires click wherever the pointer went; a drag is not a pick.
        if (e.delta > DRAG_PX) return
        select(id)
      },
    }
  }, [rig, hover, unhover, select, deselect])

  useEffect(
    () => () => {
      document.body.style.cursor = ''
    },
    [],
  )

  const movingIds = rig ? track.ids.filter((id) => rig.byId.has(id)) : []
  return (
    <>
      {bookcase && (
        <primitive object={bookcase.group}>
          {rig &&
            rig.shellMeshes.map((mesh) => (
              <primitive key={mesh.uuid} object={mesh} {...handlers} />
            ))}
          {rig && <primitive object={rig.spineMesh} />}
          {rig && <primitive object={rig.frontMesh} />}
          {rig &&
            movingIds.map((id) => (
              <MovingCase
                key={id}
                rig={rig}
                entry={rig.byId.get(id)}
                item={itemById.get(id)}
                active={activeId === id}
                selected={selectedId === id}
                reduced={reduced}
                covers={covers}
                show={show}
                onRest={onRest}
                handlers={handlers}
              />
            ))}
        </primitive>
      )}
      <Veil show={show} />
      <DevStats />
    </>
  )
}

export default memo(RoomCases)

/**
 * One case drawn as its own meshes while it moves: hover slides it out and
 * turns it on a spring; a selection flies it to the middle of the frame, its
 * cover to the camera. Its instances are hidden for as long as it lives, and
 * it asks `onRest` to be dropped once it is back home and nothing is hovered.
 */
function MovingCase({
  rig,
  entry,
  item,
  active,
  selected,
  reduced,
  covers,
  show,
  onRest,
  handlers,
}) {
  const moving = useMemo(() => rig.createMovingCase(entry), [rig, entry])
  const motion = useRef({ pop: 0, vpop: 0, fly: 0, vfly: 0 })
  const cover = useCoverTexture(item, {
    active: active || selected,
    delayMs: selected ? 0 : HOVER_COVER_MS,
    cache: covers,
  })

  useLayoutEffect(() => {
    rig.setHidden(entry.id, true)
    return () => rig.setHidden(entry.id, false)
  }, [rig, entry])
  useEffect(() => {
    moving.setCover(cover)
  }, [moving, cover])
  useEffect(
    () => () => {
      show.current.delete(entry.id)
      moving.dispose()
    },
    [moving, entry, show],
  )

  useFrame((state, dt) => {
    const m = motion.current
    const move = reduced ? snap : step
    const goalPop = active || selected ? 1 : 0
    const goalFly = selected ? 1 : 0
    const p = move(m.pop, m.vpop, goalPop, dt)
    const f = move(m.fly, m.vfly, goalFly, dt)
    m.pop = p.value
    m.vpop = p.velocity
    m.fly = f.value
    m.vfly = f.velocity
    const group = moving.group
    restPose(entry, { pop: m.pop, matched: true }, _pos, _quat)
    if (m.fly > 1e-4) {
      const parent = group.parent
      parent.updateWorldMatrix(true, false)
      const cam = state.camera
      cam.updateMatrixWorld()
      const tall = Math.max(entry.size[1], entry.size[2] * 0.8)
      const dist = showDistance(cam.fov, tall, cam.near)
      const frameH = 2 * dist * Math.tan((cam.fov * Math.PI) / 360)
      cam.getWorldDirection(_dir)
      _up.setFromMatrixColumn(cam.matrixWorld, 1)
      _right.setFromMatrixColumn(cam.matrixWorld, 0)
      // On a wide stage the drawer covers its right edge: float left of centre.
      const side = cam.aspect > 1.2 ? -frameH * cam.aspect * 0.13 : 0
      _showPos
        .copy(cam.position)
        .addScaledVector(_dir, dist)
        .addScaledVector(_right, side)
        .addScaledVector(_up, frameH * 0.02)
      parent.worldToLocal(_showPos)
      // The cover (+x of the case) toward the camera, turned a little so the spine shows.
      _showQuat
        .copy(cam.quaternion)
        .multiply(
          _turn.setFromEuler(_euler.set(0.05, -Math.PI / 2 + 0.38, 0, 'YXZ')),
        )
      parent.getWorldQuaternion(_parentQuat).invert()
      _showQuat.premultiply(_parentQuat)
      if (!reduced && selected) {
        _showQuat.multiply(
          _wobble.setFromAxisAngle(
            Y,
            Math.sin(state.clock.elapsedTime * 0.7) * SHOW_WOBBLE,
          ),
        )
      }
      _pos.lerp(_showPos, m.fly)
      _quat.slerp(_showQuat, m.fly)
      show.current.set(entry.id, { fly: m.fly, dist })
    }
    group.position.copy(_pos)
    group.quaternion.copy(_quat)
    moving.updateClip(m.fly < 0.2)
    const resting =
      Math.abs(m.pop - goalPop) < REST_DISTANCE &&
      Math.abs(m.fly - goalFly) < REST_DISTANCE &&
      Math.abs(m.vpop) < REST_SPEED &&
      Math.abs(m.vfly) < REST_SPEED
    if (resting) {
      m.pop = goalPop
      m.vpop = 0
      m.fly = goalFly
      m.vfly = 0
      if (goalFly === 0) show.current.delete(entry.id)
      if (goalPop === 0) onRest(entry.id)
    }
  })

  return <primitive object={moving.group} {...handlers} />
}

/**
 * The simple dim behind a shown case (the depth-of-field focus pull is story
 * #744): a black sheet just behind it, drawn over the room, fading in with
 * the case's flight.
 */
function Veil({ show }) {
  const mesh = useRef(null)
  const material = useRef(null)
  useFrame((state) => {
    let amount = 0
    let dist = 8
    for (const value of show.current.values()) {
      if (value.fly >= amount) {
        amount = value.fly
        dist = value.dist
      }
    }
    const veil = mesh.current
    veil.visible = amount > 0.002
    if (!veil.visible) return
    const cam = state.camera
    cam.getWorldDirection(_dir)
    const d = dist + 1.2
    veil.position.copy(cam.position).addScaledVector(_dir, d)
    veil.quaternion.copy(cam.quaternion)
    const h = 2 * d * Math.tan((cam.fov * Math.PI) / 360) * 1.6
    veil.scale.set(h * cam.aspect, h, 1)
    material.current.opacity = 0.62 * amount
  })
  return (
    <mesh ref={mesh} visible={false} renderOrder={5}>
      <planeGeometry args={[1, 1]} />
      <meshBasicMaterial
        ref={material}
        color={0x07051c}
        transparent
        depthWrite={false}
        toneMapped={false}
      />
    </mesh>
  )
}

/** A dev-only line in the console: draw calls and triangles, with `?hud=1`. */
function DevStats() {
  const gl = useThree((s) => s.gl)
  const last = useRef(0)
  const on =
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('hud') === '1'
  useFrame((state) => {
    if (!on || state.clock.elapsedTime - last.current < 2) return
    last.current = state.clock.elapsedTime
    const { calls, triangles } = gl.info.render
    console.info(`[room] draw calls ${calls}, triangles ${triangles}`)
  })
  return null
}
