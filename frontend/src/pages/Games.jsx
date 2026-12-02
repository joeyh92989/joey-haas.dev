import { useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import CoverKey from '../components/CoverKey.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import NowPlaying from '../components/NowPlaying.jsx'
import PageHeader from '../components/PageHeader.jsx'
import PosterCard from '../components/PosterCard.jsx'
import PosterGrid from '../components/PosterGrid.jsx'
import SpineCard from '../components/SpineCard.jsx'
import SpineKey from '../components/SpineKey.jsx'
import { Input } from '../components/ui/input.jsx'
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
import { tagMoreLabels } from '../content/tags.js'
import { catalogueNumbers } from '../lib/catalogue.js'
import { dailyPool } from '../lib/daily.js'
import { formatDate, ownerYear } from '../lib/formatDate.js'
import { STALE_HOURS } from '../lib/nightly.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { useSnapshotThenLive } from '../lib/useSnapshotThenLive.js'
import {
  countBy,
  filterItems,
  isDimmable,
  NO_FILTER,
  platformGroup,
  readShelfPref,
  searchItems,
  sortItems,
  STATUS_LABEL,
  STATUS_ORDER,
  writeShelfPref,
} from '../lib/shelf.js'
import { itemPath } from '../lib/spinePaths.js'
import {
  MAX_SHARE,
  filterByTags,
  hasTagFilter,
  noTags,
  tagChipGroups,
} from '../lib/tags.js'
import { bandCounts } from '../lib/next.js'
import { useMediaQuery } from '../lib/useMediaQuery.js'
import { SPINE_PROJECT } from '../components/dailyClasses.js'

const NARROW = '(max-width: 34rem)'
const COUNT = new Intl.NumberFormat('en')
const copy = spine.shelf
const games = spine.games
const SIZES = ['comfortable', 'compact']
const SKELETON_CARDS = 12
const NO_ITEMS = []
const NO_GAME_FILTER = { ...NO_FILTER, ...noTags('game') }
// More play styles than a row holds: the commonest show, the rest open.
const TAG_LIMITS = { play_style: 8 }

/** Whether the catalog was last refreshed over STALE_HOURS ago (or never). */
function isStale(refreshedAt, now) {
  return (
    !refreshedAt || now - Date.parse(refreshedAt) > STALE_HOURS * 3600 * 1000
  )
}

/** The three figures over the grid. */
function GamesFigures({ stats }) {
  const fig = games.figures
  const finished = stats.by_status.finished ?? 0
  return (
    <StatTiles balanced>
      <StatTile label={fig.owned} value={stats.owned} />
      <StatTile
        label={fig.finished}
        value={finished}
        detail={
          stats.owned > 0
            ? fig.finishedShare(Math.round((finished / stats.owned) * 100))
            : null
        }
      />
      <StatTile
        label={fig.finishedIn(ownerYear())}
        value={stats.finished_this_year}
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
  const next = useSnapshotThenLive('next').data
  const status = useSnapshotThenLive('status').data
  const itemsRead = useSnapshotThenLive('items')
  const statsRead = useSnapshotThenLive('stats')
  const allItems = itemsRead.data ?? NO_ITEMS
  const items = allItems.filter((item) => item.type === 'game')
  const stats = statsRead.data
  const failed = itemsRead.failed
  const liveItems = itemsRead.live
  const retry = () => {
    itemsRead.retry()
    if (statsRead.failed) statsRead.retry()
  }
  const [filters, setFilters] = useState(NO_GAME_FILTER)
  // The site search's no-match link lands here as /shelf?q=… (redirected to
  // /shelf/games?q=…), also from the page itself, where it stays mounted: a
  // new q replaces the query. Never written back, so typing does not rewrite
  // the URL.
  const [searchParams, setSearchParams] = useSearchParams()
  const urlQuery = searchParams.get('q')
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
  const [query, setQuery] = useState(() => urlQuery ?? '')
  const [seenUrlQuery, setSeenUrlQuery] = useState(urlQuery)
  if (urlQuery !== seenUrlQuery) {
    setSeenUrlQuery(urlQuery)
    if (urlQuery !== null) setQuery(urlQuery)
  }
  const [sort, setSort] = useState({ value: 'added', direction: 'desc' })
  const [seed, setSeed] = useState(() => Date.now())
  const [size, setSize] = useState(() => {
    const stored = readShelfPref('shelf.public.size', 'comfortable')
    return SIZES.includes(stored) ? stored : 'comfortable'
  })
  const [dim, setDim] = useState(() => readShelfPref('shelf.public.dim', false))
  const narrow = useMediaQuery(NARROW)
  const [chartsOpen, setChartsOpen] = useState(false)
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
      <PageHeader title={games.title} lede={games.lede} />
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

  const statusCounts = countBy(items, 'status')
  // Numbered over the whole shelf, so filtering never renumbers a card.
  const numbers = catalogueNumbers(items)
  const groups = [
    {
      key: 'status',
      label: copy.groupStatus,
      options: STATUS_ORDER.map((status) => ({
        value: status,
        label: STATUS_LABEL[status],
        count: statusCounts[status] ?? 0,
      })),
    },
  ]
  // Curated tags, not IGDB's raw genres: a chip that matches more than half
  // the shelf narrows nothing, so it is left out (lib/tags.js).
  groups.push(
    ...tagChipGroups('game', items, {
      maxShare: MAX_SHARE,
      limit: TAG_LIMITS,
      selected: filters,
      moreLabel: tagMoreLabels,
    }),
  )
  const platforms = platformGroup(items)
  if (platforms) groups.push(platforms)
  const toggles = [
    {
      key: 'wanted',
      label: 'Want',
      count: items.filter((item) => item.wanted).length,
    },
  ]
  const visible = sortItems(
    filterByTags(
      filterItems(searchItems(items, query), filters),
      'game',
      filters,
    ),
    sort.value,
    sort.direction,
    seed,
  )
  const filtered =
    query.trim() !== '' ||
    Object.keys(NO_FILTER).some((key) => filters[key] !== NO_FILTER[key]) ||
    hasTagFilter('game', filters)
  const pagingKey = JSON.stringify([filters, query.trim(), sort, seed])
  const tonightTitle = next ? bandCounts(next).tonight : null
  const months = lastTwelveMonths()
  const hasRatings = stats && Object.keys(stats.rating_histogram).length > 0
  const hasRecentFinishes =
    stats && months.some((month) => stats.finishes_by_month[month.key])

  function clearAll() {
    setFilters(NO_GAME_FILTER)
    setQuery('')
    // Clear filters unmounts itself; focus would fall to the body.
    searchField.current?.focus()
  }

  return (
    <section>
      {header}
      <LoadState
        className="mt-3"
        failed={failed}
        stale
        live={liveItems}
        onRetry={retry}
      />

      {items.length === 0 ? (
        <EmptyState title={games.empty} />
      ) : (
        <>
          {stats && (
            <div className="mt-6">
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
            {layout === 'spines' ? <SpineKey /> : <CoverKey statuses={false} />}
          </ResultBar>

          <ShelfToolbar
            labelled
            groups={groups}
            toggles={toggles}
            filters={filters}
            onFiltersChange={setFilters}
            sort={sort}
            onSortChange={setSort}
            seed={seed}
            onShuffle={() => setSeed((current) => current + 1)}
            size={size}
            onSizeChange={changeSize}
            dim={dim}
            onDimChange={changeDim}
            layout={layout}
            onLayoutChange={changeLayout}
          />

          {visible.length === 0 ? (
            <EmptyState
              title={
                query.trim() ? games.noMatchSearch(query.trim()) : games.noMatch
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
                    to={itemPath(item)}
                    number={numbers.get(item.id)}
                  />
                ) : (
                  <PosterCard
                    item={item}
                    to={itemPath(item)}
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
                    <StatusBar byStatus={stats.by_status} headingLevel={3} />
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
                    <OnCartridge byFormat={stats.by_format} headingLevel={3} />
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
