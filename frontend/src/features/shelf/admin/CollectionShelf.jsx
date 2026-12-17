import CoverKey from '../../../components/CoverKey.jsx'
import EmptyState from '../../../components/EmptyState.jsx'
import NowPlaying from '../../../components/NowPlaying.jsx'
import PosterCard from '../../../components/PosterCard.jsx'
import PosterGrid from '../../../components/PosterGrid.jsx'
import ResultBar from '../../../components/ResultBar.jsx'
import ShelfCardActions from '../../../components/ShelfCardActions.jsx'
import { FavoritesRow } from '../../../components/ShelfOverview.jsx'
import ShelfToolbar from '../../../components/ShelfToolbar.jsx'
import StatTile, { StatTiles } from '../../../components/StatTile.jsx'
import { Button } from '../../../components/ui/button.jsx'
import { Input } from '../../../components/ui/input.jsx'
import { PHONE_TARGET } from '../../../components/adminShelfClasses.js'
import { SHELF_BAR_SEARCH } from '../../../components/shelfClasses.js'
import { adminCopy } from '../../../content/adminCopy.js'
import { spine } from '../../../content/spine.js'
import { tagMoreLabels } from '../../../content/tags.js'
import { catalogueNumbers } from '../../../lib/catalogue.js'
import { ownerYear } from '../../../lib/formatDate.js'
import {
  countBy,
  filterItems,
  isDimmable,
  NO_FILTER,
  platformGroup,
  searchItems,
  sortItems,
  STATUS_LABEL,
  STATUS_ORDER,
} from '../../../lib/shelf.js'
import { itemPath } from '../../../lib/spinePaths.js'
import {
  filterByTags,
  hasTagFilter,
  MAX_SHARE,
  tagChipGroups,
} from '../../../lib/tags.js'
import {
  FAVORITES_LIMIT,
  favoritesFullMessage,
  heroFigures,
  NO_GAME_FILTER,
  NUDGE_BELOW,
  nudgeText,
  TAG_LIMITS,
} from './collectionLib.js'

/** The games' three headline figures, as the admin's stat tiles. */
function HeroTiles({ owned, finished, finishedThisYear }) {
  const year = ownerYear()
  const fig = spine.games.figures
  return (
    <StatTiles label="Game totals">
      <StatTile label={fig.owned} value={owned} />
      <StatTile
        label={fig.finished}
        value={finished}
        detail={
          owned > 0
            ? fig.finishedShare(Math.round((finished / owned) * 100))
            : null
        }
      />
      <StatTile label={fig.finishedIn(year)} value={finishedThisYear} />
    </StatTiles>
  )
}

