import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Button } from '../components/ui/button.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import SpineHeader from '../components/SpineHeader.jsx'
import PageHeader from '../components/PageHeader.jsx'
import ResultBar from '../components/ResultBar.jsx'
import ShelfToolbar from '../components/ShelfToolbar.jsx'
import { Input } from '../components/ui/input.jsx'
import RoomSheet, { SHEET_TITLE_ID } from '../components/shelf3d/RoomSheet.jsx'
import RoomWantList from '../components/shelf3d/RoomWantList.jsx'
import {
  RoomWantProvider,
  useRoomWant,
} from '../components/shelf3d/RoomWantData.jsx'
import { BrowseContext } from '../components/shelf3d/RoomStageUi.jsx'
import RoomPoster from '../components/shelf3d/RoomPoster.jsx'
import RoomFacts from '../components/shelf3d/RoomFacts.jsx'
import RoomRail from '../components/shelf3d/RoomRail.jsx'
import RoomStrip from '../components/shelf3d/RoomStrip.jsx'
import { planBookcase } from '../components/shelf3d/room/buildBookcase.js'
import {
  bookcaseSections,
  platformFirst,
  sectionForSelect,
} from '../components/shelf3d/room/sections.js'
import { isTarget } from '../components/shelf3d/room/targets.js'
import { cartridgeGame } from '../components/shelf3d/RoomProps.jsx'
import RoomSceneView from '../components/shelf3d/RoomScene.jsx'
import SceneView from '../components/shelf3d/Scene.jsx'
import ShelfErrorBoundary from '../components/shelf3d/ShelfErrorBoundary.jsx'
import {
  shelf3dCopy,
  shelf3dHoverLabels,
  shelf3dPage,
  shelf3dPresets,
  shelf3dRail,
} from '../content/shelf3d.js'
import { spine } from '../content/spine.js'
import ShelfList from '../components/shelf3d/ShelfList.jsx'
import { parseQuality } from '../components/shelf3d/useQuality.js'
import {
  SelectionProvider,
  useShelfSelection,
} from '../components/shelf3d/SelectionContext.jsx'
import {
  SHELF_LINKS,
  SHELF_SEARCH,
  SHELF_TOP,
} from '../components/shelf-classes.js'
import { SHELF_SORTS, writeShelfPref } from '../lib/shelf.js'
import { presetCounts } from '../lib/shelf3dCamera.js'
import { matchSet } from '../lib/shelf3dMatch.js'
import { useFlag } from '../lib/flags.js'
import { shelfFigures } from '../lib/shelfFigures.js'
import { layoutShelf } from '../lib/shelf3dLayout.js'
import { useMediaQuery } from '../lib/useMediaQuery.js'
import { usePrefersReducedMotion } from '../lib/usePrefersReducedMotion.js'
import { useElementAspect } from '../lib/useElementAspect.js'
import { useGamesShelf } from '../lib/useGamesShelf.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { hasWebGL, isSoftwareGL } from '../lib/webgl.js'
import { cn } from '../lib/utils.js'
import { useCanvasReady } from '../lib/useCanvasReady.js'
import { itemKey, itemPath } from '../lib/spinePaths.js'
import { withFrom } from '../lib/shelfFrom.js'
import { carriedSearch, viewLinkClick } from '../lib/viewSwitch.js'

