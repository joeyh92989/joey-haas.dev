import { cx } from '../lib/cx.js'

/**
 * Statuses that fill the mark, each with its own fill, so Playing, Finished
 * and a live project are three different squares (#653): the highlighter for
 * a live project, the green of the Now playing band for an active item, the
 * ink for a finished one. Every other status is an outlined square.
 */
const FILL = {
  live: 'bg-highlight',
  active: 'bg-(--status-active)',
  finished: 'bg-foreground',
}

/**
 * A small outlined square, filled when the thing is live, active or finished
 * (a fill each, see FILL), and always the word beside it: the fill never
 * carries the meaning alone. The square is decorative; the word is the content.
 *
 * @param {object} props
 * @param {string} [props.status] `live`, `active` or `finished` fills the mark.
 * @param {import('react').ReactNode} [props.children] The word; the status
 *   itself when omitted, so a mark is never drawn bare.
 * @param {string} [props.className]
 */
export default function StatusMark({ status, children, className }) {
  const fill = FILL[status]
  const filled = fill !== undefined
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground',
        className,
      )}
    >
      <span
        aria-hidden="true"
        data-slot="status-mark-square"
        data-filled={filled}
        className={cx(
          'inline-block size-2.5 shrink-0 border-[1.5px] border-foreground',
          fill,
        )}
      />
      <span>{children ?? status}</span>
    </span>
  )
}
