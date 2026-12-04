import { useMemo } from 'react'
import { CanvasTexture, SRGBColorSpace } from 'three'
import Case from './Case.jsx'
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
 * Every slot of a layout as a `Case`, keyed by game id.
 *
 * @param {object} props
 * @param {Array<{ id: *, position: number[], size: number[], shape: string }>} props.slots
 * @param {Array<{ id: * }>} props.items - The games laid out (the visible list).
 * @param {Map<*, number>} [props.numbers] - Catalogue number by id.
 * @param {object} props.tokens
 */
export default function Cases({ slots, items, numbers = NO_NUMBERS, tokens }) {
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
      tokens={tokens}
    />
  ))
}
