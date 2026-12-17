import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { SHEET_TITLE_ID } from './RoomSheet.jsx'
import { useRoomWant } from './RoomWantData.jsx'
import { cartridgeGame } from './RoomProps.jsx'
import { useShelfSelection } from './SelectionContext.jsx'
import {
  N64_PLATFORM,
  shelf3dCopy,
  shelf3dHoverLabels,
  shelf3dRail,
} from '../../content/shelf3d.js'
import { spine } from '../../content/spine.js'
import { daily } from '../../content/daily.js'
import { dailyPool } from '../../lib/daily.js'
import { shelfFigures } from '../../lib/shelfFigures.js'
import { useMediaQuery } from '../../lib/useMediaQuery.js'
import { usePrefersReducedMotion } from '../../lib/usePrefersReducedMotion.js'
import { useCanvasReady } from '../../lib/useCanvasReady.js'
import { itemKey } from '../../lib/spinePaths.js'
import { carriedSearch } from '../../lib/viewSwitch.js'

/** The 3D shelf page's body state: refs, memos, callbacks and effects, read by its JSX. */

const NO_ENTRIES = []
export const STAGE_ID = 'shelf3d-stage'
export const LIST_ID = 'shelf3d-list'

/**
 * The page's body, inside the selection provider: the canvas, and beside it
 * (below it on a phone) the drawer and the list, all on one selection.
 */
