import { useEffect, useRef, useState } from 'react'
import {
  Link,
  useLocation,
  useNavigationType,
  useSearchParams,
} from 'react-router'
import CoverKey from '../components/CoverKey.jsx'
import FinishedBy from '../components/FinishedBy.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import NowPlaying from '../components/NowPlaying.jsx'
import PageHeader from '../components/PageHeader.jsx'
import PosterCard from '../components/PosterCard.jsx'
import PosterGrid from '../components/PosterGrid.jsx'
import RecommendGame from '../components/RecommendGame.jsx'
import SpineCard from '../components/SpineCard.jsx'
import SpineKey from '../components/SpineKey.jsx'
import { Input } from '../components/ui/input.jsx'
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../components/ui/tabs.jsx'
import WantList, { wantTotal } from '../components/WantList.jsx'
import { SECTION_HEAD } from '../components/prose-classes.js'
import {
  ATTRIBUTION,
  DISCLOSURE,
  SHELF_BEHIND,
  SHELF_LINKS,
  SHELF_OVERVIEW,
  SHELF_SEARCH,
  SHELF_TOP,
  SKELETON_COVER,
  SKELETON_GRID,
  SKELETON_LINE,
  SKELETON_LINE_SHORT,
} from '../components/shelf-classes.js'
import ResultBar from '../components/ResultBar.jsx'
import ShelfToolbar from '../components/ShelfToolbar.jsx'
import SpineHeader from '../components/SpineHeader.jsx'
import {
  FavoritesRow,
  FinishesStrip,
  OnCartridge,
  RatingHistogram,
  StatusBar,
  lastTwelveMonths,
} from '../components/ShelfOverview.jsx'
import StatTile, { StatTiles } from '../components/StatTile.jsx'
import { SHELF_STATS } from '../components/overview-classes.js'
import { cx } from '../lib/cx.js'
import { daily } from '../content/daily.js'
import { spine } from '../content/spine.js'
import { dailyPool } from '../lib/daily.js'
import { formatDate } from '../lib/formatDate.js'
import { wantGroups } from '../lib/wantGroups.js'
import { isStale, shelfFigures } from '../lib/shelfFigures.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { useFlag } from '../lib/flags.js'
import { useGamesShelf } from '../lib/useGamesShelf.js'
import { useSnapshotThenLive } from '../lib/useSnapshotThenLive.js'
import {
  isDimmable,
  readShelfPref,
  SHELF_SORTS,
  writeShelfPref,
} from '../lib/shelf.js'
import { itemPath } from '../lib/spinePaths.js'
import { withFrom } from '../lib/shelfFrom.js'
import { bandCounts } from '../lib/next.js'
import { useMediaQuery } from '../lib/useMediaQuery.js'
import { SPINE_PROJECT } from '../components/dailyClasses.js'

const NARROW = '(max-width: 34rem)'
const COUNT = new Intl.NumberFormat('en')
const copy = { ...spine.shelf, tabs: spine.games.tabs }
const games = spine.games
const SIZES = ['comfortable', 'compact']
const SKELETON_CARDS = 12

/** A tab's count, in the mono numerals of the page's other small figures. */
function TabCount({ value }) {
  return (
    <span className="font-mono text-xs text-muted-foreground tabular-nums">
      {COUNT.format(value)}
    </span>
  )
}

/** The three figures over the grid. */
function GamesFigures({ stats }) {
  const fig = games.figures
  const figures = shelfFigures(stats)
  return (
    <StatTiles
      balanced
      margin="mb-6 min-[701px]:mb-3 min-[701px]:[&_.stat-tile]:py-3"
    >
      <StatTile label={fig.owned} value={figures.owned} />
      <StatTile
        label={fig.finished}
        value={figures.finished}
        detail={
          figures.finishedPercent != null
            ? fig.finishedOf(
                figures.finishedOwned,
                figures.owned,
                figures.finishedPercent,
                figures.noLongerOwned,
              )
            : null
        }
      />
      <StatTile
        label={fig.finishedIn(figures.year)}
        value={figures.finishedThisYear}
      />
    </StatTiles>
  )
}

