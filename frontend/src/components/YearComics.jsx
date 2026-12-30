import { Link } from 'react-router'
import CoverImage from './CoverImage.jsx'
import StatTile, { StatTiles } from './StatTile.jsx'
import { DIARY, DIARY_ROW, SECTION_H2 } from './detailClasses.js'
import {
  BAR,
  BARS,
  BARS_BASELINE,
  BAR_AXIS,
  BAR_AXIS_CAPPED,
  BAR_AXIS_MONTHS,
  BAR_COLUMN,
  BAR_COUNT_FIGURE,
} from './overviewClasses.js'
import { readKey, readLabel, readPath, undatedNote } from '../lib/comicReads.js'
import { cx } from '../lib/cx.js'
import { cn } from '../lib/utils.js'

// Comics are hatched, so their bars never rely on colour to differ from games'.
const HATCH =
  'border border-(--chart) bg-transparent bg-[repeating-linear-gradient(135deg,var(--chart)_0_2px,transparent_2px_5px)]'
const COUNT_SHOWN = BAR_COUNT_FIGURE.replace('opacity-0', 'opacity-100')
const UNITS = { issues: 'Issues read', books: 'Books read' }

/**
 * One year of comic reads: the numbers, the months and every read.
 *
 * @param {object} props
 * @param {number} props.year
 * @param {ReturnType<typeof import('../lib/comicReads.js').yearReads>} props.comics
 *   The year's reads and counts; it has at least one row.
 * @param {number} props.undated Issues read with no saved date.
 * @param {string[]} props.months Short month names, January first.
 * @param {(isoDate: string) => string} props.formatDay A row's date.
 */
export default function YearComics({
  year,
  comics,
  undated,
  months,
  formatDay,
}) {
  const { rows, issues, books, series, byMonth, monthUnit } = comics
  const most = Math.max(...byMonth, 1)

  return (
    <>
      <div className="year-comic-numbers mt-5">
        <StatTiles margin="mb-0">
          {issues > 0 && <StatTile label={UNITS.issues} value={issues} />}
          {books > 0 && <StatTile label={UNITS.books} value={books} />}
          <StatTile label="Series" value={series} />
        </StatTiles>
      </div>
      {undated > 0 && (
        <p className="mt-3 mb-0 max-w-[45rem] text-sm text-(color:--text-3)">
          {undatedNote(undated, 'counted')}
        </p>
      )}

      <section aria-labelledby="year-comic-months">
        <h2 id="year-comic-months" className={SECTION_H2}>
          By month
        </h2>
        <div className={cx('bar-column year-comic-bars', BAR_COLUMN)}>
          <div className={cx('month-bars mt-5', BARS, BARS_BASELINE)}>
            {byMonth.map((count, index) => {
              const unit = count === 1 ? monthUnit.slice(0, -1) : monthUnit
              const label = `${months[index]} ${year}: ${count} ${unit} read`
              return (
                <span
                  key={months[index]}
                  role="img"
                  // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- focusable so a keyboard user reaches the value, as the games bars are; its aria-label carries it
                  tabIndex={0}
                  className={cn('month-bar', BAR, HATCH)}
                  aria-label={label}
                  title={label}
                  style={{ '--share': count / most }}
                >
                  <span
                    className={cx(
                      'rating-bar-count',
                      count > 0 ? COUNT_SHOWN : BAR_COUNT_FIGURE,
                    )}
                  >
                    {count}
                  </span>
                </span>
              )
            })}
          </div>
          <div
            className={cx(
              'bar-axis bar-axis-months',
              BAR_AXIS,
              BAR_AXIS_MONTHS,
              BAR_AXIS_CAPPED,
            )}
            aria-hidden="true"
          >
            {months.map((month, index) => (
              <span
                key={month}
                className={
                  byMonth[index] > 0
                    ? 'font-semibold text-accent-text underline'
                    : undefined
                }
              >
                {month[0]}
              </span>
            ))}
          </div>
        </div>
        <ul
          aria-label="Key"
          className="mt-3 mb-0 flex min-h-6 list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[0.8125rem] text-muted-foreground"
        >
          <li className="inline-flex items-center gap-1.5">
            <i
              aria-hidden="true"
              className={cx('size-3 rounded-[2px]', HATCH)}
            />
            {UNITS[monthUnit]}
          </li>
        </ul>
      </section>

      <section aria-labelledby="year-comic-reads">
        <h2 id="year-comic-reads" className={SECTION_H2}>
          Read
        </h2>
        <ol className={cx('year-comic-diary', DIARY)}>
          {rows.map((row) => (
            <li key={readKey(row)} className={DIARY_ROW}>
              <time dateTime={row.read_on}>{formatDay(row.read_on)}</time>
              <span className="flex items-center gap-3">
                <span className="w-9 flex-none">
                  <CoverImage src={row.cover_url} type="comic" />
                </span>
                <Link to={readPath(row)}>{readLabel(row)}</Link>
              </span>
            </li>
          ))}
        </ol>
      </section>
    </>
  )
}
