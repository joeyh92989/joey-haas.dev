import { Link, useLocation, useNavigate } from 'react-router'
import { spine } from '../content/spine.js'
import { cn } from '../lib/utils.js'
import { PRESSED_FILL } from './shelf-classes.js'
import { Button } from './ui/button.jsx'
import { CHIP_TAP } from './chipClasses.js'
import { carriedSearch, viewLinkClick } from '../lib/viewSwitch.js'

const copy = spine.shelf

/**
 * Cards and Spines: the public lists' two layouts, as a pair of pressed
 * buttons in a labelled group. Holds no state; the page keeps the choice in
 * the URL (`?view=spines`).
 *
 * @param {object} props
 * @param {'cards'|'spines'} props.layout - The current layout.
 * @param {(next: 'cards'|'spines') => void} props.onChange
 * @param {string} [props.carry] - The query to carry (`?...`), from the shelf
 *   hook's state; the current location's when left out.
 * @param {boolean} [props.threeD] - Add a third chip, a link to the 3D shelf
 *   (another page, so a link and not a pressed button). Only the games shelf
 *   passes it.
 */
export default function LayoutToggle({
  layout,
  onChange,
  threeD = false,
  carry,
}) {
  // The whole query crosses to the 3D shelf: filters, sort, seed, search.
  const { search } = useLocation()
  const navigate = useNavigate()
  const to = `/shelf/3d${carriedSearch(carry ?? search)}`
  return (
    <div
      className="chip-row"
      role="group"
      aria-label={copy.layout}
      data-view-group
    >
      {['cards', 'spines'].map((value) => (
        <Button
          key={value}
          variant="chip"
          size="chip"
          className={cn('chip', CHIP_TAP, PRESSED_FILL)}
          aria-pressed={layout === value}
          data-view={value}
          onClick={() => onChange(value)}
        >
          {copy.layouts[value]}
        </Button>
      ))}
      {threeD && (
        <Button
          render={<Link to={to} />}
          nativeButton={false}
          variant="chip"
          size="chip"
          className={cn('chip', CHIP_TAP)}
          data-view="3d"
          onClick={viewLinkClick(navigate, to, {
            load: () => import('../pages/Shelf3D.jsx'),
            view: '3d',
          })}
        >
          {copy.layouts.threeD}
        </Button>
      )}
    </div>
  )
}