export function useShelfBody(props) {
  const {
    shelf,
    roomItems,
    plan,
    ordered,
    visible,
    target,
    onTarget,
    zoomOff,
    poster,
    wantOpen,
    setWantOpen,
  } = props
  const { selectedId, select, deselect } = useShelfSelection()
  const navigate = useNavigate()
  // The desktop rail and the stage's own clicks: a new target puts a shown
  // case back first (it flies relative to the camera). null is the whole room.
  const hoverLabels = useMemo(() => shelf3dHoverLabels(), [])
  const railed = !zoomOff && !poster
  const pickTarget = useCallback(
    (id) => {
      deselect()
      onTarget(id)
    },
    [deselect, onTarget],
  )
  // The want list: the rail's last Room entry (with its count as a note), the
  // box's counts, and the button over the box when the rail is gone.
  const want = useRoomWant()
  const wantEntries = useMemo(
    () =>
      want
        ? [
            {
              id: 'want',
              label: shelf3dRail.want,
              note: want.hasData ? shelf3dRail.wantNote(want.total) : null,
            },
          ]
        : NO_ENTRIES,
    [want],
  )
  const openWant = useCallback(() => {
    deselect()
    setWantOpen(true)
  }, [deselect, setWantOpen])
  const playing = useMemo(
    () => roomItems.find((item) => item.id === plan?.playingId) ?? null,
    [roomItems, plan],
  )
  const cartridge = useMemo(() => cartridgeGame(roomItems) ?? null, [roomItems])
  // Nothing playing (#855): the TV shows the Daily when the Daily has a pool
  // (the strip's rule for its Daily link). The CRT opens it only where a click
  // on the screen means that: no case shown, and zoomed on the TV or on a
  // staged canvas. Elsewhere (a game's or the want list's sheet to dismiss,
  // another zoom) it takes none.
  const dailyReady = useMemo(
    () => playing == null && dailyPool(roomItems).length > 0,
    [playing, roomItems],
  )
  const openDaily = useCallback(() => navigate(daily.path), [navigate])
  const crtDaily =
    dailyReady &&
    selectedId == null &&
    !wantOpen &&
    (zoomOff || target === 'tv')
      ? openDaily
      : undefined
  // The N64's "Show N64 games" (#855): a toggle on the page's platform filter,
  // offered while an owned game is on the N64. Every other filter is kept.
  const hasN64 = useMemo(
    () => roomItems.some((item) => item.platform === N64_PLATFORM),
    [roomItems],
  )
  const n64Shown = shelf.filters?.platform === N64_PLATFORM
  const { filters, setFilters } = shelf
  const toggleN64 = useCallback(
    () =>
      setFilters({
        ...filters,
        platform: n64Shown ? null : N64_PLATFORM,
      }),
    [filters, setFilters, n64Shown],
  )
  // The tally board's and the rail's numbers: the cards page's own function.
  const { stats } = shelf
  const figures = useMemo(() => (stats ? shelfFigures(stats) : null), [stats])
  // Back puts the room's whole view back; the button leaves, so focus goes to
  // the rail's Whole room entry, not the body.
  const backToRoom = () => {
    pickTarget(null)
    document.querySelector('[data-rail-id="room"]')?.focus()
  }
  const cardsTo = `${shelf3dCopy.cardsTo}${carriedSearch(shelf.search)}`
  const spinesTo = `${shelf3dCopy.cardsTo}${carriedSearch(shelf.search, { spines: true })}`
  const toGames = { load: () => import('../../pages/Games.jsx') }
  const searchField = useRef(null)
  const games = spine.games
  function clearAll() {
    shelf.reset()
    // Clear filters unmounts itself; focus would fall to the body.
    searchField.current?.focus()
  }
  // Where focus goes back to on close: the list after a list selection, the
  // canvas wrapper after a press on the canvas.
  const origin = useRef('stage')
  const index = visible.findIndex((item) => item.id === selectedId)
  const selected = index >= 0 ? visible[index] : null
  // Previous and Next walk the shelf the viewer is looking at: in the room,
  // the bookcase's own order (the games the room stands, as `RoomScene` gets
  // them).
  const walk = useMemo(() => {
    const shown = new Set(visible.map((item) => item.id))
    return (zoomOff ? ordered : roomItems).filter((item) => shown.has(item.id))
  }, [zoomOff, ordered, roomItems, visible])
  const walkIndex = walk.findIndex((item) => item.id === selectedId)
  // A selection whose game left the visible list would reopen its drawer if
  // the game came back; clear it.
  const dangling = selectedId !== null && index < 0
  useEffect(() => {
    if (dangling) deselect()
  }, [dangling, deselect])

  // The picked game rides in the URL (`game=<slug>`): applied once on mount,
  // then written on every change by the shelf hook, the URL's one writer. A
  // `game` naming a game the filters hide (or none at all) is dropped: nothing
  // is selected and the next write clears it from the URL.
  const { game, setGame } = shelf
  const [initialGame] = useState(game)
  // True from mount until the URL's game is selected (or found missing), so
  // the write below does not clear `game` before the pick lands.
  const pending = useRef(initialGame !== null)
  // A game newer than the build snapshot is not in the first answer: keep
  // waiting while only the snapshot shows, and drop the param once the live
  // items have settled (landed or failed) without it.
  const { liveItems, failed } = shelf
  const settled = liveItems === true || failed === true
  const resolved = useRef(initialGame === null)
  useEffect(() => {
    if (resolved.current) return
    const item = visible.find(
      (entry) => entry.id === initialGame || itemKey(entry) === initialGame,
    )
    if (item) {
      resolved.current = true
      select(item.id)
    } else if (settled) {
      resolved.current = true
      pending.current = false
      setGame(null)
    }
    // Later picks come from the page, not the URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, settled])
  const selectedKey = selected ? itemKey(selected) : null
  useEffect(() => {
    if (pending.current) {
      // Still waiting for the URL's game, nothing picked yet.
      if (selectedKey === null) return
      pending.current = false
      // The URL's game landing is not written back (the URL has it).
      if (selected.id === initialGame || selectedKey === initialGame) return
      // The visitor picked first: that pick settles the URL's game for good,
      // so the live items arriving later neither drop nor replace it.
      resolved.current = true
    }
    setGame(selectedKey)
    // `selected` and `initialGame` matter only through `selectedKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, setGame])
  // Show on the pick bar removes the button that had focus: put it on the
  // drawer's title, not the body. A pick from the list or a key keeps its focus.
  useEffect(() => {
    if (!selectedId) return
    const active = document.activeElement
    if (active && active !== document.body) return
    document.getElementById(SHEET_TITLE_ID)?.focus({ preventScroll: true })
  }, [selectedId])

  function focusList() {
    document.getElementById(LIST_ID)?.focus()
  }

  // The want list shows over the stage, where the sheet would: on a desktop
  // when the camera is on the box, with no rail when its button opened it. A
  // picked game's sheet takes the place, and a pick ends the list (it clears
  // the button's flag; a pick with the rail takes the camera to its section), so
  // closing the sheet does not bring the list back.
  const wantShown =
    want != null &&
    !poster &&
    selected == null &&
    ((railed && target === 'want') || (zoomOff && wantOpen))
  const wantFocus = useRef(null)
  useEffect(() => {
    if (wantShown || !wantFocus.current) return
    // The want button is gone while the shelf view shows: the stage takes it.
    const to =
      document.querySelector(wantFocus.current) ??
      document.getElementById(STAGE_ID)
    to?.focus()
    wantFocus.current = null
  }, [wantShown])
  // Browsing the shelf takes the view away from the room: the want sheet would
  // sit over the bookcase and the pick bar, so it closes (as a pick closes it).
  const closeWantSheet = useCallback(() => setWantOpen(false), [setWantOpen])
  function closeWant() {
    wantFocus.current = zoomOff ? '[data-want-tap]' : '[data-rail-id="want"]'
    setWantOpen(false)
    if (target === 'want') onTarget(null)
  }
  // Below lg the sheet (and the want list without the rail) is fixed over the bottom of
  // the viewport, up to 64% of it. On an unscrolled phone the stage starts
  // well down the page, so the case would sit under the sheet: when one opens,
  // the stage's top goes to the top of the viewport. A pick made from the list
  // is the reader's own scroll, left alone; Previous and Next do not scroll
  // again (the sheet stays open).
  const sidePanel = useMediaQuery('(min-width: 1024px)')
  const reduced = usePrefersReducedMotion()
  const sheetOpen = !poster && !sidePanel && (selected != null || wantShown)
  useEffect(() => {
    if (!sheetOpen) return
    if (selected != null && origin.current === 'list') return
    document.getElementById(STAGE_ID)?.scrollIntoView?.({
      block: 'start',
      behavior: reduced ? 'auto' : 'smooth',
    })
    // Once per opening: only the sheet's opening and closing matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetOpen])
  const canvasLayer = useRef(null)
  const canvasReady = useCanvasReady(canvasLayer, !poster)
  return {
    ...props,
    selectedId,
    select,
    deselect,
    navigate,
    hoverLabels,
    railed,
    pickTarget,
    want,
    wantEntries,
    openWant,
    playing,
    cartridge,
    dailyReady,
    crtDaily,
    hasN64,
    n64Shown,
    toggleN64,
    figures,
    backToRoom,
    cardsTo,
    spinesTo,
    toGames,
    searchField,
    games,
    clearAll,
    origin,
    selected,
    walk,
    walkIndex,
    focusList,
    wantShown,
    closeWantSheet,
    closeWant,
    canvasLayer,
    canvasReady,
  }
}
