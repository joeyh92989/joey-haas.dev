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
 * Ink and crease materials are shared per colour, and the edge geometry per
 * box size, across every `Outlined` (a shelf is a few colours and four case
 * shapes, hundreds of boxes). They are small and live for the page, so they
 * are never disposed.
 */
const inks = new Map()
const lines = new Map()
const edgeGeometries = new Map()

function shared(cache, key, make) {
  if (!cache.has(key)) cache.set(key, make())
  return cache.get(key)
}

/**
 * A box drawn as a cel-shaded object: the toon fill, an inverted hull (a
 * larger back-face copy in the ink colour, which shows as the silhouette
 * outline) and crease lines on its edges (`EdgesGeometry`, 30 degrees).
 * Its own fill material is rebuilt when the colour changes and the old one
 * disposed; a `fill` passed in is the caller's to dispose. Ink, crease
 * material and edge geometry are shared across boxes. Neighbours must sit at least `offset` apart so hulls do not poke
 * through them, except cases on one shelf: their gap (0.012) is under the hull
 * (0.028), so neighbouring hulls overlap into one shared ink line, by design.
 * A case moved as a whole (#715's pull-out) takes its hull with it.
 *
 * @param {object} props
 * @param {[number, number, number]} props.position - Centre.
 * @param {[number, number, number]} props.size - Width, height, depth.
 * @param {string} [props.color] - Fill colour, used when `fill` is absent.
 * @param {import('three').Material | import('three').Material[]} [props.fill] -
 *   The fill material, or six (one per box face, +x -x +y -y +z -z), owned by
 *   the caller. Without it the fill is a toon material in `color`.
 * @param {string} props.outline - Ink colour.
 * @param {number} [props.offset] - Hull growth per side.
 */
export default function Outlined({
  position,
  size,
  color,
  fill: given,
  outline,
  offset = OUTLINE_OFFSET,
}) {
  const [w, h, d] = size
  const own = useMemo(
    () => (given ? null : toonMaterial(color)),
    [given, color],
  )
  const fill = given ?? own
  const ink = shared(inks, outline, () => outlineMaterial(outline))
  const line = shared(lines, outline, () => edgeMaterial(outline))
  const edges = shared(edgeGeometries, `${w},${h},${d}`, () => {
    const box = new BoxGeometry(w, h, d)
    const geometry = new EdgesGeometry(box, 30)
    box.dispose()
    return geometry
  })
  useEffect(() => () => own?.dispose(), [own])
  return (
    <group position={position}>
      <mesh material={fill}>
        <boxGeometry args={size} />
      </mesh>
      <mesh material={ink} raycast={NO_HIT}>
        <boxGeometry args={[w + offset * 2, h + offset * 2, d + offset * 2]} />
      </mesh>
      <lineSegments geometry={edges} material={line} raycast={NO_HIT} />
    </group>
  )
}
