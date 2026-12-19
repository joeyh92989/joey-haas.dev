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
import { ART_FONTS } from '../../lib/roomCaseArt.js'
import { shelf3dSectionLabel } from '../../content/shelf3d.js'
import { usePrefersReducedMotion } from '../../lib/usePrefersReducedMotion.js'
import { buildBookcase, planBookcase } from './room/buildBookcase.js'
import { createLabel } from './room/hitProxies.js'
import {
  buildCaseRig,
  caseGoals,
  clipWanted,
  flightFor,
  restPose,
  showFrame,
  stepCaseMotion,
} from './room/caseShells.js'
import {
  useShelfSelectionActions,
  useShelfSelectionState,
} from './SelectionContext.jsx'
import { buildKeyLight } from './room/lighting.js'
import { FOCUS_PRIORITY } from './room/motion.js'
import { shelfBounds } from './room/stages.js'
import { useCaseTouch } from './useCaseTouch.js'
import { useCoverTexture } from './useCoverTexture.js'

/** After the cases' frames (they write the show poses), before the focus pull. */
const KEY_PRIORITY = 0.25
/** A hover asks for the cover only after this long, so a sweep requests none. */
const HOVER_COVER_MS = 150
/** Pointer travel (px, down to up) above which a click is a drag. */
const DRAG_PX = 4
const NO_NUMBERS = new Map()
const NO_SECTIONS = []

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
const NO_PARENT = new THREE.Object3D()

/**
 * The section a click on a bookcase case should go to, or null when it selects
 * the game: only a stand-up case on the bookcase, while the camera is on the
 * whole room (or a prop) on a desktop that has zoom targets. The easel's face-out case
 * selects directly, and so does a case in a section.
 *
 * @param {object} options
 * @param {{ mode: string, id: * }} options.entry
 * @param {Array<{ id: string, ids: Array }>} options.sections
 * @param {string|null} options.target The camera's zoom target (null: the room).
 * @param {boolean} options.staged Whether the phone's stages apply.
 * @param {boolean} options.zoom Whether the room has zoom targets (`onTarget`).
 */
export function sectionForClick({ entry, sections, target, staged, zoom }) {
  if (!zoom || staged || entry.mode !== 'stand') return null
  if (target === 'all' || sections.some((s) => s.id === target)) return null
  return sections.find((s) => s.ids.includes(entry.id)) ?? null
}

/**
 * The pointer handlers for the cases: over and out hover, a click picks. They
 * serve the instanced shells (the game is found by `instanceId`) and a moving
 * case's two holders (`userData.caseId`): the hover proxy at its home slot
 * (#1264) while it is out, and its moving group once selected, so a case that
 * has slid out keeps its hover and a click on a selected case keeps it selected. A dimmed case is
 * deaf to hover, and a click on one is a click on empty space (deselects).
 *
 * @param {object} options
 * @param {ReturnType<typeof buildCaseRig>} options.rig
 * @param {{ hover: Function, unhover: Function, select: Function, deselect: Function }} options.actions
 * @param {() => *} options.getSelected The selected id, read at event time.
 * @param {() => boolean} [options.isTouch] Whether the last pointer was a
 *   finger. A finger gets no hover and no click here: `useCaseTouch` turns its
 *   taps into pull, show and put back, and a touch "click" would select at once.
 * @param {(entry: object) => ({ id: string, label: string, count: number }|null)} [options.sectionFor]
 *   The section a click on this case goes to, or null to select the game.
 *   Read at event time.
 * @param {(id: string) => void} [options.onSection] Called, instead of
 *   selecting, with the section's id.
 * @param {ReturnType<typeof createLabel>} [options.label] The hover name: the
 *   game's title, or the section ("Nintendo 64 · 31") where a click goes to one.
 */