/**
 * The public Games list at /shelf/games (shelf split, item 3).
 *
 * Unlike every other public page, this one calls the API. The free-tier
 * backend sleeps after about fifteen minutes, so the page first paints the
 * build-time snapshot (lib/snapshot.js) and swaps in live data when it
 * arrives. Only without a snapshot does a first load wait on the wake-up,
 * which is announced beside a skeleton grid rather than hidden behind a
 * spinner that would read as broken rather than slow.
 *
 * The items snapshot holds every public type, so the page keeps the games;
 * its figures and charts read `stats?type=game` (`LIVE_PATHS`). Filtering
 * and sorting are client-side over the games. Poster size and dimming persist
 * under `shelf.public.*`; the filters and sort do not, so a returning visitor
 * sees the default shelf.
 */
export default function Games() {
  usePageTitle(`${games.title} · ${spine.name}`)
  // Read here, once: Tonight's title for the links line, the status for the
  // line under Overview.
  const nextRead = useSnapshotThenLive('next')
  const next = nextRead.data
  const status = useSnapshotThenLive('status').data
  const {
    itemsRead,
    stats,
    failed,
    liveItems,
    retry,
    items,
    ownedItems,
    wantedItems,
    show,
    setShow,
    numbers,
    query,
    setQuery,
    filters,
    setFilters,
    sort,
    setSort,
    seed,
    setSeed,
    dim,
    setDim,
    search: carried,
    game,
    groups,
    toggles,
    visible,
    filtered,
    pagingKey,
    reset,
  } = useGamesShelf()
  const [searchParams, setSearchParams] = useSearchParams()
  // A card's link carries the list's state as `from` once the list is
  // narrowed or re-sorted, so the game page can walk the same list.
  const listParams = new URLSearchParams(carried)
  const cardPath = (item) => withFrom(itemPath(item), listParams)
  // The 3D chip shows only while the flag is on for this visitor.
  const shelf3d = useFlag('shelf3d')
  // The spine view lives only in the URL (?view=spines): never the default,
  // never stored, so a share and the prerendered page agree.
  const layout = searchParams.get('view') === 'spines' ? 'spines' : 'cards'
  function changeLayout(next) {
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current)
        if (next === 'spines') params.set('view', 'spines')
        else params.delete('view')
        return params
      },
      { replace: true },
    )
  }
  const [size, setSize] = useState(() => {
    const stored = readShelfPref('shelf.public.size', 'comfortable')
    return SIZES.includes(stored) ? stored : 'comfortable'
  })
  // A switch from the 3D shelf with a game picked (`game=<slug>`): that card
  // gets a brief outline, once, when the page has its games, and the page does
  // not scroll to it. Later changes to the list or the URL do not repeat it.
  const [arrivedWith] = useState(game)
  const flashed = useRef(false)
  useEffect(() => {
    if (flashed.current || !itemsRead.data) return
    flashed.current = true
    if (!arrivedWith) return
    const href = itemPath(arrivedWith)
    const card = [...document.querySelectorAll('.poster-grid a')]
      .find((link) => link.getAttribute('href')?.split('?')[0] === href)
      ?.closest('li')
    card?.animate?.(
      [
        { outline: '2px solid var(--accent)', outlineOffset: '2px' },
        { outline: '2px solid transparent', outlineOffset: '2px' },
      ],
      { duration: 1600, easing: 'ease-out' },
    )
  }, [arrivedWith, itemsRead.data])
  // The 3D room's Overview link (`/shelf/games#overview`) arrives from another
  // route, where the browser does not scroll to a hash. Once, on a PUSH arrival
  // (Back/Forward keep the browser's scroll) or a fresh load of the hash (a
  // POP with the page still at the top), when the section exists, and not if
  // the visitor has already scrolled, typed or touched.
  const { hash } = useLocation()
  const navigationType = useNavigationType()
  const [arrival] = useState(() => ({
    overview:
      hash === '#overview' &&
      (navigationType === 'PUSH' ||
        (navigationType === 'POP' && window.scrollY === 0)),
  }))
  const overviewDone = useRef(false)
  const visitorActed = useRef(false)
  useEffect(() => {
    if (!arrival.overview) return undefined
    const acted = () => {
      visitorActed.current = true
    }
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'scroll']
    for (const type of events) window.addEventListener(type, acted)
    return () => {
      for (const type of events) window.removeEventListener(type, acted)
    }
  }, [arrival])
  useEffect(() => {
    if (!arrival.overview || overviewDone.current || !itemsRead.data) return
    const section = document.getElementById('overview')
    if (!section) return
    overviewDone.current = true
    if (!visitorActed.current) section.scrollIntoView?.({ block: 'start' })
  }, [arrival, itemsRead.data])
  const narrow = useMediaQuery(NARROW)
  // The charts start open when the hash asks for them, and open when it
  // changes to it (adjusted during render, not in an effect).
  const [chartsOpen, setChartsOpen] = useState(hash === '#overview')
  const [seenHash, setSeenHash] = useState(hash)
  if (hash !== seenHash) {
    setSeenHash(hash)
    if (hash === '#overview') setChartsOpen(true)
  }
  const searchField = useRef(null)
  // Read once, so a re-render never flips the catalog line's warning.
  const [mountedAt] = useState(() => Date.now())

  function changeSize(next) {
    setSize(next)
    writeShelfPref('shelf.public.size', next)
  }

  function changeDim(next) {
    setDim(next)
    writeShelfPref('shelf.public.dim', next)
  }

  const waiting = !itemsRead.data && !failed
  const header = (
    <>
      <SpineHeader />
      <PageHeader
        title={games.title}
        lede={show === 'want' ? games.want.lede : games.lede}
      />
    </>
  )

  if (!itemsRead.data) {
    return (
      <section>
        {header}
        <LoadState loading={waiting} failed={failed} onRetry={retry} />
        {waiting && (
          <ul className={`skeleton-grid ${SKELETON_GRID}`} aria-hidden="true">
            {Array.from({ length: SKELETON_CARDS }, (_, index) => (
              <li key={index} className="skeleton-card">
                <span className={`skeleton-cover ${SKELETON_COVER}`} />
                <span className={`skeleton-line ${SKELETON_LINE}`} />
                <span
                  className={`skeleton-line skeleton-line-short ${SKELETON_LINE} ${SKELETON_LINE_SHORT}`}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    )
  }

  const wants = wantGroups(next, wantedItems)
  const tonightTitle = next ? bandCounts(next).tonight : null
  const months = lastTwelveMonths()
  const hasRatings = stats && Object.keys(stats.rating_histogram).length > 0
  const hasRecentFinishes =
    stats && months.some((month) => stats.finishes_by_month[month.key])

  function clearAll() {
    reset()
    // Clear filters unmounts itself; focus would fall to the body.
    searchField.current?.focus()
  }

  return (
    <section data-view-page="cards">
      {header}
      <LoadState
        className="mt-3"
        failed={failed}
        stale
        live={liveItems}
        onRetry={retry}
      />
      <RecommendGame />

      <Tabs value={show} onValueChange={setShow}>
        <TabsList aria-label={copy.tabs.label}>
          <TabsTrigger value="owned">
            {copy.tabs.owned}
            <TabCount value={stats?.owned ?? ownedItems.length} />
          </TabsTrigger>
          <TabsTrigger value="want">
            {copy.tabs.want}
            {next && <TabCount value={wantTotal(wants)} />}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="want" className="text-[length:inherit]">
          <WantList
            groups={wants}
            loading={!next && !nextRead.failed}
            failed={nextRead.failed}
            hasData={!!next}
            onRetry={nextRead.retry}
          />
        </TabsContent>
        <TabsContent value="owned" className="text-[length:inherit]">
          {items.length === 0 ? (
            <EmptyState title={games.empty} />
          ) : (
            <>
              {stats && (
                <div className="mt-6 min-[701px]:mt-0">
                  <GamesFigures stats={stats} />
                </div>
              )}

              <NowPlaying items={items} linkFor={(item) => itemPath(item)} />

              <div className={`shelf-top ${SHELF_TOP}`}>
                <p className={`shelf-links ${SHELF_LINKS}`}>
                  <Link to={spine.next.path}>
                    {tonightTitle
                      ? `${spine.next.band.tonight} ${tonightTitle}`
                      : spine.next.band.lead}
                  </Link>
                  {dailyPool(items).length > 0 && (
                    <Link to={daily.path}>{daily.entry}</Link>
                  )}
                  <a href="#overview">{copy.overview}</a>
                </p>
                <label className={`shelf-search ${SHELF_SEARCH}`}>
                  <span className="visually-hidden">{games.search}</span>
                  <Input
                    ref={searchField}
                    id="shelf-search"
                    name="q"
                    type="search"
                    placeholder={games.search}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
              </div>

              <ResultBar
                shown={visible.length}
                total={items.length}
                filtered={filtered}
                noun={games.noun}
                onClear={clearAll}
              >
                {layout === 'spines' ? (
                  <SpineKey />
                ) : (
                  <CoverKey statuses={false}>
                    {items.some((item) => item.wanted) && (
                      <li>{copy.key.noLongerOwn}</li>
                    )}
                  </CoverKey>
                )}
              </ResultBar>

              <ShelfToolbar
                labelled
                groups={groups}
                toggles={toggles}
                filters={filters}
                onFiltersChange={setFilters}
                sort={sort}
                onSortChange={setSort}
                sorts={SHELF_SORTS}
                seed={seed}
                onShuffle={() => setSeed((current) => current + 1)}
                size={size}
                onSizeChange={changeSize}
                dim={dim}
                onDimChange={changeDim}
                layout={layout}
                onLayoutChange={changeLayout}
                threeD={shelf3d === true}
                carry={carried}
              />

              {visible.length === 0 ? (
                <EmptyState
                  title={
                    query.trim()
                      ? games.noMatchSearch(query.trim())
                      : games.noMatch
                  }
                />
              ) : (
                <PosterGrid
                  items={visible}
                  size={size}
                  layout={layout === 'spines' ? 'spines' : 'records'}
                  paged
                  resetKey={pagingKey}
                  renderCard={(item) =>
                    layout === 'spines' ? (
                      <SpineCard
                        item={item}
                        to={cardPath(item)}
                        number={numbers.get(item.id)}
                      />
                    ) : (
                      <PosterCard
                        item={item}
                        to={cardPath(item)}
                        number={numbers.get(item.id)}
                        dimmed={dim && isDimmable(item)}
                      />
                    )
                  }
                />
              )}

              <section
                className={`shelf-overview ${SHELF_OVERVIEW}`}
                id="overview"
                aria-labelledby="overview-title"
              >
                <h2 id="overview-title" className={SECTION_HEAD}>
                  {copy.overview}
                </h2>
                <FavoritesRow
                  items={items}
                  linkFor={(item) => itemPath(item)}
                  headingLevel={3}
                />
                {stats && stats.total > 0 && (
                  <>
                    {narrow && (
                      <button
                        type="button"
                        className={`disclosure ${DISCLOSURE}`}
                        aria-expanded={chartsOpen}
                        aria-controls={chartsOpen ? 'shelf-charts' : undefined}
                        onClick={() => setChartsOpen((open) => !open)}
                      >
                        {games.overviewCharts}
                      </button>
                    )}
                    {(!narrow || chartsOpen) && (
                      <div
                        className={cx('shelf-stats', SHELF_STATS)}
                        id="shelf-charts"
                      >
                        <StatusBar
                          byStatus={stats.by_status}
                          headingLevel={3}
                        />
                        <FinishedBy items={items} headingLevel={3} />
                        {hasRatings && (
                          <RatingHistogram
                            histogram={stats.rating_histogram}
                            average={stats.average_rating}
                            headingLevel={3}
                          />
                        )}
                        {hasRecentFinishes && (
                          <FinishesStrip
                            months={months}
                            byMonth={stats.finishes_by_month}
                            finishedThisYear={stats.finished_this_year}
                            headingLevel={3}
                          />
                        )}
                        <OnCartridge
                          byFormat={stats.by_format}
                          headingLevel={3}
                        />
                      </div>
                    )}
                  </>
                )}
                <p className={`shelf-behind ${SHELF_BEHIND}`}>
                  <span>{copy.behind}</span>{' '}
                  {status && (
                    <>
                      {copy.behindLine(
                        COUNT.format(status.titles),
                        status.stores_watched,
                        status.refreshed_at
                          ? formatDate(status.refreshed_at)
                          : null,
                        isStale(status.refreshed_at, mountedAt),
                      )}{' '}
                    </>
                  )}
                  <Link to={spine.links.post.to}>{spine.links.post.label}</Link>
                </p>
              </section>
            </>
          )}
        </TabsContent>
      </Tabs>

      <footer className={`attribution ${ATTRIBUTION}`}>
        <p className={`spine-project ${SPINE_PROJECT}`}>
          {spine.projectLine}{' '}
          <Link to={spine.links.post.to}>
            {spine.links.post.label} <span aria-hidden="true">&rarr;</span>
          </Link>{' '}
          <a href={spine.links.source.href}>
            {spine.links.source.label} <span aria-hidden="true">&rarr;</span>
          </a>
        </p>
        <p>
          Game data from{' '}
          <a href="https://www.igdb.com/" rel="noreferrer noopener">
            IGDB
          </a>
          .
        </p>
      </footer>
    </section>
  )
}
