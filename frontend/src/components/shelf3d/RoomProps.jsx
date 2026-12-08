import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { shelf3dCartridgeFallback } from '../../content/shelf3d.js'
import { createCoverCache } from '../../lib/coverCache.js'
import CrtScreen from './CrtScreen.jsx'
import { disposeCover, loadCover } from './coverLoader.js'
import { CAMERA_DISTANCE } from './RoomCamera.jsx'
import { buildN64 } from './room/buildN64.js'
import { buildProps } from './room/buildProps.js'
import { buildSwitchDock } from './room/buildSwitchDock.js'
import { buildTallyBoard } from './room/buildTallyBoard.js'
import { buildWantBox } from './room/buildWantBox.js'
import { themeFor } from './room/lighting.js'
import { wantBoxHidden } from './room/targets.js'

const LOOK = new THREE.Vector3()

/** Shows or hides a built group (a plain setter, so the render rules see no mutation). */
function showGroup(group, visible) {
  group.visible = visible
}

/** The day a game was last played or started: the later of the two, or ''. */
const playedOn = (item) =>
  [item.last_played_on, item.playing_since].filter(Boolean).sort().pop() ?? ''

/**
 * The N64 game whose cover labels the cartridge: the one played most recently
 * (`last_played_on` or `playing_since`, whichever is later; `finished_at` is
 * not used, the N64 finish dates are approximate). With no play date on any,
 * Body Harvest; with none of that, Banjo-Kazooie, else the first N64 game with
 * a cover.
 */
export function cartridgeGame(items) {
  const n64 = (items ?? []).filter(
    (item) => item.platform === 'Nintendo 64' && item.cover_url,
  )
  const latest = n64
    .filter((item) => playedOn(item))
    .sort((a, b) => playedOn(b).localeCompare(playedOn(a)))[0]
  if (latest) return latest
  const { slug, title } = shelf3dCartridgeFallback
  return (
    n64.find((item) => item.slug === slug) ??
    n64.find(
      (item) => (item.title ?? '').toLowerCase() === title.toLowerCase(),
    ) ??
    n64.find((item) => /^banjo-kazooie\b/i.test(item.title ?? '')) ??
    n64[0]
  )
}

/**
 * The room's props: the TV stand and CRT, side table and lamp, beanbag,
 * prints, the N64 with its cartridge and controller, the Switch in its
 * dock and the want box on the floor, plus the CRT's clickable screen. Built once, added to the scene and
 * disposed with the component (StrictMode-safe: the build and its dispose
 * share one effect); a theme flip only changes the lamp's glow and the
 * contact shadows. Mount inside the `Canvas` and a `SelectionProvider`.
 *
 * @param {object} props
 * @param {string} props.theme - The site theme name (`light` or `dark`).
 * @param {Array<object>} props.items - Every game (the Playing one is on the TV).
 * @param {Map<*, number>} [props.numbers]
 * @param {Set<*>|null} [props.matched] - Ids the search leaves lit (null: all).
 * @param {{ owned: number, finished: number, finishedThisYear: number }|null} [props.figures]
 *   The shelf's figures for the tally board (`lib/shelfFigures.js`); null draws dashes.
 * @param {{ buy_now: number, preorders: number, later: number }|null} [props.wantCounts]
 *   The want box's games per bay (`room/buildWantBox.js`); null draws a few cases a bay and dashes.
 */
export default function RoomProps({
  theme,
  items,
  numbers,
  matched = null,
  figures = null,
  wantCounts = null,
}) {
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
    const board = buildTallyBoard()
    const want = buildWantBox()
    built.current = { props, n64, board, want }
    scene.add(props.group, n64.group, dock.group, board.group, want.group)
    invalidate()
    return () => {
      built.current = null
      scene.remove(props.group, n64.group, dock.group, board.group, want.group)
      props.dispose()
      n64.dispose()
      dock.dispose()
      board.dispose()
      want.dispose()
    }
    // The theme only retunes the build (below); it never rebuilds it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene])
  useEffect(() => {
    built.current?.props.setTheme(def)
    invalidate()
  }, [scene, def, invalidate])

  // The tally board repaints only when a figure or the theme changes (`paint`
  // skips an unchanged call, so a rebuild's first paint is the only one).
  const fontsDone = useRef(new WeakSet())
  const { owned, finished, finishedThisYear, finishedOwned } = figures ?? {}
  const hasFigures = figures != null
  useEffect(() => {
    const board = built.current?.board
    if (!board) return
    const painted = board.paint(
      hasFigures ? { owned, finished, finishedThisYear, finishedOwned } : null,
      theme,
    )
    if (painted) invalidate()
    // A first paint before the site's fonts load is in a fallback face: once
    // they are ready, paint again past the dedupe, once per board.
    let cancelled = false
    const ready = document.fonts?.ready
    if (ready && !fontsDone.current.has(board)) {
      ready.then(() => {
        if (cancelled || built.current?.board !== board) return
        fontsDone.current.add(board)
        board.paint(
          hasFigures
            ? { owned, finished, finishedThisYear, finishedOwned }
            : null,
          theme,
          true,
        )
        invalidate()
      })
    }
    return () => {
      cancelled = true
    }
  }, [
    scene,
    invalidate,
    theme,
    hasFigures,
    owned,
    finished,
    finishedThisYear,
    finishedOwned,
  ])

  // The want box restacks its cases and repaints its tabs when a count changes.
  const { buy_now: outNow, preorders, later } = wantCounts ?? {}
  const hasCounts = wantCounts != null
  useEffect(() => {
    const want = built.current?.want
    if (!want) return
    if (
      want.setCounts(hasCounts ? { buy_now: outNow, preorders, later } : null)
    )
      invalidate()
  }, [scene, invalidate, hasCounts, outNow, preorders, later])

  // The want box steps aside while the camera looks at the bookcase's front
  // (a section or the whole bookcase): it stands in front of the bottom shelf
  // there (#780, `wantBoxHidden`). After the camera's own frame (priority -1).
  useFrame((state) => {
    const want = built.current?.want
    if (!want) return
    const { camera } = state
    camera.getWorldDirection(LOOK)
    const hidden = wantBoxHidden(camera.position.x + LOOK.x * CAMERA_DISTANCE)
    if (want.group.visible === hidden) {
      showGroup(want.group, !hidden)
      invalidate()
    }
  })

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
