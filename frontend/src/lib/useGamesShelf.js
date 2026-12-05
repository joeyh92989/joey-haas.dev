import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { tagMoreLabels } from '../content/tags.js'
import { spine } from '../content/spine.js'
import { catalogueNumbers } from './catalogue.js'
import {
  countBy,
  filterItems,
  NO_FILTER,
  platformGroup,
  readShelfPref,
  searchItems,
  sortItems,
  STATUS_LABEL,
  STATUS_ORDER,
} from './shelf.js'
import {
  MAX_SHARE,
  filterByTags,
  hasTagFilter,
  noTags,
  tagChipGroups,
} from './tags.js'
import { parseShelfParams, writeShelfParams } from './shelfUrl.js'
import { useSnapshotThenLive } from './useSnapshotThenLive.js'

const copy = spine.shelf
const NO_ITEMS = []
const NO_GAME_FILTER = { ...NO_FILTER, ...noTags('game') }
// More play styles than a row holds: the commonest show, the rest open.
const TAG_LIMITS = { play_style: 8 }

/**
 * The games shelf's data and pipeline, shared by every view of it: the
 * snapshot-then-live read, the games, their catalogue numbers, the search,
 * filter and sort state, the filter chips and the visible list.
 *
 * Call it before any early return: it computes everything unconditionally,
 * and with no items yet everything is empty.
 *
 * The state lives in the URL too (`lib/shelfUrl.js`): read on mount, written
 * back with replace so it adds no history, so a link or a switch to the other
 * view of the shelf keeps the filters, sort, shuffle seed and search. A new
 * `?q=` while mounted (the site search's no-match link) replaces the query.
 *
 * @returns {object} `itemsRead`, `statsRead`, `stats`, `failed`, `liveItems`,
 *   `retry`; `items` (all games) and `numbers` (id to catalogue number, over
 *   all games); `query`/`setQuery`, `filters`/`setFilters`, `sort`/`setSort`,
 *   `seed`/`setSeed`, `dim`/`setDim` (Dim finished),
 *   `game`/`setGame` (the picked game's slug) and `at`/`setAt` (the 3D zoom
 *   target); `groups` and `toggles` (filter chips); `visible`,
 *   `ordered` (all games in the current sort order and seed, ignoring the
 *   query and filters), `filtered`, `pagingKey`; `reset()` (filters and query to defaults).
 */
export function useGamesShelf() {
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
  const [searchParams, setSearchParams] = useSearchParams()
  // Read once: the URL seeds the state, and the effect below writes it back.
  const [fromUrl] = useState(() => parseShelfParams(searchParams))
  const [filters, setFilters] = useState(() => ({
    ...NO_GAME_FILTER,
    ...fromUrl.filters,
  }))
  // A new q in the URL that is not the query already (the site search's
  // no-match link, also from the page itself, where it stays mounted)
  // replaces the query.
  const urlQuery = searchParams.get('q')
  const [query, setQuery] = useState(() => fromUrl.query ?? '')
  const [seenUrlQuery, setSeenUrlQuery] = useState(urlQuery)
  if (urlQuery !== seenUrlQuery) {
    setSeenUrlQuery(urlQuery)
    if (urlQuery !== null && urlQuery !== query) setQuery(urlQuery)
  }
  const [sort, setSort] = useState(fromUrl.sort)
  const [seed, setSeed] = useState(() => fromUrl.seed ?? Date.now())
  const [dim, setDim] = useState(
    () => fromUrl.dim ?? readShelfPref('shelf.public.dim', false),
  )

  // The picked game's slug and the 3D zoom target: set by the 3D page,
  // carried by the cards.
  const [game, setGame] = useState(fromUrl.game)
  const [at, setAt] = useState(fromUrl.at)

  useEffect(() => {
    const next = writeShelfParams(searchParams, {
      query,
      filters,
      sort,
      seed,
      dim,
      game,
      at,
    })
    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, { replace: true })
    }
    // Only the state triggers a write; the URL is read as it stands then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, filters, sort, seed, dim, game, at])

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
  // Every game in the current order, no search or filter: the 3D shelf lays
  // out all of them and dims the ones `visible` leaves out.
  const ordered = sortItems(items, sort.value, sort.direction, seed)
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

  function reset() {
    setFilters(NO_GAME_FILTER)
    setQuery('')
  }

  return {
    itemsRead,
    statsRead,
    stats,
    failed,
    liveItems,
    retry,
    items,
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
    game,
    setGame,
    at,
    setAt,
    groups,
    toggles,
    visible,
    ordered,
    filtered,
    pagingKey,
    reset,
  }
}