export function createCaseHandlers({
  rig,
  actions,
  getSelected,
  isTouch = () => false,
  sectionFor = () => null,
  onSection = () => {},
  label = null,
}) {
  const { hover, unhover, select, deselect } = actions
  const movingId = (e) => e.eventObject?.userData?.caseId ?? null
  const idOf = (e) => movingId(e) ?? rig.idAt(e.object, e.instanceId)
  const name = (id) => {
    const entry = rig.byId.get(id)
    const section = sectionFor(entry)
    return section ? shelf3dSectionLabel(section) : entry.item.title
  }
  return {
    onPointerOver: (e) => {
      if (isTouch()) return
      const id = idOf(e)
      if (id == null) return
      const own = movingId(e) != null
      if (!own && !rig.byId.get(id).matched) return
      e.stopPropagation()
      if (getSelected() != null) return
      hover(id)
      document.body.style.cursor = 'pointer'
      label?.show(name(id), e)
    },
    onPointerMove: (e) => {
      if (isTouch() || !label || getSelected() != null) return
      const id = idOf(e)
      if (id == null) return
      if (movingId(e) == null && !rig.byId.get(id).matched) return
      label.show(name(id), e)
    },
    onPointerOut: (e) => {
      if (isTouch()) return
      const id = idOf(e)
      if (id == null) return
      // The instance of a case that has slid out is hidden: its "out" is not
      // the pointer leaving the case, which its hover proxy answers for.
      if (movingId(e) == null && rig.byId.get(id).hidden) return
      unhover(id)
      document.body.style.cursor = ''
      label?.hide()
    },
    onClick: (e) => {
      if (isTouch()) return
      const id = idOf(e)
      const own = movingId(e) != null
      // A dimmed case is not pickable: a click on it is a click on empty space.
      if (id == null || (!own && !rig.byId.get(id).matched)) {
        deselect()
        return
      }
      e.stopPropagation()
      // R3F fires click wherever the pointer went; a drag is not a pick.
      if (e.delta > DRAG_PX) return
      const section =
        getSelected() == null ? sectionFor(rig.byId.get(id)) : null
      if (section) {
        // In the whole room a bookcase case is a place: go to its section.
        unhover(id)
        document.body.style.cursor = ''
        label?.hide()
        onSection(section.id)
        return
      }
      label?.hide()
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
 * @param {boolean} [props.dimFinished] Dim finished: finished cases dim.
 * @param {'dark'|'light'} [props.theme] The site theme (the key light's strength).
 * @param {{ current: { amount: number, dist: number } }} [props.focus] Where the
 *   show view's focus pull is written for the post-processing pass (`FocusPull`).
 * @param {ReturnType<typeof planBookcase>|null} [props.plan] The page's plan for
 *   these `items`; without it the cases plan their own.
 * @param {ReturnType<import('./useStage.js').createStage>} [props.stage] The
 *   phone stages (#745): the plan and the shelf's bounds are written to it for
 *   the camera, and touch taps on the cases go through it.
 * @param {Array<{ id: string, label: string, count: number, ids: Array }>} [props.sections]
 *   The bookcase's sections. With `onSection`, a click on a bookcase case in the
 *   whole room goes to that case's section instead of selecting it.
 * @param {(id: string) => void} [props.onSection]
 * @param {{ current: HTMLElement|null }} [props.labelRef] The stage's hover
 *   label: a case's name (its section in the whole room) shows above the pointer.
 * @param {{ get: Function }} [props.covers]
 *   The room's one cover cache (`useRoomCovers`), shared with `RoomProps`; its
 *   values are decoded images.
 */
function RoomCases({
  items,
  plan: given = null,
  numbers = NO_NUMBERS,
  matched = null,
  dimFinished = false,
  theme = 'dark',
  focus,
  stage = null,
  sections = NO_SECTIONS,
  onSection,
  labelRef,
  covers,
}) {
  const reduced = usePrefersReducedMotion()
  const invalidate = useThree((s) => s.invalidate)
  const { hoveredId, selectedId } = useShelfSelectionState()
  const actions = useShelfSelectionActions()
  const key = artKey(items, numbers)
  const own = useMemo(
    () => (given ? null : planBookcase(items)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [given, key],
  )
  const plan = given ?? own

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
    if (!rig || !covers) return undefined
    let cancelled = false
    const queue = items.filter(
      (item) =>
        item.cover_url &&
        ['switch2', 'n64'].includes(rig.byId.get(item.id)?.kind),
    )
    const next = async () => {
      while (!cancelled && queue.length) {
        const item = queue.shift()
        // Through the room's shared cache, which resolves null for a failed cover.
        const image = await covers
          .get(item.id, item.cover_url)
          .catch(() => null)
        if (!cancelled && image && rig.applyCover(item.id, image)) invalidate()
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

  useEffect(() => {
    if (!rig) return
    rig.setDimFinished(dimFinished)
    invalidate()
  }, [rig, dimFinished, invalidate])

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
    if (playingCover && rig) {
      rig.paintFront(plan.playingId, playingCover)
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
  const show = useRef(new Map())
  // A pick waits while the camera moves to its section (`RoomCamera`).
  const holdFly = useCallback(
    () => stage?.cameraRef.current.toNew === true,
    [stage],
  )

  const sidePanel = useCallback(
    () => stage?.sidePanelRef.current === true,
    [stage],
  )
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
  // The latest sections and zoom, read when an event fires.
  const route = useRef({ sections, zoom: onSection != null })
  useEffect(() => {
    route.current = { sections, zoom: onSection != null }
  }, [sections, onSection])
  const sectionFor = useCallback(
    (entry) =>
      sectionForClick({
        entry,
        ...route.current,
        target: stage?.targetRef.current ?? null,
        staged: stage?.stagedRef.current === true,
      }),
    [stage],
  )
  // `getLabel` reads the ref when an event fires, never in render.
  const label = useMemo(
    // eslint-disable-next-line react-hooks/refs
    () => createLabel(() => labelRef?.current ?? null),
    [labelRef],
  )
  // Nothing is hovered when the room goes: hide its name.
  useEffect(() => label.hide, [label])
  const goToSection = useCallback((id) => onSection?.(id), [onSection])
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
            sectionFor,
            onSection: goToSection,
            label,
          })
        : null,
    [rig, actions, getSelected, isTouch, sectionFor, goToSection, label],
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
              holdFly={holdFly}
              sidePanel={sidePanel}
              onRest={onRest}
              handlers={handlers}
            />
          ))}
      </primitive>
      <KeyLight show={show} theme={theme} />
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
 *
 * A selection waits for the camera: while `holdFly()` is true (the camera is
 * moving to the case's section) the flight stays at 0, and the case comes out
 * and flies once it is false. In the whole room the camera does not move, so
 * the case flies from where the camera is.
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
  holdFly = () => false,
  sidePanel = () => false,
  onRest,
  handlers,
}) {
  const invalidate = useThree((s) => s.invalidate)
  const [group] = useState(() => new THREE.Group())
  // Holds the hover proxy (#1264); it takes the pointer handlers and names the game.
  const [pick] = useState(() => new THREE.Group())
  const moving = useRef(null)
  const proxy = useRef(null)
  const proxyMatched = useRef(entry.matched)
  const motion = useRef({ pop: 0, vpop: 0, fly: 0, vfly: 0 })
  const clipOn = useRef(null)
  const settled = useRef(false)
  const reported = useRef(false)
  const held = useRef(false)
  // What this case shows `FocusPull` and `KeyLight`, reused every frame.
  const shown = useRef({ fly: 0, dist: 0, at: new THREE.Vector3() })
  const cover = useCoverTexture(item, {
    active: active || selected,
    delayMs: selected ? 0 : HOVER_COVER_MS,
    cache: covers,
  })

  // Built in the layout effect and disposed by its own cleanup.
  useLayoutEffect(() => {
    const own = rig.createMovingCase(entry, group)
    const hover = rig.createHoverProxy(entry, pick)
    // The next ray can come before the next render, which is what refreshes
    // world matrices: place the proxy now, or it is hit where it is not (#1264).
    pick.updateWorldMatrix(true, true)
    const shown = show.current
    moving.current = own
    proxy.current = hover
    rig.setHidden(entry.id, true)
    invalidate()
    return () => {
      rig.setHidden(entry.id, false)
      shown.delete(entry.id)
      own.dispose()
      hover.dispose()
      moving.current = null
      proxy.current = null
      invalidate()
    }
  }, [rig, entry, group, pick, show, invalidate])
  // Hover is hit-tested at the case's home slot, not on the meshes that have
  // slid over its neighbours (#1264); a selected case's own meshes answer.
  // The deps must stay: a rig, entry or holder change rebuilds both meshes
  // (the layout effect above), which come back pickable by default.
  useLayoutEffect(() => {
    moving.current?.setPickable(selected)
    proxy.current?.setPickable(!selected)
  }, [rig, entry, group, pick, selected])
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
    // A search dims or lights the case: its slot recesses or comes back.
    if (proxyMatched.current !== entry.matched) {
      proxyMatched.current = entry.matched
      proxy.current?.place()
    }
    const m = motion.current
    // The camera is still on its way to this case's section: stay put until it
    // arrives, then wake the spring.
    // Only before the flight starts: a case already out stays out (the phone's
    // sheet widens the camera with the case shown).
    const hold = selected && holdFly() && m.fly < 1e-3
    if (held.current !== hold) {
      held.current = hold
      settled.current = false
      reported.current = false
    }
    const goals = caseGoals({ active, selected, held: hold })
    // At rest at home: nothing to do (and no frame requested). A shown case
    // still follows the camera (its parallax), but only moves when rendered.
    if (settled.current && goals.fly === 0) return
    const resting = stepCaseMotion(m, goals, dt, reduced)
    // A pick comes all the way out of its slot first, then turns and flies.
    const { out, move } = flightFor(entry.mode, m.fly)
    restPose(entry, { pop: m.pop, out, matched: entry.matched }, _pos, _quat)
    if (m.fly > 1e-4) {
      // Parentless only in a test that mounts the case alone.
      const parent = group.parent ?? NO_PARENT
      parent.updateWorldMatrix(true, false)
      const cam = state.camera
      cam.updateMatrixWorld()
      const tall = Math.max(entry.size[1], entry.size[2] * 0.8)
      const frame = showFrame({
        fov: cam.fov,
        width: state.size.width,
        height: state.size.height,
        tall,
        near: cam.near,
        sidePanel: sidePanel(),
      })
      const { dist } = frame
      cam.getWorldDirection(_dir)
      _up.setFromMatrixColumn(cam.matrixWorld, 1)
      _right.setFromMatrixColumn(cam.matrixWorld, 0)
      // Centred in the stage's part left of the sheet's panel.
      _showPos
        .copy(cam.position)
        .addScaledVector(_dir, dist)
        .addScaledVector(_right, frame.right)
        .addScaledVector(_up, frame.up)
      parent.worldToLocal(_showPos)
      // The cover (+x of the case) toward the camera, turned a little so the spine shows.
      _showQuat
        .copy(cam.quaternion)
        .multiply(
          _turn.setFromEuler(_euler.set(0.05, -Math.PI / 2 + 0.38, 0, 'YXZ')),
        )
      parent.getWorldQuaternion(_parentQuat).invert()
      _showQuat.premultiply(_parentQuat)
      _pos.lerp(_showPos, move)
      _quat.slerp(_showQuat, move)
      shown.current.fly = move
      shown.current.dist = dist
      shown.current.at.copy(_showPos).applyMatrix4(parent.matrixWorld)
      show.current.set(entry.id, shown.current)
    }
    group.position.copy(_pos)
    group.quaternion.copy(_quat)
    const clip = clipWanted(entry, m)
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

  return (
    <>
      <primitive object={group} {...handlers} />
      <primitive object={pick} {...handlers} />
    </>
  )
}

/**
 * E10: the key light on the shown case. One unshadowed spot light, always in
 * the scene at intensity 0 (so a pick never changes the light count and no
 * material recompiles), raised with the shown case's flight and aimed at it.
 * Frames are asked for by the case's own moves; this only follows them.
 *
 * @param {{ current: Map<*, { fly: number, at: THREE.Vector3 }> }} props.show
 * @param {'dark'|'light'} props.theme
 */
export function KeyLight({ show, theme = 'dark' }) {
  const scene = useThree((s) => s.scene)
  // Built and disposed in one effect, so StrictMode's second mount gets a
  // live light rather than a disposed one.
  const keyRef = useRef(null)
  useEffect(() => {
    const key = buildKeyLight()
    keyRef.current = key
    scene.add(key.group)
    return () => {
      scene.remove(key.group)
      key.dispose()
      keyRef.current = null
    }
  }, [scene])
  useFrame((state) => {
    const key = keyRef.current
    if (!key) return
    let amount = 0
    let at = null
    for (const value of show.current.values()) {
      if (value.fly >= amount) {
        amount = value.fly
        at = value.at ?? null
      }
    }
    key.set(amount, at, state.camera, theme)
  }, KEY_PRIORITY)
  return null
}

/** Stores the pull where the post-processing pass reads it (a ref shared by the room). */
function writeFocus(focus, amount, dist) {
  // In place: this runs every animated frame, and a new object each time is
  // garbage for the collector (#979).
  focus.current.amount = amount
  focus.current.dist = dist
}

/**
 * Reports the show view's focus pull for the post-processing pass
 * (`usePostFx`): how far the shown case has flown (0 to 1, the biggest of any
 * case moving) and how far it is from the camera. The pass then moves the
 * depth-of-field focus onto the case, blurs the room and dims what is behind
 * it. The value follows the case's flight, so it eases while the case moves
 * (the case's own frames are already requested) and cuts straight to the end
 * state under reduced motion, where the flight itself snaps. Draws nothing.
 *
 * @param {{ current: Map<*, { fly: number, dist: number }> }} props.show
 * @param {{ current: { amount: number, dist: number } } | undefined} props.focus
 */
export function FocusPull({ show, focus }) {
  const invalidate = useThree((s) => s.invalidate)
  useFrame(() => {
    if (!focus) return
    let amount = 0
    let dist = focus.current.dist
    for (const value of show.current.values()) {
      if (value.fly >= amount) {
        amount = value.fly
        dist = value.dist
      }
    }
    // A snapped selection (reduced motion) ends its flight in one frame: ask
    // for the frame that draws the pull.
    if (focus.current.amount !== amount) invalidate()
    writeFocus(focus, amount, dist)
  }, FOCUS_PRIORITY)
  return null
}
