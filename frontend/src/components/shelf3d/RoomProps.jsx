import { useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createCoverCache } from '../../lib/coverCache.js'
import CrtScreen from './CrtScreen.jsx'
import { disposeCover, loadCover } from './coverLoader.js'
import { buildN64 } from './room/buildN64.js'
import { buildProps } from './room/buildProps.js'
import { buildSwitchDock } from './room/buildSwitchDock.js'
import { themeFor } from './room/lighting.js'

/**
 * The N64 game whose cover labels the cartridge: Banjo-Kazooie when it is in
 * the collection (the mockup's choice), else the first N64 game with a cover.
 */
export function cartridgeGame(items) {
  const n64 = (items ?? []).filter(
    (item) => item.platform === 'Nintendo 64' && item.cover_url,
  )
  return (
    n64.find((item) => /^banjo-kazooie\b/i.test(item.title ?? '')) ?? n64[0]
  )
}

/**
 * The room's props: the TV stand and CRT, side table and lamp, beanbag,
 * prints, the N64 with its cartridge and controller, and the Switch in its
 * dock, plus the CRT's clickable screen. Built once, added to the scene and
 * disposed with the component (StrictMode-safe: the build and its dispose
 * share one effect); a theme flip only changes the lamp's glow and the
 * contact shadows. Mount inside the `Canvas` and a `SelectionProvider`.
 *
 * @param {object} props
 * @param {string} props.theme - The site theme name (`light` or `dark`).
 * @param {Array<object>} props.items - Every game (the Playing one is on the TV).
 * @param {Map<*, number>} [props.numbers]
 * @param {Set<*>|null} [props.matched] - Ids the search leaves lit (null: all).
 */
export default function RoomProps({ theme, items, numbers, matched = null }) {
  const scene = useThree((s) => s.scene)
  const invalidate = useThree((s) => s.invalidate)
  const def = themeFor(theme)
  const built = useRef(null)
  // One cache for the TV's cover and the cartridge's; cleared on unmount.
  const [covers] = useState(() =>
    createCoverCache({ load: loadCover, dispose: disposeCover }),
  )
  useEffect(() => () => covers.clear(), [covers])

  useEffect(() => {
    const props = buildProps(def)
    const n64 = buildN64()
    const dock = buildSwitchDock()
    built.current = { props, n64 }
    scene.add(props.group, n64.group, dock.group)
    invalidate()
    return () => {
      built.current = null
      scene.remove(props.group, n64.group, dock.group)
      props.dispose()
      n64.dispose()
      dock.dispose()
    }
    // The theme only retunes the build (below); it never rebuilds it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene])
  useEffect(() => {
    built.current?.props.setTheme(def)
    invalidate()
  }, [scene, def, invalidate])

  // The cartridge wears an N64 game's cover as its label.
  const cart = useMemo(() => cartridgeGame(items), [items])
  const cartId = cart?.id
  const cartCover = cart?.cover_url
  useEffect(() => {
    let cancelled = false
    // Blank first: a vanished game or a new one still loading shows no stale cover.
    built.current?.n64.setLabel(null)
    invalidate()
    if (cartId !== undefined) {
      covers
        .get(cartId, cartCover)
        .then((loaded) => {
          if (cancelled || !loaded?.image) return
          built.current?.n64.setLabel(loaded.image)
          invalidate()
        })
        .catch(() => {})
    }
    return () => {
      cancelled = true
    }
  }, [scene, covers, invalidate, cartId, cartCover])

  return (
    <CrtScreen
      items={items}
      numbers={numbers}
      covers={covers}
      matched={matched}
    />
  )
}
