import { memo } from 'react'
import { useCaseFill } from './caseFill.js'
import Outlined from './Outlined.jsx'

/** Fill token per case shape, until spine art (#714) replaces it. */
const SHAPE_COLOR = { switch: 'accent', n64: 'highlight' }

/**
 * One game's case: an outlined box at its layout slot.
 *
 * @param {object} props
 * @param {{ position: number[], size: number[], shape: string }} props.slot -
 *   A `layoutShelf` slot.
 * @param {object} [props.item] - The game row (for #714 spines and #715
 *   hover); unused for now.
 * @param {number} [props.number] - The game's catalogue number; unused for now.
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
      outline={tokens.outline}
    />
  )
}

export default memo(Case)
