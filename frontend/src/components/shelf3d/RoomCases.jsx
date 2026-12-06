import { useFrame, useThree } from '@react-three/fiber'
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import * as THREE from 'three'
import { createCoverCache } from '../../lib/coverCache.js'
import { ART_FONTS } from '../../lib/roomCaseArt.js'
import { usePrefersReducedMotion } from '../../lib/usePrefersReducedMotion.js'
import { disposeCover, loadCover } from './coverLoader.js'
import { buildBookcase, planBookcase } from './room/buildBookcase.js'
import {
  buildCaseRig,
  caseGoals,
  restPose,
  showDistance,
  stepCaseMotion,
} from './room/caseShells.js'
import {
  useShelfSelectionActions,
  useShelfSelectionState,
} from './SelectionContext.jsx'
import { ROOM_FOCUS } from './room/buildPostFx.js'
import { FOCUS_PRIORITY } from './room/motion.js'
import { shelfBounds } from './room/stages.js'
import { useCaseTouch } from './useCaseTouch.js'
import { useCoverTexture } from './useCoverTexture.js'

/** A hover asks for the cover only after this long, so a sweep requests none. */
const HOVER_COVER_MS = 150
/** Pointer travel (px, down to up) above which a click is a drag. */
const DRAG_PX = 4
const NO_NUMBERS = new Map()
/** The cover atlas's size in px by quality tier: a page of 33 covers (#758). */
export const WALL_ATLAS = {
  high: [2048, 1024],
  medium: [1536, 768],
  low: [1024, 512],
}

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
export async function artFontsReady() {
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
        i.disc_format,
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
const _euler = new THREE.Euler()

/**
 * The pointer handlers for the cases: over and out hover, a click picks. They
 * serve the instanced shells (the game is found by `instanceId`) and a moving
 * case's group (`userData.caseId`), so a case that has slid out keeps its
 * hover and a click on a selected case keeps it selected. A dimmed case is
 * deaf to hover, and a click on one is a click on empty space (deselects).
 *
 * @param {object} options
 * @param {ReturnType<typeof buildCaseRig>} options.rig
 * @param {{ hover: Function, unhover: Function, select: Function, deselect: Function }} options.actions
 * @param {() => *} options.getSelected The selected id, read at event time.
 * @param {() => boolean} [options.isTouch] Whether the last pointer was a
 *   finger. A finger gets no hover and no click here: `useCaseTouch` turns its
 *   taps into pull, show and put back, and a touch "click" would select at once.
 */
export function createCaseHandlers({
  rig,
  actions,
  getSelected,
  isTouch = () => false,
}) {
  const { hover, unhover, select, deselect } = actions
  const movingId = (e) => e.eventObject?.userData?.caseId ?? null
  const idOf = (e) => movingId(e) ?? rig.idAt(e.object, e.instanceId)
  // Lit, and on the cover wall when one is up (the room behind it is not a target).
  const pickable = (id) => {
    const entry = rig.byId.get(id)
    return entry.matched && (!rig.wallUp || entry.wallGoal === 1)
  }
  return {
    onPointerOver: (e) => {
      if (isTouch()) return
      const id = idOf(e)
      if (id == null) return
      const own = movingId(e) != null
      if (!own && !pickable(id)) return
      e.stopPropagation()
      if (getSelected() != null) return
      hover(id)
      document.body.style.cursor = 'pointer'
    },
    onPointerOut: (e) => {
      if (isTouch()) return
      const id = idOf(e)
      if (id == null) return
      // The instance of a case that has slid out is hidden: its "out" is not
      // the pointer leaving the case, which its moving meshes now answer for.
      if (movingId(e) == null && rig.byId.get(id).hidden) return
      unhover(id)
      document.body.style.cursor = ''
    },
    onClick: (e) => {
      if (isTouch()) return
      const id = idOf(e)
      const own = movingId(e) != null
      // A dimmed case is not pickable: a click on it is a click on empty space.
      if (id == null || (!own && !pickable(id))) {
        deselect()
        return
      }
      e.stopPropagation()
      // R3F fires click wherever the pointer went; a drag is not a pick.
      if (e.delta > DRAG_PX) return
      select(id)
    },
  }
}

/**
 * The cozy room's bookcase and every game's case (#741), inside the canvas.
 * Takes the page's `items` (all games in the current order: a search never
 * moves one), `numbers` and `matched` (`matchSet`: lit ids, or null for all).
 * Needs a `SelectionProvider`. Heavy: only from `RoomScene`.
 *
 * The cases are instanced (`room/caseShells.js`); a hovered or selected case
 * is drawn as its own meshes while it moves. The canvas renders on demand, so
 * everything that changes the picture calls `invalidate()`, and nothing does
 * while the scene is at rest. See `room/README.md`.
 *
 * @param {object} props
 * @param {Array<{ id: *, title: string, platform?: string, status?: string,
 *   year?: number|null, favorite?: boolean, cover_url?: string|null }>} props.items
 * @param {Map<*, number>} [props.numbers]
 * @param {Set<*>|null} [props.matched]
 * @param {{ current: { amount: number, dist: number } }} [props.focus] Where the
 *   show view's focus pull is written for the post-processing pass (`FocusPull`).
 * @param {ReturnType<import('./useStage.js').createStage>} [props.stage] The
 *   phone stages (#745): the plan and the shelf's bounds are written to it for
 *   the camera, and touch taps on the cases go through it.
 * @param {ReturnType<import('./room/coverWall.js').layoutWall>|null} [props.wall]
 *   The cover wall (#758): the page's covers fly from their shelf slots to its
 *   ledge slots (and back) through the instances' own matrices.
 * @param {{ current: object }} [props.wallStatus] Where the wall's
 *   `{ up, amount, landed }` is written each frame, for its tags and ledges.
 * @param {boolean} [props.dimFinished] Dim finished: finished covers on the wall dim.
 * @param {string} [props.tier] The quality tier's name, for the cover atlas's size.
 */
function RoomCases({
  items,
  numbers = NO_NUMBERS,
  matched = null,
  focus,
  stage = null,
  wall = null,
  wallStatus = null,
  dimFinished = false,
  tier = 'high',
}) {
  const reduced = usePrefersReducedMotion()
  const invalidate = useThree((s) => s.invalidate)
  const { hoveredId, selectedId } = useShelfSelectionState()
  const actions = useShelfSelectionActions()
  const key = artKey(items, numbers)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const plan = useMemo(() => planBookcase(items), [key])

  const [rig, setRig] = useState(null)

  // Where the bookcase stands, for the camera's shelf view and its pan.
  useEffect(() => {
    if (!stage) return undefined
    stage.setPlan(plan, shelfBounds(plan))
    return () => stage.setPlan(null, null)
  }, [stage, plan])

  // The furniture goes into a group that exists before the effect fills it, so
  // the cases can mount inside it; built and disposed by the effect itself
  // (once each, also under StrictMode's mount, cleanup, mount).
  const [shelf] = useState(() => new THREE.Group())
  useEffect(() => {
    const built = buildBookcase(plan, shelf)
    invalidate()
    return () => built.dispose()
  }, [plan, shelf, invalidate])

  // The cases, once the fonts are in: the spines are drawn into one atlas.
  useEffect(() => {
    let cancelled = false
    artFontsReady().then(() => {
      if (cancelled) return
      setRig(buildCaseRig({ plan, numbers }))
    })
    return () => {
      cancelled = true
      setRig(null)
    }
    // `numbers` is part of `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan])
  // Disposed after the commit that took its meshes out of the scene.
  useEffect(() => {
    if (!rig) return undefined
    invalidate()
    return () => rig.dispose()
  }, [rig, invalidate])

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
        if (!cancelled && image && rig.applyCover(item.id, image)) {
          rig.paintWallCover(item.id, image)
          invalidate()
        }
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
    if (!rig) return
    rig.setMatched(matched)
    invalidate()
  }, [rig, matched, invalidate])

  // One cache per scene: its covers are disposed when the scene unmounts.
  const [covers] = useState(() =>
    createCoverCache({ load: loadCover, dispose: disposeCover }),
  )
  useEffect(() => () => covers.clear(), [covers])

  const itemById = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items],
  )

  // The cover wall (#758). A new page gets its atlas (the other buffer, so the
  // page leaving keeps its covers while it flies home), then every case is sent
  // to its goal; the covers on the page load a few at a time and are drawn
  // into the atlas as they arrive.
  const show = useRef(new Map())
  const pageBuffer = useRef(0)
  const pageKey = useRef(null)
  const wallSize = WALL_ATLAS[tier] ?? WALL_ATLAS.high
  useEffect(() => {
    if (!rig) return undefined
    shelf.updateMatrixWorld(true)
    const toShelf = shelf.matrixWorld.clone().invert()
    const key = wall ? `${wall.ids.join('|')}@${wallSize.join('x')}` : null
    if (wall && key !== pageKey.current) {
      pageBuffer.current = pageBuffer.current === 0 ? 1 : 0
      rig.beginWallPage(pageBuffer.current, wall.slots, wallSize)
    }
    pageKey.current = key
    rig.setWall(wall, toShelf, reduced)
    invalidate()
    if (!wall) return undefined
    let cancelled = false
    const queue = wall.slots
      .map((slot) => itemById.get(slot.id))
      .filter((item) => item?.cover_url && !rig.byId.get(item.id)?.coverImage)
    const next = async () => {
      while (!cancelled && queue.length) {
        const item = queue.shift()
        const texture = await covers.get(item.id, item.cover_url)
        if (
          !cancelled &&
          texture?.image &&
          rig.paintWallCover(item.id, texture.image)
        ) {
          invalidate()
        }
      }
    }
    Promise.all([next(), next(), next()])
    return () => {
      cancelled = true
    }
  }, [rig, wall, wallSize, reduced, shelf, itemById, covers, invalidate])
  useEffect(() => {
    if (!rig) return
    rig.setWallDim(dimFinished)
    invalidate()
  }, [rig, dimFinished, invalidate])
  // The flights, one frame at a time while a case is on its way. The wall's
  // pull goes to the focus pass with the shown case's: the room dims and
  // blurs behind it.
  useFrame((state, dt) => {
    if (!rig) return
    const moving = rig.stepWall(dt, reduced)
    const status = rig.wallState()
    writeWall(wallStatus, status)
    if (status.amount > 0) {
      show.current.set('wall', { fly: status.amount, dist: ROOM_FOCUS })
    } else show.current.delete('wall')
    if (moving) invalidate()
  })

  // The Playing game stands face-out on the easel, so its cover loads at once.
  const playingCover = useCoverTexture(itemById.get(plan.playingId), {
    active: rig != null,
    cache: covers,
  })
  useEffect(() => {
    if (playingCover && rig) {
      rig.paintFront(plan.playingId, playingCover.image)
      invalidate()
    }
  }, [rig, plan, playingCover, invalidate])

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
  const selectedRef = useRef(selectedId)
  useEffect(() => {
    activeRef.current = activeId
    selectedRef.current = selectedId
    // A hover or selection change starts the springs.
    invalidate()
  }, [activeId, selectedId, invalidate])
  const onRest = (id) => {
    if (activeRef.current === id) return
    setTrack((t) => ({ ...t, ids: t.ids.filter((x) => x !== id) }))
  }
  const getSelected = useCallback(() => selectedRef.current, [])
  const hoveredRef = useRef(hoveredId)
  useEffect(() => {
    hoveredRef.current = hoveredId
  }, [hoveredId])
  const getState = useCallback(
    () => ({ hoveredId: hoveredRef.current, selectedId: selectedRef.current }),
    [],
  )
  const isTouch = useCallback(() => stage?.touchRef.current === true, [stage])
  useCaseTouch({ rig, shelf, stage, actions, getState })
  // `getSelected` reads a ref, but only when an event fires, never in render.
  const handlers = useMemo(
    () =>
      rig
        ? // eslint-disable-next-line react-hooks/refs
          createCaseHandlers({
            rig,
            actions,
            getSelected,
            isTouch,
          })
        : null,
    [rig, actions, getSelected, isTouch],
  )

  useEffect(
    () => () => {
      document.body.style.cursor = ''
    },
    [],
  )

  const movingIds = rig ? track.ids.filter((id) => rig.byId.has(id)) : []
  return (
    <>
      <primitive object={shelf}>
        {rig &&
          rig.shellMeshes.map((mesh) => (
            <primitive key={mesh.uuid} object={mesh} {...handlers} />
          ))}
        {rig && <primitive object={rig.spineMesh} />}
        {rig && <primitive object={rig.frontMesh} />}
        {rig &&
          rig.wallMeshes.map((mesh) => (
            <primitive key={mesh.uuid} object={mesh} />
          ))}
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
      <FocusPull show={show} focus={focus} />
    </>
  )
}

