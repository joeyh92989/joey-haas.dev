import { Link } from 'react-router'
import { spine } from '../content/spine.js'
import { cn } from '../lib/utils.js'
import { PRESSED_FILL } from './shelf-classes.js'
import { Button } from './ui/button.jsx'
import { CHIP_TAP } from './chipClasses.js'
import { withSearch } from '../lib/searchLink.js'

const copy = spine.shelf

/**
 * Cards and Spines: the public lists' two layouts, as a pair of pressed
 * buttons in a labelled group. Holds no state; the page keeps the choice in
 * the URL (`?view=spines`).
 *
 * @param {object} props
 * @param {'cards'|'spines'} props.layout - The current layout.
 * @param {(next: 'cards'|'spines') => void} props.onChange
 * @param {boolean} [props.threeD] - Add a third chip, a link to the 3D shelf
 *   (another page, so a link and not a pressed button). Only the games shelf
 *   passes it.
 * @param {string} [props.query] - The search to carry to the 3D shelf as `?q=`.
 */
export default function LayoutToggle({
  layout,
  onChange,
  threeD = false,
  query = '',
}) {
  const to = withSearch('/shelf/3d', query)
  return (
    <div className="chip-row" role="group" aria-label={copy.layout}>
      {['cards', 'spines'].map((value) => (
        <Button
          key={value}
          variant="chip"
          size="chip"
          className={cn('chip', CHIP_TAP, PRESSED_FILL)}
          aria-pressed={layout === value}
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
        >
          {copy.layouts.threeD}
        </Button>
      )}
    </div>
  )
}
