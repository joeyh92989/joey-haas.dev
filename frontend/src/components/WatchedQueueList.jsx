import {
  WEEK_KIND,
  WEEK_LIST,
  WEEK_PILL,
  WEEK_POSTER,
  WEEK_ROW,
  WEEK_TITLE,
  WEEK_YEAR,
} from './watchedQueueClasses.js'

/**
 * This week's queue: one row per entry, in the order the API sends. A row
 * carries a poster (or the title's first letter), the title with its year,
 * Film or Show, and the state in words. Rows are not links and not headings.
 *
 * @param {object} props
 * @param {import('../lib/watchedQueue.js').QueueRow[]} props.rows
 */
export default function WatchedQueueList({ rows }) {
  return (
    <ul className={WEEK_LIST} role="list">
      {rows.map((row) => (
        <li key={row.key} className={WEEK_ROW}>
          <span className={WEEK_POSTER} aria-hidden="true">
            {row.poster ? (
              <img src={row.poster} alt="" loading="lazy" />
            ) : (
              row.title.replace(/^The /, '').charAt(0)
            )}
          </span>
          <p className={WEEK_TITLE}>
            {row.title}
            {row.year && <span className={WEEK_YEAR}>{row.year}</span>}
          </p>
          {row.kind && <p className={WEEK_KIND}>{row.kind}</p>}
          {row.state && (
            <span className={WEEK_PILL[row.state]} data-state={row.state}>
              {row.stateLabel}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}