/** The shelf view: the public shelf's components, with admin controls. */
export default function CollectionShelf({
  items,
  allItems,
  query,
  setQuery,
  searchField,
  filters,
  setFilters,
  sort,
  setSort,
  seed,
  setSeed,
  size,
  changeSize,
  dim,
  changeDim,
  nudgeDismissed,
  setNudgeDismissed,
  setError,
  openWrapUp,
  patchItem,
  updateStatus,
  updateVisibility,
  pinItem,
  removeItem,
  redoItem,
}) {
  const rows = items.map((item) => ({
    ...item,
    wanted: item.owned_format === 'none',
  }))
  const statusCounts = countBy(rows, 'status')
  const unrated = rows.filter(
    (item) => item.status === 'finished' && item.rating == null,
  )
  const engaged = rows.filter(
    (item) => item.rating != null || item.favorite,
  ).length
  // The API's cap counts favourites of every type, not just these games.
  const allFavorites = allItems.filter((item) => item.favorite)
  const favoritesFull = allFavorites.length >= FAVORITES_LIMIT
  const favoritesFullText = favoritesFullMessage(
    allFavorites.filter((item) => item.type !== 'game'),
  )
  const showNudge =
    !nudgeDismissed && engaged < NUDGE_BELOW && unrated.length > 0
  const visible = sortItems(
    filterByTags(
      filterItems(searchItems(rows, query), filters),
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
  const privateCount = rows.filter((item) => !item.is_public).length
  // Numbered over every row, private included, so a filter never renumbers.
  // These count titles the public list does not show, so a number here can
  // differ from the same title's number on /shelf/games.
  const numbers = catalogueNumbers(rows)
  function clearAll() {
    setFilters(NO_GAME_FILTER)
    setQuery('')
    // Clear filters unmounts itself; focus would fall to the body.
    searchField.current?.focus()
  }
  const linkFor = (item) =>
    item.is_public ? itemPath(item) : `/admin/collection/${item.id}`

  return (
    <>
      <HeroTiles {...heroFigures(rows)} />

      <NowPlaying
        items={rows}
        linkFor={(item) => `/admin/collection/${item.id}`}
        onWrapUp={openWrapUp}
      />

      <FavoritesRow items={rows} linkFor={linkFor} placeholders />

      {showNudge && (
        <div
          className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-card p-4"
          role="note"
        >
          <p className="m-0 flex-[1_1_16rem]">{nudgeText(unrated)}</p>
          <Button
            variant="outline"
            size="sm"
            className={PHONE_TARGET}
            onClick={() => setFilters({ ...NO_GAME_FILTER, unrated: true })}
          >
            {adminCopy.collection.showThem}
          </Button>
          <Button
            variant="link"
            className={PHONE_TARGET}
            onClick={() => setNudgeDismissed(true)}
          >
            {adminCopy.collection.dismiss}
          </Button>
        </div>
      )}

      <ShelfToolbar
        labelled
        search={
          <label className={SHELF_BAR_SEARCH}>
            <span className="visually-hidden">{spine.games.search}</span>
            <Input
              ref={searchField}
              type="search"
              placeholder={spine.games.search}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        }
        groups={[
          {
            key: 'status',
            label: 'Status',
            options: STATUS_ORDER.map((value) => ({
              value,
              label: STATUS_LABEL[value],
              count: statusCounts[value] ?? 0,
            })),
          },
          // Counted over the rows this page shows, private included.
          ...tagChipGroups('game', rows, {
            maxShare: MAX_SHARE,
            limit: TAG_LIMITS,
            selected: filters,
            moreLabel: tagMoreLabels,
          }),
          ...[platformGroup(rows)].filter(Boolean),
        ]}
        toggles={[
          {
            key: 'wanted',
            label: 'Want',
            count: rows.filter((item) => item.wanted).length,
          },
          {
            key: 'unrated',
            label: 'Finished, unrated',
            count: unrated.length,
          },
          { key: 'private', label: 'Private', count: privateCount },
        ]}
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
      />

      <ResultBar
        shown={visible.length}
        total={rows.length}
        filtered={filtered}
        noun={spine.games.noun}
        onClear={clearAll}
      >
        <CoverKey />
      </ResultBar>

      {visible.length === 0 ? (
        <EmptyState title={spine.games.noMatch} />
      ) : (
        <PosterGrid
          items={visible}
          size={size}
          layout="records"
          renderCard={(item) => (
            <PosterCard
              item={item}
              to={linkFor(item)}
              number={numbers.get(item.id)}
              dimmed={dim && isDimmable(item)}
              actions={(row) => (
                <ShelfCardActions
                  item={row}
                  favoritesFull={favoritesFull}
                  onRate={(target, rating) => patchItem(target.id, { rating })}
                  onFavorite={(target, favorite) => {
                    // Refused here without a round trip; the server
                    // enforces the same rule for every other path.
                    if (favorite && favoritesFull) {
                      setError(favoritesFullText)
                      return
                    }
                    patchItem(target.id, { favorite })
                  }}
                  onStatus={updateStatus}
                  onPublish={(target, isPublic) =>
                    updateVisibility(target.id, isPublic)
                  }
                  onPin={pinItem}
                  onDelete={removeItem}
                  onRedo={redoItem}
                />
              )}
            />
          )}
        />
      )}
    </>
  )
}
