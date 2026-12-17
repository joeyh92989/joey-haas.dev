import { LOAD_STATE } from '../../components/sharedClasses.js'
import {
  DETAIL_COVER,
  DETAIL_HEAD,
  DETAIL_HEADING,
} from '../../components/detailClasses.js'
import {
  SKELETON_BLOCK,
  SKELETON_COVER,
} from '../../components/shelfClasses.js'
import { cx } from '../../lib/cx.js'
import { WAKING } from '../../content/status.js'
import { useElapsed } from '../../lib/useElapsed.js'
import { SLOW_LOAD_AFTER_S } from '../../lib/waits.js'

/**
 * The snapshot preview's quiet wait for the rest of the item. A warm API
 * answers in a fraction of a second, so this says nothing until the wait is
 * long enough to be a sleeping server, then says so.
 */
export function DetailWait() {
  const seconds = useElapsed(true)
  if (seconds < SLOW_LOAD_AFTER_S) return null
  return (
    <p className={`load-state ${LOAD_STATE} muted`} role="status">
      {WAKING}
    </p>
  )
}

/**
 * The item page's shape in `--skeleton`, for an item the snapshot does not
 * have yet (added since the last nightly build) while the API wakes.
 */
export function ItemSkeleton() {
  return (
    <div
      className={cx('item-head item-skeleton', DETAIL_HEAD)}
      aria-hidden="true"
    >
      <div className={cx('item-cover', DETAIL_COVER)}>
        <span className={cx('skeleton-cover', SKELETON_COVER)} />
      </div>
      <div className={cx('item-heading', DETAIL_HEADING)}>
        <span
          className={cx(
            'skeleton-line item-skeleton-title',
            SKELETON_BLOCK,
            'mt-3 h-[1.6rem] w-[70%]',
          )}
        />
        <span
          className={cx(
            'skeleton-line skeleton-line-short',
            SKELETON_BLOCK,
            'mt-3 h-[0.9rem] w-[60%]',
          )}
        />
      </div>
    </div>
  )
}