/** The 3D shelf (#708). */
export default function Shelf3D() {
  usePageTitle(shelf3dPage.headTitle)
  const [webgl] = useState(hasWebGL)
  // The bookcase holds what I own: no sold games, and no Want list tab.
  const shelf = useGamesShelf({ ownedOnly: true })
  const { itemsRead, failed, liveItems, retry, ordered, visible, numbers } =
    shelf
  // The cozy room is the scene for everyone (the `shelf3dRoom` flag, `?flags=shelf3dRoom` in dev).
  const roomFlag = useFlag('shelf3dRoom')
  const room = roomFlag === true
  const checking = roomFlag === 'checking'
  // `?q=`, `?hud=1` and `?poster=1`; a canvas that runs too slowly asks for the poster too.
  const [params] = useSearchParams()
  const quality = useMemo(() => parseQuality(params), [params])
  const [tooSlow, setTooSlow] = useState(false)
  const onPoster = useCallback(() => setTooSlow(true), [])
  // With the room on, the still image replaces both the canvas and the old
  // no-WebGL page, and the list stays beside it.
  // A CPU rasteriser draws the room at 0.65 to 1 core-second a frame: it gets the
  // poster up front, with no canvas built, unless `?quality=` asks for the room.
  const [software] = useState(isSoftwareGL)
  const poster =
    room &&
    (!webgl ||
      quality.poster ||
      tooSlow ||
      (software && quality.pinned === null))
  const [stage, aspect] = useElementAspect()
  const [preset, setPreset] = useState(null)
  // The flat scene's camera presets and layout: the room does not read either.
  const counts = useMemo(
    () => (room ? NO_COUNTS : presetCounts(ordered)),
    [room, ordered],
  )
  // The layout holds every game in the current sort, whatever the search and
  // filters say, so a search dims cases in place and never moves one. Keyed on
  // what the layout reads, not on `ordered`'s identity (a fresh array every
  // render), so the slots keep their identity and memo(Case) hits.
  const layoutKey = ordered
    .map((i) => [i.id, i.platform, i.disc_format, i.status, i.favorite].join())
    .join('|')
  const layout = useMemo(
    () => (room ? null : layoutShelf(ordered, { aspect })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [room, layoutKey, aspect],
  )
  // The lit cases. A new Set only when the matching ids change, so the memoised
  // scene does not re-render on a hover.
  const visibleKey = visible.map((i) => i.id).join('|')
  const matched = useMemo(
    () => matchSet(visible, shelf.filtered),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleKey, shelf.filtered],
  )
  // The room's bookcase stands platform first, then the page's sort (so its
  // sections exist whatever the sort); the cards and the flat scene keep the
  // sort as is. The rail and the hit proxies read the same plan and sections.
  const roomItems = useMemo(
    () => (room ? platformFirst(ordered) : ordered),
    [room, ordered],
  )
  const planKey = room
    ? roomItems
        .map((i) => [i.id, i.platform, i.disc_format, i.status].join())
        .join('|')
    : ''
  const plan = useMemo(
    () => (room ? planBookcase(roomItems) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [planKey],
  )
  const sections = useMemo(
    () => (plan ? bookcaseSections(plan) : NO_SECTIONS),
    [plan],
  )
  // The zoom target rides in the URL (`at=n64`). Phones keep their stages and
  // ignore it; an `at` the room does not have is no target.
  // Below `lg` (and on a touch screen) the room has no rail, no clickable
  // places and no zoom, and keeps the page's sort, as before #757; `at` is only
  // carried in the URL there.
  const touchy = useMediaQuery('(pointer: coarse), (max-width: 767px)')
  const zoomOff = useMediaQuery('(pointer: coarse), (max-width: 1023px)')
  const { at, setAt } = shelf
  const target = room && !zoomOff && isTarget(at, sections) ? at : null
  // An `at` that names nothing the room has (an unknown id, a section the
  // data no longer makes) is dropped once the games are known.
  const known = itemsRead.data != null
  useEffect(() => {
    if (room && !zoomOff && known && at && !isTarget(at, sections)) setAt(null)
  }, [room, zoomOff, known, at, sections, setAt])
  const zoomOut = useCallback(() => setAt(null), [setAt])
  // The want list without the rail (a phone, or under 1024 px): a bottom sheet
  // opened by the button over the want box, with no camera move (the rail opens
  // it with the `want` target). It does not outlive the width: widening past
  // 1024 px and narrowing back leaves it shut.
  const [wantOpen, setWantOpen] = useState(false)
  if (!zoomOff && wantOpen) setWantOpen(false)
  // A pick that starts outside its case's section (the list, Previous and
  // Next, the TV, the console) first takes the camera to the section. It is
  // set in the same event as the selection, so one render holds both and the
  // case stays in its slot until the camera arrives (`holdFly`). A phone keeps
  // its own stages.
  const onSelect = useCallback(
    (id) => {
      setWantOpen(false)
      if (!room || zoomOff) return
      const to = sectionForSelect({ id, plan, sections, target })
      if (to) setAt(to.id)
    },
    [room, zoomOff, plan, sections, target, setAt],
  )
  const fallback = (
    <EmptyState
      title={shelf3dCopy.fallbackTitle}
      line={shelf3dCopy.fallbackLine}
      action={{
        label: shelf3dCopy.fallbackAction,
        to: shelf3dCopy.fallbackTo,
      }}
    />
  )
  return (
    <section data-view-page="3d">
      <SpineHeader />
      <PageHeader title="3D shelf" lede={shelf3dCopy.lede} />
      {!webgl && !room && !checking ? (
        fallback
      ) : !itemsRead.data ? (
        <LoadState loading={!failed} failed={failed} onRetry={retry} />
      ) : (
        <>
          <LoadState failed={failed} stale live={liveItems} onRetry={retry} />
          <WantSource room={room}>
            <SelectionProvider
              zoomed={target != null}
              onZoomOut={zoomOut}
              onSelect={onSelect}
            >
              <ShelfBody
                shelf={shelf}
                matched={matched}
                ordered={ordered}
                roomItems={roomItems}
                plan={plan}
                sections={sections}
                target={target}
                onTarget={setAt}
                touchy={touchy}
                zoomOff={zoomOff}
                visible={visible}
                numbers={numbers}
                layout={layout}
                stage={stage}
                counts={counts}
                preset={preset}
                room={room}
                poster={poster}
                quality={quality}
                onPoster={onPoster}
                checking={checking}
                setPreset={setPreset}
                fallback={fallback}
                wantOpen={wantOpen}
                setWantOpen={setWantOpen}
              />
            </SelectionProvider>
          </WantSource>
        </>
      )}
    </section>
  )
}

/**
 * The want list's data, read only while the room is on. The provider is always
 * there, so the tree under it keeps its place when the room's flag resolves.
 */
function WantSource({ room, children }) {
  return <RoomWantProvider enabled={room}>{children}</RoomWantProvider>
}

const NO_SECTIONS = []
const NO_COUNTS = { all: 0, playing: 0, favorites: 0 }
const NO_ENTRIES = []
const STAGE_ID = 'shelf3d-stage'
const LIST_ID = 'shelf3d-list'

// Memoised: ShelfBody re-renders on every hover (it reads the selection
// context), and the canvas tree only needs to follow its own props.
const Scene = memo(SceneView)
const RoomScene = memo(RoomSceneView)

/**
 * The page's body, inside the selection provider: the canvas, and beside it
 * (below it on a phone) the drawer and the list, all on one selection.
 */
function ShelfBody({
  shelf,
  matched,
  ordered,
  roomItems,
  plan,
  sections,
  target,
  onTarget,
  touchy,
  zoomOff,
  visible,
  numbers,
  layout,
  stage,
  counts,
  preset,
  room,
  poster,
  quality,
  onPoster,
  checking,
  setPreset,
  fallback,
  wantOpen,
  setWantOpen,
}) {
  const { selectedId, select, deselect } = useShelfSelection()
  const navigate = useNavigate()
  // The desktop rail and the stage's own clicks: a new target puts a shown
  // case back first (it flies relative to the camera). null is the whole room.
  const hoverLabels = useMemo(() => shelf3dHoverLabels(), [])
  const railed = room && !zoomOff && !checking && !poster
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
  const toGames = { load: () => import('./Games.jsx') }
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
  // them); on the cards and the plain scene, the page's sort.
  const walk = useMemo(() => {
    if (!room) return visible
    const shown = new Set(visible.map((item) => item.id))
    return (zoomOff ? ordered : roomItems).filter((item) => shown.has(item.id))
  }, [room, zoomOff, ordered, roomItems, visible])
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
    room &&
    want != null &&
    !poster &&
    !checking &&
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
  const sheetOpen =
    room &&
    !poster &&
    !checking &&
    !sidePanel &&
    (selected != null || wantShown)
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
  const wantPanel = wantShown ? (
    <RoomWantList
      want={want}
      focusOnMount={zoomOff}
      placement="stage"
      onClose={closeWant}
    />
  ) : null
  const canvasLayer = useRef(null)
  const canvasReady = useCanvasReady(canvasLayer, !poster && !checking)
  // The stage is full width at 16:9 (3:4 on a phone) with the room on, and the
  // sheet overlays its right edge from lg up (a bottom sheet below); with the
  // room off the old two columns.
  const stageBlock = (
    <BrowseContext.Provider value={closeWantSheet}>
      <ShelfErrorBoundary fallback={fallback}>
        <div
          id={STAGE_ID}
          ref={stage}
          tabIndex={-1}
          onPointerDown={() => {
            origin.current = 'stage'
          }}
          className={
            room
              ? 'relative aspect-[3/4] w-full focus:outline-none md:aspect-video'
              : 'relative aspect-[3/4] max-h-[75vh] w-full focus:outline-none md:aspect-[4/3]'
          }
        >
          {checking ? null : poster ? (
            <RoomPoster />
          ) : (
            <>
              {/* In the box from the first paint, so the page does not grow
                when the canvas arrives: a plain panel. The poster is only for
                a device that will not run the canvas; here it would download
                the fallback image and say "3D is off" under a canvas that is
                about to fade in. */}
              <div aria-hidden="true" className="absolute inset-0">
                <div className="h-full w-full bg-muted" />
              </div>
              <div
                ref={canvasLayer}
                className={cn(
                  'absolute inset-0 transition-opacity duration-300 motion-reduce:transition-none',
                  canvasReady ? 'opacity-100' : 'opacity-0',
                )}
              >
                {room ? (
                  <RoomScene
                    items={zoomOff ? ordered : roomItems}
                    plan={zoomOff ? null : plan}
                    target={target}
                    onTarget={zoomOff ? undefined : pickTarget}
                    sections={sections}
                    labels={hoverLabels}
                    numbers={numbers}
                    matched={matched}
                    dimFinished={shelf.dim}
                    figures={figures}
                    wantCounts={want?.counts ?? null}
                    onWant={openWant}
                    wantOpen={wantShown}
                    staged={zoomOff}
                    quality={quality}
                    onPoster={onPoster}
                  />
                ) : (
                  <Scene
                    layout={layout}
                    items={ordered}
                    numbers={numbers}
                    matched={matched}
                    preset={preset}
                  />
                )}
              </div>
            </>
          )}
          {/* Nothing matches: say so on the stage, with the cards page's words
            and Clear. Visual only (no live region): the list below keeps the
            announced empty state. */}
          {room && !checking && visible.length === 0 && (
            <div
              data-stage-empty
              className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4"
            >
              <div className="pointer-events-auto max-w-md">
                <EmptyState
                  title={
                    shelf.query.trim()
                      ? games.noMatchSearch(shelf.query.trim())
                      : games.noMatch
                  }
                  action={{ label: spine.shelf.clear, onClick: clearAll }}
                />
              </div>
            </div>
          )}
        </div>
      </ShelfErrorBoundary>
    </BrowseContext.Provider>
  )
  const presetBlock =
    !room && !checking ? (
      <div
        role="group"
        aria-label={shelf3dCopy.presetsLabel}
        className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1"
      >
        {shelf3dPresets.map(({ name, label, empty }) => {
          const none = counts[name] === 0
          return (
            <span key={name} className="inline-flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={none}
                aria-pressed={(preset?.name ?? 'all') === name}
                onClick={() => setPreset((p) => ({ name, n: (p?.n ?? 0) + 1 }))}
              >
                {label}
              </Button>
              {none && (
                <span className="text-sm text-muted-foreground">{empty}</span>
              )}
            </span>
          )
        })}
      </div>
    ) : null
  const drawer = selected ? (
    <RoomSheet
      item={selected}
      number={numbers.get(selected.id)}
      prevId={walkIndex > 0 ? walk[walkIndex - 1].id : null}
      nextId={
        walkIndex >= 0 && walkIndex < walk.length - 1
          ? walk[walkIndex + 1].id
          : null
      }
      to={withFrom(itemPath(selected), new URLSearchParams(shelf.search))}
      focusOnMount={false}
      placement={room ? 'stage' : 'inline'}
      onSelect={select}
      onClose={deselect}
      returnFocus={() => {
        if (origin.current === 'list') focusList()
        else document.getElementById(STAGE_ID)?.focus()
      }}
    />
  ) : null
  const listBlock =
    visible.length === 0 ? (
      <EmptyState
        title={
          shelf.query.trim()
            ? games.noMatchSearch(shelf.query.trim())
            : games.noMatch
        }
      />
    ) : (
      <ShelfList
        items={visible}
        numbers={numbers}
        selectedId={selectedId}
        onSelect={(id) => {
          origin.current = 'list'
          select(id)
        }}
        onOpen={() => {
          origin.current = 'list'
          document.getElementById(SHEET_TITLE_ID)?.focus()
        }}
      />
    )

  return (
    <>
      <a
        className="skip-link"
        href={`#${LIST_ID}`}
        onClick={(event) => {
          event.preventDefault()
          focusList()
        }}
      >
        {shelf3dCopy.skipLink}
      </a>
      <div className={`shelf-top ${SHELF_TOP}`}>
        <p
          role="group"
          aria-label={shelf3dCopy.viewsLabel}
          data-view-group
          className={`shelf-links items-center max-[700px]:[&_a]:min-w-11 max-[700px]:[&_a]:justify-center ${SHELF_LINKS}`}
        >
          <Link
            to={cardsTo}
            data-view="cards"
            aria-label={shelf3dCopy.cardsLinkName}
            onClick={viewLinkClick(navigate, cardsTo, {
              ...toGames,
              view: 'cards',
            })}
          >
            {shelf3dCopy.cardsLink}
          </Link>{' '}
          <span aria-hidden="true">·</span>{' '}
          <Link
            to={spinesTo}
            data-view="spines"
            aria-label={shelf3dCopy.spinesLinkName}
            onClick={viewLinkClick(navigate, spinesTo, {
              ...toGames,
              view: 'spines',
            })}
          >
            {shelf3dCopy.spinesLink}
          </Link>
          {/* The page's own place in the view links: the focus target after a
              switch here, named for assistive technology only. */}
          <span
            className="visually-hidden"
            data-view="3d"
            aria-current="page"
            tabIndex={-1}
          >
            {' '}
            3D shelf, current view
          </span>
        </p>
        <label className={`shelf-search ${SHELF_SEARCH}`}>
          <span className="visually-hidden">{games.search}</span>
          <Input
            ref={searchField}
            id="shelf-search"
            name="q"
            type="search"
            placeholder={games.search}
            className="max-[700px]:min-h-11"
            value={shelf.query}
            onChange={(event) => shelf.setQuery(event.target.value)}
          />
        </label>
      </div>
      <ResultBar
        shown={visible.length}
        total={shelf.items.length}
        filtered={shelf.filtered}
        noun={games.noun}
        onClear={clearAll}
      />
      {/* The spines layout leaves out the poster size and dim controls,
          which only the 2D grids have. */}
      <ShelfToolbar
        labelled
        layout="spines"
        groups={shelf.groups}
        toggles={shelf.toggles}
        filters={shelf.filters}
        onFiltersChange={shelf.setFilters}
        sort={shelf.sort}
        onSortChange={shelf.setSort}
        sorts={SHELF_SORTS}
        seed={shelf.seed}
        onShuffle={() => shelf.setSeed((current) => current + 1)}
        showDim={room}
        dim={shelf.dim}
        onDimChange={(next) => {
          shelf.setDim(next)
          writeShelfPref('shelf.public.dim', next)
        }}
      />
      {room ? (
        <div className="mt-4 flex flex-col gap-4">
          <div
            className={cn(
              'min-w-0',
              railed && 'lg:grid lg:grid-cols-[10.5rem_minmax(0,1fr)] lg:gap-4',
            )}
          >
            {railed && (
              <RoomRail
                sections={sections}
                target={target}
                onTarget={pickTarget}
                playing={playing}
                cartridge={cartridge}
                figures={figures}
                extraRoomEntries={wantEntries}
              />
            )}
            <div className="min-w-0">
              {/* The stage, its overlays and the panels in one positioned box,
                  so a panel's lg height bound is the stage's, not the column's
                  (which also holds the strip and the facts). */}
              <div data-stage-box className="relative">
                {stageBlock}
                {railed && target != null && (
                  <div className="absolute left-3 top-3 z-10 flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="lg"
                      className="bg-background/90"
                      onClick={backToRoom}
                    >
                      {shelf3dRail.back}
                    </Button>
                    {target === 'board' && (
                      <Button
                        variant="outline"
                        size="lg"
                        className="bg-background/90"
                        nativeButton={false}
                        render={<Link to={shelf3dRail.overviewTo} />}
                      >
                        {shelf3dRail.openOverview}
                      </Button>
                    )}
                  </div>
                )}
                {drawer}
                {wantPanel}
              </div>
              {!checking && <RoomStrip items={roomItems} />}
              {room && !checking && !railed && (
                <RoomFacts
                  playing={playing}
                  cartridge={cartridge}
                  figures={figures}
                  linkFor={(game) =>
                    withFrom(itemPath(game), new URLSearchParams(shelf.search))
                  }
                />
              )}
              {room && touchy && !poster && !checking && (
                <p className="mt-2 text-sm text-muted-foreground">
                  {shelf3dCopy.touchHint}
                </p>
              )}
            </div>
          </div>
          {listBlock}
        </div>
      ) : (
        <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_22rem] md:items-start">
          <div className="min-w-0">
            {presetBlock}
            {stageBlock}
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            {selected && drawer}
            {listBlock}
          </div>
        </div>
      )}
    </>
  )
}
