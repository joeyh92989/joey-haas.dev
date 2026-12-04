import { useEffect, useMemo } from 'react'
import { BoxGeometry, EdgesGeometry } from 'three'
import { edgeMaterial, outlineMaterial, toonMaterial } from './toon.js'

/** World-unit growth of the outline hull on every side (1 unit = 10 cm). */
export const OUTLINE_OFFSET = 0.028

/**
 * Raycast stub for the hull and crease lines: only the fill is hit-testable.
 * The hull is bigger than the box and three's line threshold is 1 world unit,
 * wider than a Switch case, so either would catch neighbours' pointer events.
 */
const NO_HIT = () => null

/**
 * Ink and crease materials are shared per colour (a theme is one or two ink
 * colours). Case geometry is shared per box size when `shared` is set: a shelf
 * has four case shapes and hundreds of cases. Frame boxes (planks, sides,
 * backplate) have sizes that follow the layout's width and aspect, so they
 * own theirs and dispose them; a resize can therefore never grow the caches.
 */
const inks = new Map()
const lines = new Map()
const caseGeometries = new Map()

function cached(cache, key, make) {
  if (!cache.has(key)) cache.set(key, make())
  return cache.get(key)
}

/**
 * A box whose faces are grouped for three materials, so a case is three draw
 * calls and not six: 0 is +x (a cover, #717), 1 the four plain faces
 * (-x +y -y -z), 2 the +z face (the spine). BoxGeometry emits faces in the
 * order +x -x +y -y +z -z, six indices each; the index is reordered to
 * +x | -x +y -y -z | +z so the plain faces are contiguous.
 */
export function groupedBox(w, h, d) {
  const box = new BoxGeometry(w, h, d)
  const index = Array.from(box.index.array)
  const face = (n) => index.slice(n * 6, n * 6 + 6)
  box.setIndex([
    ...face(0),
    ...face(1),
    ...face(2),
    ...face(3),
    ...face(5),
    ...face(4),
  ])
  box.clearGroups()
  box.addGroup(0, 6, 0)
  box.addGroup(6, 24, 1)
  box.addGroup(30, 6, 2)
  return box
}

function edgesOf(w, h, d) {
  const box = new BoxGeometry(w, h, d)
  const geometry = new EdgesGeometry(box, 30)
  box.dispose()
  return geometry
}

/**
 * A geometry that is shared across instances when `shared`, else owned by the
 * instance and disposed with it.
 */
function useGeometry(shared, kind, key, make) {
  const own = useMemo(
    () => (shared ? null : make()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shared, key],
  )
  useEffect(() => () => own?.dispose(), [own])
  return shared ? cached(caseGeometries, `${kind}:${key}`, make) : own
}

/**
 * A box drawn as a cel-shaded object: the toon fill, an inverted hull (a
 * larger back-face copy in the ink colour, which shows as the silhouette
 * outline) and crease lines on its edges (`EdgesGeometry`, 30 degrees).
 * Its own fill material is rebuilt when the colour changes and the old one
 * disposed; a `fill` passed in is the caller's to dispose. Neighbours must
 * sit at least `offset` apart so hulls do not poke through them, except cases
 * on one shelf: their gap (0.012) is under the hull (0.028), so neighbouring
 * hulls overlap into one shared ink line, by design. A case moved as a whole
 * (#715's pull-out) takes its hull with it.
 *
 * @param {object} props
 * @param {[number, number, number]} props.position - Centre.
 * @param {[number, number, number]} props.size - Width, height, depth.
 * @param {string} [props.color] - Fill colour, used when `fill` is absent.
 * @param {import('three').Material | import('three').Material[]} [props.fill] -
 *   The fill material, owned by the caller. An array of three is a case's
 *   fill: [+x, the four plain faces, +z] (three draw calls).
 * @param {boolean} [props.shared] - Share geometry across boxes of this size
 *   (cases only; never for boxes whose size follows the layout).
 * @param {string} props.outline - Ink colour.
 * @param {number} [props.offset] - Hull growth per side.
 */
export default function Outlined({
  position,
  size,
  color,
  fill: given,
  shared = false,
  outline,
  offset = OUTLINE_OFFSET,
}) {
  const [w, h, d] = size
  const own = useMemo(
    () => (given ? null : toonMaterial(color)),
    [given, color],
  )
  const fill = given ?? own
  const grouped = Array.isArray(given) && given.length === 3
  const ink = cached(inks, outline, () => outlineMaterial(outline))
  const line = cached(lines, outline, () => edgeMaterial(outline))
  const key = `${w},${h},${d}`
  const fillGeometry = useGeometry(
    shared,
    grouped ? 'grouped' : 'box',
    key,
    () => (grouped ? groupedBox(w, h, d) : new BoxGeometry(w, h, d)),
  )
  const hull = useGeometry(shared, `hull${offset}`, key, () => {
    const g = offset * 2
    return new BoxGeometry(w + g, h + g, d + g)
  })
  const edges = useGeometry(shared, 'edges', key, () => edgesOf(w, h, d))
  useEffect(() => () => own?.dispose(), [own])
  return (
    <group position={position}>
      <mesh geometry={fillGeometry} material={fill} />
      <mesh geometry={hull} material={ink} raycast={NO_HIT} />
      <lineSegments geometry={edges} material={line} raycast={NO_HIT} />
    </group>
  )
}