export default memo(RoomCases)

/**
 * One case drawn as its own meshes while it moves: hover slides it out and
 * turns it on a spring; a selection flies it to the middle of the frame, its
 * cover to the camera. Its instances are hidden for as long as it lives, and
 * it asks `onRest` (once) to be dropped when it is back home and nothing is
 * hovered. Asks for another frame only while a spring is moving.
 */
export function MovingCase({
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
  const invalidate = useThree((s) => s.invalidate)
  const [group] = useState(() => new THREE.Group())
  const moving = useRef(null)
  const motion = useRef({ pop: 0, vpop: 0, fly: 0, vfly: 0 })
  const clipOn = useRef(null)
  const wallMix = useRef(entry.wallMix)
  const settled = useRef(false)
  const reported = useRef(false)
  const cover = useCoverTexture(item, {
    active: active || selected,
    delayMs: selected ? 0 : HOVER_COVER_MS,
    cache: covers,
  })

  // Built in the layout effect and disposed by its own cleanup.
  useLayoutEffect(() => {
    const own = rig.createMovingCase(entry, group)
    const shown = show.current
    moving.current = own
    rig.setHidden(entry.id, true)
    invalidate()
    return () => {
      rig.setHidden(entry.id, false)
      shown.delete(entry.id)
      own.dispose()
      moving.current = null
      invalidate()
    }
  }, [rig, entry, group, show, invalidate])
  useEffect(() => {
    if (cover && moving.current) {
      moving.current.setCover(cover)
      invalidate()
    }
  }, [cover, invalidate])
  // A new goal wakes the spring.
  useEffect(() => {
    settled.current = false
    reported.current = false
    invalidate()
  }, [active, selected, reduced, invalidate])

  useFrame((state, dt) => {
    const own = moving.current
    if (!own) return
    const m = motion.current
    const goals = caseGoals({ active, selected })
    // At rest at home: nothing to do (and no frame requested). A shown case
    // still follows the camera (its parallax), but only moves when rendered.
    // A case riding the wall's flight is never at rest.
    const flying = wallMix.current !== entry.wallMix
    wallMix.current = entry.wallMix
    if (settled.current && goals.fly === 0 && !flying) return
    const resting = stepCaseMotion(m, goals, dt, reduced)
    restPose(entry, { pop: m.pop, matched: entry.matched }, _pos, _quat)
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
      _pos.lerp(_showPos, m.fly)
      _quat.slerp(_showQuat, m.fly)
      show.current.set(entry.id, { fly: m.fly, dist })
    }
    group.position.copy(_pos)
    group.quaternion.copy(_quat)
    const clip = m.fly < 0.2 && !(entry.wallMix > 0)
    if (clipOn.current !== clip) {
      clipOn.current = clip
      own.updateClip(clip)
    }
    if (!resting) {
      invalidate()
      return
    }
    if (goals.fly === 0) {
      show.current.delete(entry.id)
      settled.current = true
      if (goals.pop === 0 && !reported.current) {
        reported.current = true
        onRest(entry.id)
      }
    }
  })

  return <primitive object={group} {...handlers} />
}

