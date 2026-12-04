import { memo } from 'react'
import { useCaseFill } from './caseFill.js'
import Outlined from './Outlined.jsx'

/**
 * Plain face colour token per case shape (default `surface`). Never `accent`
 * or `highlight`: those are the hover and selected outline colours (#715), so
 * a case filled with one could not show the state.
 */
const SHAPE_COLOR = { n64: 'line' }

/**
 * One game's case: an outlined box at its layout slot.
 *
 * @param {object} props
 * @param {{ position: number[], size: number[], shape: string }} props.slot -
 *   A `layoutShelf` slot.
 * @param {object} [props.item] - The game row (for #715 hover); the spine is
 *   drawn from it in `Cases`.
 * @param {number} [props.number] - The game's catalogue number (drawn on the
 *   spine in `Cases`).
 * @param {import('three').Texture} [props.spine] - The spine texture, once
 *   drawn; the +z face shows it.
 * @param {object} props.tokens - `readTokens` value, passed down once rather
 *   than read per case.
 */
function Case({ slot, spine, tokens }) {
  const fill = useCaseFill(tokens[SHAPE_COLOR[slot.shape] ?? 'surface'], spine)
  return (
    <Outlined
      position={slot.position}
      size={slot.size}
      fill={fill}
      shared
      outline={tokens.outline}
    />
  )
}

export default memo(Case)
