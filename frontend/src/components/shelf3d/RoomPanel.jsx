import { cx } from '../../lib/cx.js'
import RecordCard from '../RecordCard.jsx'

/**
 * Where a panel sits.
 *  - `stage`: over the stage. From lg up a 320 px panel on its right (the
 *    picked case rests in the left two-thirds); below lg a bottom sheet fixed
 *    to the viewport, at most 64% of its height, its body scrolling inside
 *    (the strip stays), with the safe-area inset under the last row. The lg
 *    box is the nearest positioned ancestor, which the page makes the stage
 *    alone, so its max height is the stage's.
 *  - `inline`: an ordinary block in the page's flow (the old two-column page).
 */
const PLACE = {
  stage: cx(
    'fixed inset-x-0 bottom-0 z-40 max-h-[64dvh] rounded-b-none border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_0_var(--border)]',
    'lg:absolute lg:inset-x-auto lg:right-3 lg:top-3 lg:bottom-auto lg:z-10 lg:max-h-[calc(100%-1.5rem)] lg:w-80 lg:rounded-md lg:border-x lg:border-b lg:pb-0 lg:shadow-none',
  ),
  inline: '',
}

/**
 * The frame every panel over the room shares: a record card (a strip across
 * the top, a 3 px accent edge, a flat 1 px outline, tokens only) that is a
 * labelled region, never a dialog, so the scene stays usable and nothing
 * traps focus. The mini record sheet fills it; the want list will too.
 *
 * @param {object} props
 * @param {string} props.labelledBy Id of the element inside that names the region.
 * @param {number} [props.number] The strip's catalogue number, left.
 * @param {import('react').ReactNode} [props.strip] The strip's right side.
 * @param {'stage'|'inline'} [props.placement]
 * @param {string} [props.className]
 * @param {import('react').ReactNode} props.children The body.
 */
export default function RoomPanel({
  labelledBy,
  number,
  strip,
  placement = 'stage',
  className,
  children,
  ...rest
}) {
  return (
    <RecordCard
      number={number}
      label={strip}
      role="region"
      aria-labelledby={labelledBy}
      data-room-panel={placement}
      className={cx('bg-background', PLACE[placement], className)}
      {...rest}
    >
      {/* The body is the scroller: the card's own overflow-hidden clips it. */}
      <div
        data-room-panel-body
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {children}
      </div>
    </RecordCard>
  )
}
