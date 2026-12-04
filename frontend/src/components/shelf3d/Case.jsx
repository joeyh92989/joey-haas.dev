import { useFrame } from '@react-three/fiber'
import { memo, useEffect, useRef } from 'react'
import { caseTarget } from '../../lib/shelf3dSelection.js'
import { snap, step } from '../../lib/spring.js'
import { useCaseFill } from './caseFill.js'
import { useCoverTexture } from './useCoverTexture.js'
import Outlined from './Outlined.jsx'
import { useShelfSelectionActions } from './SelectionContext.jsx'

/**
 * Plain face colour token per case shape (default `surface`). Never `accent`
 * or `highlight`: those are the hover and selected outline colours, so a case
 * filled with one could not show the state.
 */
const SHAPE_COLOR = { n64: 'line' }

/** Outline token per `caseTarget` state. */
const OUTLINE_TOKEN = {
  ink: 'outline',
  accent: 'accent',
  highlight: 'highlight',
}

/**
 * A +x face turns toward the camera (at +z) with a negative rotation about y:
 * rotating about y by a sends +x to (cos a, 0, -sin a).
 */
const TURN_TOWARD_CAMERA = -1

/** A hover asks for the cover only after this long, so a sweep requests none. */
const HOVER_COVER_MS = 150

/** Pointer travel (px, down to up) above which a click is a drag. */
const DRAG_PX = 4

/** Close enough to rest: snap and stop stepping so an idle shelf costs nothing. */
const REST_DISTANCE = 1e-4
const REST_SPEED = 1e-3

/**
 * One game's case: an outlined box at its layout slot. Hover pulls it
 * forward, a click or tap selects it (pulled further, turned so its +x face
 * shows, outlined in the highlight colour). The pull and turn follow a spring
 * stepped in `useFrame`; with reduced motion they snap. It takes `hovered` and
 * `selected` as booleans (from `Cases`) and only the stable actions from the
 * selection context, so a hover change re-renders just the cases it concerns.
 *
 * @param {object} props
 * @param {{ id: *, position: number[], size: number[], shape: string }} props.slot -
 *   A `layoutShelf` slot.
 * @param {{ id: *, cover_url?: string|null }} [props.item] - The game, for its cover.
 * @param {{ get: Function }} [props.covers] - The scene's cover cache.
 * @param {import('three').Texture} [props.spine] - The spine texture, once
 *   drawn; the +z face shows it.
 * @param {object} props.tokens - `readTokens` value, passed down once rather
 *   than read per case.
 * @param {boolean} [props.reduced] - Reduced motion, read once by `Cases`.
 * @param {boolean} [props.hovered] - The pointer is over this case and no
 *   case is selected.
 * @param {boolean} [props.selected] - This case is the selection.
 */
function Case({
  slot,
  item,
  spine,
  covers,
  tokens,
  reduced = false,
  hovered = false,
  selected = false,
}) {
  const { hover, unhover, select } = useShelfSelectionActions()
  const cover = useCoverTexture(item, {
    active: selected || hovered,
    delayMs: selected ? 0 : HOVER_COVER_MS,
    cache: covers,
  })
  const fill = useCaseFill(
    tokens[SHAPE_COLOR[slot.shape] ?? 'surface'],
    spine,
    cover,
    slot.size[2] / slot.size[1],
  )
  const target = caseTarget(
    {
      hoveredId: hovered ? slot.id : null,
      selectedId: selected ? slot.id : null,
    },
    slot.id,
  )
  const group = useRef(null)
  const motion = useRef({ z: 0, vz: 0, r: 0, vr: 0 })
  const goal = useRef(target)
  useEffect(() => {
    goal.current = target
  }, [target.z, target.rotY]) // eslint-disable-line react-hooks/exhaustive-deps
  const [x, y, z] = slot.position

  useFrame((_, dt) => {
    const g = group.current
    const m = motion.current
    const t = goal.current
    if (m.vz === 0 && m.vr === 0 && m.z === t.z && m.r === t.rotY) return
    const move = reduced ? snap : step
    const nz = move(m.z, m.vz, t.z, dt)
    const nr = move(m.r, m.vr, t.rotY, dt)
    const resting =
      Math.abs(nz.value - t.z) < REST_DISTANCE &&
      Math.abs(nr.value - t.rotY) < REST_DISTANCE &&
      Math.abs(nz.velocity) < REST_SPEED &&
      Math.abs(nr.velocity) < REST_SPEED
    m.z = resting ? t.z : nz.value
    m.vz = resting ? 0 : nz.velocity
    m.r = resting ? t.rotY : nr.value
    m.vr = resting ? 0 : nr.velocity
    g.position.z = z + m.z
    g.rotation.y = TURN_TOWARD_CAMERA * m.r
  })

  useEffect(
    () => () => {
      unhover(slot.id)
      document.body.style.cursor = ''
    },
    [unhover, slot.id],
  )

  return (
    <group
      ref={group}
      position={[x, y, z]}
      onPointerOver={(e) => {
        e.stopPropagation()
        hover(slot.id)
        document.body.style.cursor = 'pointer'
      }}
      onPointerOut={(e) => {
        e.stopPropagation()
        unhover(slot.id)
        document.body.style.cursor = ''
      }}
      onClick={(e) => {
        e.stopPropagation()
        // R3F v9 fires click wherever the pointer went; a drag is an orbit.
        if (e.delta > DRAG_PX) return
        select(slot.id)
      }}
    >
      <Outlined
        position={[0, 0, 0]}
        size={slot.size}
        fill={fill}
        shared
        outline={tokens[OUTLINE_TOKEN[target.outline]]}
      />
    </group>
  )
}

export default memo(Case)
