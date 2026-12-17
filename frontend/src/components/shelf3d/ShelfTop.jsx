import { Link } from 'react-router'
import ResultBar from '../ResultBar.jsx'
import ShelfToolbar from '../ShelfToolbar.jsx'
import { Input } from '../ui/input.jsx'
import { LIST_ID } from './useShelfBody.js'
import { shelf3dCopy } from '../../content/shelf3d.js'
import { SHELF_LINKS, SHELF_SEARCH, SHELF_TOP } from '../shelfClasses.js'
import { SHELF_SORTS, writeShelfPref } from '../../lib/shelf.js'
import { viewLinkClick } from '../../lib/viewSwitch.js'

/** The 3D shelf page's top: skip link, view links, search, result bar and toolbar. */
export default function ShelfTop({ body }) {
  const {
    shelf,
    visible,
    navigate,
    cardsTo,
    spinesTo,
    toGames,
    searchField,
    games,
    clearAll,
    focusList,
  } = body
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
            className="tap-phone"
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
        showDim
        dim={shelf.dim}
        onDimChange={(next) => {
          shelf.setDim(next)
          writeShelfPref('shelf.public.dim', next)
        }}
      />
    </>
  )
}
