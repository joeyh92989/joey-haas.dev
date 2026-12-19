import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import EmptyState from '../components/EmptyState.jsx'
import RoomSheet, { SHEET_TITLE_ID } from '../components/shelf3d/RoomSheet.jsx'
import RoomWantList from '../components/shelf3d/RoomWantList.jsx'
import RoomFacts from '../components/shelf3d/RoomFacts.jsx'
import RoomRail from '../components/shelf3d/RoomRail.jsx'
import LightControl from '../components/shelf3d/LightControl.jsx'
import RoomStrip from '../components/shelf3d/RoomStrip.jsx'
import ShelfList from '../components/shelf3d/ShelfList.jsx'
import ShelfStage from '../components/shelf3d/ShelfStage.jsx'
import ShelfStageActions from '../components/shelf3d/ShelfStageActions.jsx'
import ShelfTop from '../components/shelf3d/ShelfTop.jsx'
import { lampDefault } from '../components/shelf3d/lightPresets.js'
import { useRoomLight } from '../components/shelf3d/useRoomLight.js'
import { STAGE_ID, useShelfBody } from '../components/shelf3d/useShelfBody.js'
import { cn } from '../lib/utils.js'
import { itemPath } from '../lib/spinePaths.js'
import { withFrom } from '../lib/shelfFrom.js'
import LoadState from '../components/LoadState.jsx'
import SpineHeader from '../components/SpineHeader.jsx'
import PageHeader from '../components/PageHeader.jsx'
import { RoomWantProvider } from '../components/shelf3d/RoomWantData.jsx'
import { planBookcase } from '../components/shelf3d/room/buildBookcase.js'
import {
  bookcaseSections,
  platformFirst,
  sectionForSelect,
} from '../components/shelf3d/room/sections.js'
import { isTarget } from '../components/shelf3d/room/targets.js'
import { shelf3dCopy, shelf3dPage } from '../content/shelf3d.js'
import { parseQuality } from '../components/shelf3d/useQuality.js'
import { SelectionProvider } from '../components/shelf3d/SelectionContext.jsx'
import { readShelfPref, writeShelfPref } from '../lib/shelf.js'
import { matchSet } from '../lib/shelf3dMatch.js'
import { useMediaQuery } from '../lib/useMediaQuery.js'
import { useElementAspect } from '../lib/useElementAspect.js'
import { useGamesShelf } from '../lib/useGamesShelf.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { useThemeTokens } from '../lib/useThemeTokens.js'
import { hasWebGL, isSoftwareGL } from '../lib/webgl.js'

const LAMP_KEY = 'shelf.public.room.lamp'

/**
 * The stored lamp choice (#854): `'on'` and `'off'` are choices, anything else
 * (nothing stored, garbage, a throwing storage) is no choice, `null`.
 */
function readLampOverride() {
  const stored = readShelfPref(LAMP_KEY, '')
  return stored === 'on' ? true : stored === 'off' ? false : null
}

