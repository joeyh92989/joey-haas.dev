import { Link } from 'react-router'
import { gameSheet } from '../content/gameSheet.js'
import { cx } from '../lib/cx.js'
import { pathKeepingFrom } from '../lib/gameShelf.js'
import { buttonVariants } from './ui/button-variants.js'

const COPY = gameSheet
const BUTTON = cx(
  buttonVariants({ variant: 'outline', size: 'sm' }),
  'max-[700px]:min-h-11',
)

/** The strip's height, held while the shelf loads so nothing below moves. */
export const NEIGHBOURS_HEIGHT = 'min-h-9 max-[700px]:min-h-11'

/**
 * Previous and next game in the list this one was opened from, with the
 * place in it ("4 of 16"). Both links keep the same `from`, so the walk
 * stays in the list. At either end the missing link is left out.
 *
 * @param {object} props
 * @param {{position: number, total: number, previous: object|null,
 *   next: object|null}} props.neighbours - From `neighboursOf`.
 * @param {string} [props.from] - The list's `from` value, kept on the links.
 */
export default function GameNeighbours({ neighbours, from = '' }) {
  const { position, total, previous, next } = neighbours
  return (
    <nav
      aria-label={COPY.neighboursLabel}
      className={cx(
        'game-neighbours flex items-center justify-between gap-3',
        NEIGHBOURS_HEIGHT,
      )}
    >
      {previous && (
        <Link
          to={pathKeepingFrom(previous, from)}
          rel="prev"
          className={cx('game-previous', BUTTON)}
        >
          <span aria-hidden="true">&lsaquo;</span> {COPY.previous}
          <span className="visually-hidden">{`: ${previous.title}`}</span>
        </Link>
      )}
      <span className="font-mono text-xs text-muted-foreground tabular-nums">
        {position} of {total}
      </span>
      {next && (
        <Link
          to={pathKeepingFrom(next, from)}
          rel="next"
          className={cx('game-next', BUTTON)}
        >
          {COPY.next}
          <span className="visually-hidden">{`: ${next.title}`}</span>{' '}
          <span aria-hidden="true">&rsaquo;</span>
        </Link>
      )}
    </nav>
  )
}
