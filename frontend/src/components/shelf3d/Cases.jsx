import { useEffect, useMemo, useState } from 'react'
import { CanvasTexture, SRGBColorSpace } from 'three'
import { createCoverCache } from '../../lib/coverCache.js'
import { disposeCover, loadCover } from './coverLoader.js'
import { isMatched } from '../../lib/shelf3dMatch.js'
import { usePrefersReducedMotion } from '../../lib/usePrefersReducedMotion.js'
import Case from './Case.jsx'
import { useShelfSelectionState } from './SelectionContext.jsx'
import { useSpineTextures } from './useSpineTextures.js'

const NO_NUMBERS = new Map()
const FONTS = { mono: 'JetBrains Mono', display: 'Source Serif 4' }

function makeTexture(canvas) {
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

function disposeTexture(texture) {
  texture.dispose()
}

/**
 * Every slot of a layout as a `Case`, keyed by game id. Reads the selection
 * state once and hands each case plain booleans, so a hover change re-renders
 * the two cases it concerns, not all of them. Hover does not count while a
 * case is selected (the pull would cut through it).
 *
 * @param {object} props
 * @param {Array<{ id: *, position: number[], size: number[], shape: string }>} props.slots
 * @param {Array<{ id: * }>} props.items - The games laid out (the visible list).
 * @param {Map<*, number>} [props.numbers] - Catalogue number by id.
 * @param {object} props.tokens
 * @param {Set<*>|null} [props.matched] - Ids of the games the search leaves
 *   lit (`matchSet`); null lights every case. Each case gets a boolean, so a
 *   search re-renders only the cases whose state flips.
 */
export default function Cases({
  slots,
  items,
  numbers = NO_NUMBERS,
  tokens,
  matched = null,
}) {
  const reduced = usePrefersReducedMotion()
  const { hoveredId, selectedId } = useShelfSelectionState()
  // One cache per scene: its covers are disposed when the scene unmounts.
  const [covers] = useState(() =>
    createCoverCache({ load: loadCover, dispose: disposeCover }),
  )
  useEffect(() => () => covers.clear(), [covers])
  const byId = new Map(items.map((item) => [item.id, item]))
  const ink = useMemo(
    () => ({
      surface: tokens.surface,
      line: tokens.line,
      text: tokens.text,
      muted: tokens.muted,
      statusActive: tokens.status.active,
    }),
    [tokens],
  )
  const { getTexture } = useSpineTextures({
    items,
    numbers,
    theme: tokens.theme,
    tokens: ink,
    fonts: FONTS,
    make: makeTexture,
    dispose: disposeTexture,
  })
  return slots.map((slot) => (
    <Case
      key={slot.id}
      slot={slot}
      item={byId.get(slot.id)}
      number={numbers.get(slot.id)}
      spine={getTexture(slot.id)}
      covers={covers}
      tokens={tokens}
      reduced={reduced}
      hovered={selectedId == null && hoveredId === slot.id}
      selected={selectedId === slot.id}
      matched={isMatched(matched, slot.id)}
    />
  ))
}