/** The 3D shelf (#708). */
export default function Shelf3D() {
  usePageTitle(shelf3dPage.headTitle)
  const [webgl] = useState(hasWebGL)
  // The bookcase holds what I own: no sold games, and no Want list tab.
  const shelf = useGamesShelf({ ownedOnly: true })
  const { itemsRead, failed, liveItems, retry, ordered, visible, numbers } =
    shelf
  // `?q=`, `?hud=1` and `?poster=1`; a canvas that runs too slowly asks for the poster too.
  const [params] = useSearchParams()
  const quality = useMemo(() => parseQuality(params), [params])
  const [tooSlow, setTooSlow] = useState(false)
  const onPoster = useCallback(() => setTooSlow(true), [])
  // The canvas lost its WebGL context: the scene shows a reload line, so the
  // Light row (which only steers the canvas) goes too.
  const [lost, setLost] = useState(false)
  const onLost = useCallback(() => setLost(true), [])
  // Where the room cannot run, the still image replaces the canvas and the
  // list stays beside it.
  // A CPU rasteriser draws the room at 0.65 to 1 core-second a frame: it gets the
  // poster up front, with no canvas built, unless `?quality=` asks for the room.
  const [software] = useState(isSoftwareGL)
  const poster =
    !webgl || quality.poster || tooSlow || (software && quality.pinned === null)
  const [stage] = useElementAspect()
  // The room's light (#856): Auto follows the visitor's clock, or a stored
  // preset; the scene gets the resolved preset, the row under the stage the choice.
  const roomLight = useRoomLight()
  // The bedroom lamp (#854, #1257): until it is switched it follows the light
  // (on for golden, dusk and night, off for morning); with `?light=theme`
  // there is no preset, so it follows the theme. A switch is kept in storage,
  // and when storage throws it still holds for the visit.
  const { theme } = useThemeTokens()
  const [lampOverride, setLampOverride] = useState(readLampOverride)
  const lampOn =
    lampOverride ??
    (quality.themeLight ? theme === 'dark' : lampDefault(roomLight.preset))
  const onLamp = useCallback(() => {
    setLampOverride(!lampOn)
    writeShelfPref(LAMP_KEY, lampOn ? 'off' : 'on')
  }, [lampOn])
  // The lit cases. A new Set only when the matching ids change, so the memoised
  // scene does not re-render on a hover.
  const visibleKey = visible.map((i) => i.id).join('|')
  const matched = useMemo(
    () => matchSet(visible, shelf.filtered),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleKey, shelf.filtered],
  )
  // The room's bookcase stands platform first, then the page's sort (so its
  // sections exist whatever the sort); the cards keep the sort as is. The
  // rail and the hit proxies read the same plan and sections.
  const roomItems = useMemo(() => platformFirst(ordered), [ordered])
  const planKey = roomItems
    .map((i) => [i.id, i.platform, i.disc_format, i.status].join())
    .join('|')
  const plan = useMemo(
    () => planBookcase(roomItems),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [planKey],
  )
  const sections = useMemo(() => bookcaseSections(plan), [plan])
  // The zoom target rides in the URL (`at=n64`). Phones keep their stages and
  // ignore it; an `at` the room does not have is no target.
  // Below `lg` (and on a touch screen) the room has no rail, no clickable
  // places and no zoom, and keeps the page's sort, as before #757; `at` is only
  // carried in the URL there.
  const touchy = useMediaQuery('(pointer: coarse), (max-width: 767px)')
  const zoomOff = useMediaQuery('(pointer: coarse), (max-width: 1023px)')
  const { at, setAt } = shelf
  const target = !zoomOff && isTarget(at, sections) ? at : null
  // An `at` that names nothing the room has (an unknown id, a section the
  // data no longer makes) is dropped once the games are known.
  const known = itemsRead.data != null
  useEffect(() => {
    if (!zoomOff && known && at && !isTarget(at, sections)) setAt(null)
  }, [zoomOff, known, at, sections, setAt])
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
      if (zoomOff) return
      const to = sectionForSelect({ id, plan, sections, target })
      if (to) setAt(to.id)
    },
    [zoomOff, plan, sections, target, setAt],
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
      {!itemsRead.data ? (
        <LoadState loading={!failed} failed={failed} onRetry={retry} />
      ) : (
        <>
          <LoadState failed={failed} stale live={liveItems} onRetry={retry} />
          <RoomWantProvider enabled>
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
                stage={stage}
                poster={poster}
                quality={quality}
                onPoster={onPoster}
                lost={lost}
                onLost={onLost}
                fallback={fallback}
                wantOpen={wantOpen}
                setWantOpen={setWantOpen}
                lampOn={lampOn}
                onLamp={onLamp}
                roomLight={roomLight}
              />
            </SelectionProvider>
          </RoomWantProvider>
        </>
      )}
    </section>
  )
}

/**
 * The page's body, inside the selection provider: the canvas, and beside it
 * (below it on a phone) the drawer and the list, all on one selection.
 */
function ShelfBody(props) {
  const body = useShelfBody(props)
  const {
    shelf,
    roomItems,
    sections,
    target,
    zoomOff,
    visible,
    numbers,
    poster,
    lost,
    quality,
    roomLight,
    touchy,
    selectedId,
    select,
    deselect,
    railed,
    pickTarget,
    want,
    wantEntries,
    playing,
    cartridge,
    dailyReady,
    hasN64,
    n64Shown,
    toggleN64,
    figures,
    games,
    origin: originRef,
    selected,
    walk,
    walkIndex,
    focusList,
    wantShown,
    closeWant,
  } = body
  const wantPanel = wantShown ? (
    <RoomWantList
      want={want}
      focusOnMount={zoomOff}
      placement="stage"
      onClose={closeWant}
    />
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
      placement="stage"
      onSelect={select}
      onClose={deselect}
      returnFocus={() => {
        if (originRef.current === 'list') focusList()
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
          originRef.current = 'list'
          select(id)
        }}
        onOpen={() => {
          originRef.current = 'list'
          document.getElementById(SHEET_TITLE_ID)?.focus()
        }}
      />
    )

  return (
    <>
      <ShelfTop body={body} />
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
              daily={dailyReady}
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
              <ShelfStage body={body} />
              {railed && target != null && <ShelfStageActions body={body} />}
              {drawer}
              {wantPanel}
            </div>
            {!poster && !lost && !quality.themeLight && (
              <LightControl
                choice={roomLight.choice}
                preset={roomLight.preset}
                onChange={roomLight.setChoice}
              />
            )}
            <RoomStrip items={roomItems} />
            {!railed && (
              <RoomFacts
                playing={playing}
                daily={dailyReady}
                cartridge={cartridge}
                n64={hasN64 ? { pressed: n64Shown, onToggle: toggleN64 } : null}
                figures={figures}
                linkFor={(game) =>
                  withFrom(itemPath(game), new URLSearchParams(shelf.search))
                }
              />
            )}
            {touchy && !poster && (
              <p className="mt-2 text-sm text-muted-foreground">
                {shelf3dCopy.touchHint}
              </p>
            )}
          </div>
        </div>
        {listBlock}
      </div>
    </>
  )
}
