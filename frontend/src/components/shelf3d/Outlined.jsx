import { useEffect, useMemo } from 'react'
import { outlineMaterial, toonMaterial } from './toon.js'

/** World-unit growth of the outline hull on every side (1 unit = 10 cm). */
export const OUTLINE_OFFSET = 0.012

/**
 * A box in the toon material plus its inverted hull: a slightly larger
 * back-face copy in the ink colour, which shows as an outline. Materials are
 * rebuilt when a colour changes and the old ones disposed.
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
  const fill = useMemo(() => toonMaterial(color), [color])
  const ink = useMemo(() => outlineMaterial(outline), [outline])
  useEffect(() => () => fill.dispose(), [fill])
  useEffect(() => () => ink.dispose(), [ink])
  const hull = size.map((s) => s + offset * 2)
  return (
    <group position={position}>
      <mesh material={fill}>
        <boxGeometry args={size} />
      </mesh>
      <mesh material={ink}>
        <boxGeometry args={hull} />
      </mesh>
    </group>
  )
}
