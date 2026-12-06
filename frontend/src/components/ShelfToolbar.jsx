import { useMediaQuery } from '../lib/useMediaQuery.js'
import { cn } from '../lib/utils.js'
import { Button } from './ui/button.jsx'
import FilterChips from './FilterChips.jsx'
import LayoutToggle from './LayoutToggle.jsx'
import {
  PRESSED_FILL,
  SHELF_TOOLBAR,
  SHELF_TOOLBAR_ROW,
  SHELF_VIEW_CONTROLS,
} from './shelf-classes.js'
import ShelfControls from './ShelfControls.jsx'
import SortControl from './SortControl.jsx'
import { activeFilterCount } from '../lib/shelf.js'
import { CHIP_TAP } from './chipClasses.js'

const NARROW = '(max-width: 34rem)'

/**
 * The shelf's controls in one block: filter chips, the sort, the poster-size
 * toggle, and Dim finished.
 *
 * Holds no state. The page owns the selection and decides what is persisted,
 * because the public and admin shelves persist under different keys and with
 * different defaults.
 *
 * @param {object} props
 * @param {object[]} props.groups - Chip groups, as FilterChips takes them.
 * @param {object[]} [props.toggles] - Chip toggles, as FilterChips takes them.
 * @param {object} props.filters - The chip selection.
 * @param {(next: object) => void} props.onFiltersChange
 * @param {{value: string, direction: 'asc'|'desc'}} props.sort
 * @param {(next: {value: string, direction: 'asc'|'desc'}) => void} props.onSortChange
 * @param {Array<{value: string, label: string, direction: string}>} [props.sorts]
 *   The sorts on offer; SortControl's six by default.
 * @param {number} props.seed - The shuffle seed.
 * @param {() => void} props.onShuffle
 * @param {'comfortable'|'compact'} props.size
 * @param {(next: 'comfortable'|'compact') => void} props.onSizeChange
 * @param {boolean} props.dim - Whether finished and abandoned are dimmed.
 * @param {(next: boolean) => void} props.onDimChange
 * @param {'cards'|'spines'} [props.layout] - The public lists' layout. With
 *   `onLayoutChange` the toolbar offers Cards and Spines; the spine layout
 *   has no poster size or dimming, so those controls are left out of it.
 * @param {(next: 'cards'|'spines') => void} [props.onLayoutChange]
 * @param {boolean} [props.showDim] - Keep Dim finished in the spines layout:
 *   the 3D shelf's cover wall dims finished covers (#758).
 * @param {boolean} [props.threeD] - Also offer the link to the 3D shelf.
 * @param {string} [props.carry] - The query the 3D link carries (`?...`), as
 *   the shelf hook built it; the current location's when left out.
 * @param {import('react').ReactNode} [props.search] - Labelled layout only:
 *   the search field, drawn in the controls bar.
 * @param {boolean} [props.labelled] - The public shelf's layout: a visible
 *   label per row (the groups' own labels, Sort), and View on the Sort row,
 *   without Comfortable and Compact on a phone where both are 6rem. Off for
 *   the admin shelf, which keeps its unlabelled rows.
 */
export default function ShelfToolbar({
  groups,
  toggles,
  filters,
  onFiltersChange,
  sort,
  onSortChange,
  sorts,
  seed,
  onShuffle,
  size,
  onSizeChange,
  dim,
  onDimChange,
  labelled = false,
  search,
  layout = 'cards',
  onLayoutChange,
  threeD = false,
  carry,
  showDim = false,
}) {
  const narrow = useMediaQuery(NARROW)

  const sizes = (
    <div className="chip-row" role="group" aria-label="Poster size">
      {[
        ['comfortable', 'Comfortable'],
        ['compact', 'Compact'],
      ].map(([value, label]) => (
        <Button
          key={value}
          variant="chip"
          size="chip"
          className={cn('chip', CHIP_TAP, labelled && PRESSED_FILL)}
          aria-pressed={size === value}
          onClick={() => onSizeChange(value)}
          data-size={value}
        >
          {label}
        </Button>
      ))}
    </div>
  )
  const dimmer = (
    <Button
      variant="chip"
      size="chip"
      className={cn('chip', CHIP_TAP, labelled && PRESSED_FILL)}
      aria-pressed={dim}
      onClick={() => onDimChange(!dim)}
    >
      Dim finished
    </Button>
  )

  const spines = layout === 'spines'
  const layouts = onLayoutChange && (
    <LayoutToggle
      layout={layout}
      onChange={onLayoutChange}
      threeD={threeD}
      carry={carry}
    />
  )

  if (labelled) {
    return (
      <ShelfControls
        activeCount={activeFilterCount(filters)}
        filters={
          <FilterChips
            groups={groups}
            toggles={toggles}
            value={filters}
            onChange={onFiltersChange}
            labelled
          />
        }
        sort={
          <SortControl
            value={sort.value}
            direction={sort.direction}
            seed={seed}
            onChange={onSortChange}
            onShuffle={onShuffle}
            sorts={sorts}
            select
            hideLabel
          />
        }
        search={search}
        display={
          // Nothing to show in the spines layout without a layout toggle: no
          // empty "Display" label (the 3D shelf's toolbar, #718).
          layouts || !spines || showDim ? (
            <>
              {layouts}
              {!spines && !narrow && sizes}
              {(!spines || showDim) && dimmer}
            </>
          ) : null
        }
      />
    )
  }

  return (
    <div className={`shelf-toolbar ${SHELF_TOOLBAR}`}>
      <FilterChips
        groups={groups}
        toggles={toggles}
        value={filters}
        onChange={onFiltersChange}
      />
      <div className={`shelf-toolbar-row ${SHELF_TOOLBAR_ROW}`}>
        <SortControl
          value={sort.value}
          direction={sort.direction}
          seed={seed}
          onChange={onSortChange}
          onShuffle={onShuffle}
          sorts={sorts}
        />
        <div className={`shelf-view-controls ${SHELF_VIEW_CONTROLS}`}>
          {sizes}
          {dimmer}
        </div>
      </div>
    </div>
  )
}
