import { useState } from 'react'
import { Link } from 'react-router'
import { daily } from '../../content/daily.js'
import { shelf3dRail } from '../../content/shelf3d.js'
import { spine } from '../../content/spine.js'
import { dailyPool } from '../../lib/daily.js'
import { formatDate } from '../../lib/formatDate.js'
import { bandCounts } from '../../lib/next.js'
import { isStale } from '../../lib/shelfFigures.js'
import { useSnapshotThenLive } from '../../lib/useSnapshotThenLive.js'
import { cn } from '../../lib/utils.js'
import { SHELF_BEHIND, SHELF_LINKS } from '../shelf-classes.js'

const COUNT = new Intl.NumberFormat('en')
const copy = spine.shelf

/**
 * The strip under the room's stage (#759): the cards page's links line
 * (Tonight, Daily, Overview) and its catalogue freshness line, with the same
 * words, classes and rules (`Games.jsx`), so the two pages match. There is no
 * object in the room that says "tonight" or "daily" clearly enough to hide a
 * link in, and the catalogue's age belongs to the whole shelf.
 *
 * Both lines read the same snapshot-then-live data as the cards page (`next`
 * and `status`) and sit under the stage, so what they add never moves the
 * canvas. The Overview link goes to the cards page's Overview (`#overview`),
 * since the charts are not in the room.
 *
 * @param {object} props
 * @param {Array<object>} props.items Every game (the Daily link shows when the pool is not empty).
 */
export default function RoomStrip({ items }) {
  // Its own `next` and `status` reads (as the cards page makes), so the strip
  // needs nothing from the shelf hook.
  const next = useSnapshotThenLive('next').data
  const status = useSnapshotThenLive('status').data
  // Read once, so a re-render never flips the catalog line's warning.
  const [mountedAt] = useState(() => Date.now())
  const tonightTitle = next ? bandCounts(next).tonight : null
  return (
    <div data-room-strip className="mt-3 flex flex-col gap-2">
      <p className={`shelf-links ${SHELF_LINKS}`}>
        <Link to={spine.next.path}>
          {tonightTitle
            ? `${spine.next.band.tonight} ${tonightTitle}`
            : spine.next.band.lead}
        </Link>
        {dailyPool(items).length > 0 && (
          <Link to={daily.path}>{daily.entry}</Link>
        )}
        <Link to={shelf3dRail.overviewTo}>{copy.overview}</Link>
      </p>
      <p className={cn(`shelf-behind ${SHELF_BEHIND}`, 'mt-0')}>
        <span>{copy.behind}</span>{' '}
        {status && (
          <>
            {copy.behindLine(
              COUNT.format(status.titles),
              status.stores_watched,
              status.refreshed_at ? formatDate(status.refreshed_at) : null,
              isStale(status.refreshed_at, mountedAt),
            )}{' '}
          </>
        )}
        <Link
          to={spine.links.post.to}
          className="max-[700px]:min-w-11 max-[700px]:justify-center"
        >
          {spine.links.post.label}
        </Link>
      </p>
    </div>
  )
}
