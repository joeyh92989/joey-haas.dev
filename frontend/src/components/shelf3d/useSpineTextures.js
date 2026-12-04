/**
 * Spine textures for the 3D shelf (#714): draws each item's spine once per
 * theme, after the web fonts are ready, and disposes the old ones on a theme
 * change and on unmount.
 *
 * This file does not import `three`: the scene passes `make(canvas)` (for
 * example a `CanvasTexture` with sRGB colour space and anisotropy 4) and
 * `dispose(texture)`, which keeps the hook testable and out of the main chunk.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createSpineCache } from '../../lib/spineCache.js'
import { shapeFor } from '../../lib/shelf3dLayout.js'
import { drawSpine, spineSize } from '../../lib/spineTexture.js'

/** Sizes the fonts are loaded at before the first draw. */
const FONT_SIZES = [18, 22, 28, 40]

/** What a spine shows: when it changes, the texture is redrawn. */
function signature(item, number) {
  return [item.title, item.year, item.status, number, shapeFor(item)].join('|')
}

function defaultCanvas({ width, height }) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

/** Resolve once the document's fonts, and the spine fonts, are loaded. */
async function fontsReady(fonts) {
  const set = typeof document === 'undefined' ? null : document.fonts
  if (!set) return
  try {
    await Promise.all([
      set.ready,
      ...FONT_SIZES.flatMap((size) => [
        set.load(`500 ${size}px "${fonts.display}"`),
        set.load(`500 ${size}px "${fonts.mono}"`),
      ]),
    ])
  } catch {
    // A font that fails to load falls back to the stack; draw anyway.
  }
}

/**
 * @param {object} options
 * @param {Array<{ id: any }>} options.items Items on the shelf.
 * @param {Map<any, number>} options.numbers Catalogue number by item id.
 * @param {string} options.theme `dark` or `light`; the cache key.
 * @param {object} options.tokens Resolved colours for `drawSpine`.
 * @param {{ mono: string, display: string }} options.fonts
 * @param {(canvas: HTMLCanvasElement) => any} options.make Texture factory.
 * @param {(texture: any) => void} options.dispose Texture disposer.
 * @param {typeof drawSpine} [options.draw] Defaults to `drawSpine`.
 * @param {(size: {width: number, height: number}) => HTMLCanvasElement} [options.createCanvas]
 * @returns {{ ready: boolean, getTexture: (id: any) => any }} `ready` turns
 *   true once the current theme's textures are built; `getTexture` returns
 *   the current theme's texture for an id, or `undefined` before then.
 */
export function useSpineTextures({
  items,
  numbers,
  theme,
  tokens,
  fonts,
  make,
  dispose,
  draw = drawSpine,
  createCanvas = defaultCanvas,
}) {
  // The cache is built in an effect, and its callbacks read the latest
  // options from a ref, so a new `tokens` object never rebuilds the cache.
  const latestRef = useRef({})
  const cacheRef = useRef(null)
  const [builtTheme, setBuiltTheme] = useState(null)
  // Also state, so a new or changed item's texture repaints within the same theme.
  const [, bump] = useState(0)

  useEffect(() => {
    latestRef.current = { make, dispose, draw, createCanvas, tokens, fonts }
  })

  useEffect(() => {
    const cache = createSpineCache({
      make: ({ item, number }) => {
        const o = latestRef.current
        const size = spineSize(shapeFor(item))
        const canvas = o.createCanvas(size)
        o.draw(canvas.getContext('2d'), {
          item,
          number,
          tokens: o.tokens,
          fonts: o.fonts,
          size,
        })
        return o.make(canvas)
      },
      dispose: (tex) => latestRef.current.dispose(tex),
    })
    cacheRef.current = cache
    return () => {
      cache.clear()
      cacheRef.current = null
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    cacheRef.current.setTheme(theme)
    fontsReady(fonts).then(() => {
      const cache = cacheRef.current
      if (cancelled || !cache) return
      const before = cache.version
      cache.prune(items.map((item) => item.id))
      for (const item of items) {
        const number = numbers.get(item.id)
        cache.get(item.id, theme, { item, number }, signature(item, number))
      }
      setBuiltTheme(theme)
      if (cache.version !== before) bump((n) => n + 1)
    })
    return () => {
      cancelled = true
    }
  }, [items, numbers, theme, fonts])

  const getTexture = useCallback(
    (id) => cacheRef.current?.peek(id, theme),
    [theme],
  )
  return { ready: builtTheme === theme, getTexture }
}
