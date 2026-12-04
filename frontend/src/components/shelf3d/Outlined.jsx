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
 * A box drawn as a cel-shaded object: the toon fill, an inverted hull (a
 * larger back-face copy in the ink colour, which shows as the silhouette
 * outline) and crease lines on its edges (`EdgesGeometry`, 30 degrees).
 * Materials and geometry are rebuilt when an input changes and the old ones
 * disposed. Neighbours must sit at least `offset` apart so hulls do not poke
 * through them, except cases on one shelf: their gap (0.012) is under the hull
 * (0.028), so neighbouring hulls overlap into one shared ink line, by design.
 * A case moved as a whole (#715's pull-out) takes its hull with it.
 *
 * @param {object} props
 * @param {[number, number, number]} props.position - Centre.
 * @param {[number, number, number]} props.size - Width, height, depth.
 * @param {string} props.color - Fill colour.
 * @param {string} props.outline - Ink colour.
 * @param {number} [props.offset] - Hull growth per side.
 */
export default function Outlined({
  position,
  size,
  color,
  outline,
  offset = OUTLINE_OFFSET,
}) {
  const [w, h, d] = size
  const fill = useMemo(() => toonMaterial(color), [color])
  const ink = useMemo(() => outlineMaterial(outline), [outline])
  const line = useMemo(() => edgeMaterial(outline), [outline])
  const edges = useMemo(() => {
    const box = new BoxGeometry(w, h, d)
    const geometry = new EdgesGeometry(box, 30)
    box.dispose()
    return geometry
  }, [w, h, d])
  useEffect(() => () => fill.dispose(), [fill])
  useEffect(() => () => ink.dispose(), [ink])
  useEffect(() => () => line.dispose(), [line])
  useEffect(() => () => edges.dispose(), [edges])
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