/** Stores the wall's flight where the cover wall's tags read it. */
function writeWall(ref, status) {
  if (ref) ref.current = status
}

/** Stores the pull where the post-processing pass reads it (a ref shared by the room). */
function writeFocus(focus, amount, dist, wall) {
  focus.current = { amount, dist, wall }
}

/**
 * Reports the show view's focus pull for the post-processing pass
 * (`usePostFx`): how far the shown case has flown (0 to 1, the biggest of any
 * case moving) and how far it is from the camera. The pass then moves the
 * depth-of-field focus onto the case, blurs the room and dims what is behind
 * it. The value follows the case's flight, so it eases while the case moves
 * (the case's own frames are already requested) and cuts straight to the end
 * state under reduced motion, where the flight itself snaps.
 *
 * The cover wall is one more pull, under the key `'wall'` (`RoomCases` writes
 * it): the same blur and dim, focused on the wall; a shown case in front of
 * it takes the focus. `wall` is the wall's own amount, for the bloom. Draws
 * nothing.
 *
 * @param {{ current: Map<*, { fly: number, dist: number }> }} props.show
 * @param {{ current: { amount: number, dist: number, wall: number } } | undefined} props.focus
 */
export function FocusPull({ show, focus }) {
  const invalidate = useThree((s) => s.invalidate)
  useFrame(() => {
    if (!focus) return
    let fly = 0
    let far = focus.current.dist
    let wall = 0
    for (const [key, value] of show.current) {
      if (key === 'wall') {
        wall = value.fly
        continue
      }
      if (value.fly >= fly) {
        fly = value.fly
        far = value.dist
      }
    }
    // The wall and a case shown in front of it: the focus slides from the
    // wall to the case as the case flies, with no jump when it arrives.
    const amount = Math.max(fly, wall)
    const dist =
      amount > 0 ? ROOM_FOCUS + ((far - ROOM_FOCUS) * fly) / amount : far
    // A snapped selection (reduced motion) ends its flight in one frame: ask
    // for the frame that draws the pull.
    if (focus.current.amount !== amount || focus.current.wall !== wall) {
      invalidate()
    }
    writeFocus(focus, amount, dist, wall)
  }, FOCUS_PRIORITY)
  return null
}
