import { watched } from '../content/watched.js'
import { filmsLabel } from '../lib/watchedDiary.js'
import { cx } from '../lib/cx.js'
import { DIARY, DIARY_ROW } from './detailClasses.js'
import Rating from './Rating.jsx'
import {
  DIARY_COLUMN,
  HEAD_COUNT,
  WATCHED_LAYOUT,
  MONTH_HEAD,
  WATCHED_RAIL,
  RAIL_COUNT,
  RAIL_HEAD,
  RAIL_MONTHS,
  RAIL_MONTH_LINK,
  RAIL_YEAR_LINK,
  RAIL_YEARS,
  ROW_PHONE,
  TITLE,
  TITLE_YEAR,
  YEAR_HEAD,
} from './watchedClasses.js'

/** A count that reads "3, 3 films" to a screen reader without the repeat. */
function Count({ n }) {
  return (
    <span className={RAIL_COUNT}>
      <span aria-hidden="true">{n}</span>
      <span className="sr-only">, {filmsLabel(n)}</span>
    </span>
  )
}

/**
 * The Watched diary: a "Jump to" index of years and months with counts, then
 * the rows by year and month. The index comes first in the DOM so it is read
 * before the list; the grid sets it beside the list on a wide screen. Rows
 * are not links (there is no film page). A row carries only the day, the
 * title with its release year, and the rating.
 *
 * @param {object} props
 * @param {import('../lib/watchedDiary.js').DiaryYear[]} props.years
 */
export default function WatchedDiary({ years }) {
  return (
    <div className={WATCHED_LAYOUT}>
      <nav className={WATCHED_RAIL} aria-labelledby="watched-jump">
        <h2 id="watched-jump" className={RAIL_HEAD}>
          {watched.jump}
        </h2>
        <ol className={RAIL_YEARS}>
          {years.map((year) => (
            <li key={year.id}>
              <a className={RAIL_YEAR_LINK} href={`#${year.id}`}>
                {year.year}
                <Count n={year.count} />
              </a>
              <ol className={RAIL_MONTHS}>
                {year.months.map((month) => (
                  <li key={month.id}>
                    <a className={RAIL_MONTH_LINK} href={`#${month.id}`}>
                      {month.name}
                      <Count n={month.count} />
                    </a>
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ol>
      </nav>
      <div className={DIARY_COLUMN}>
        {years.map((year) => (
          <section key={year.id} aria-labelledby={year.id}>
            <h2 id={year.id} tabIndex={-1} className={YEAR_HEAD}>
              {year.year}
              <span className={HEAD_COUNT}>{filmsLabel(year.count)}</span>
            </h2>
            {year.months.map((month) => (
              <section key={month.id} aria-labelledby={month.id}>
                <h3 id={month.id} tabIndex={-1} className={MONTH_HEAD}>
                  <span>
                    {month.name}
                    <span className="sr-only"> {month.year}</span>
                  </span>
                  <span className={HEAD_COUNT}>{filmsLabel(month.count)}</span>
                </h3>
                <ul className={DIARY}>
                  {month.rows.map((row) => (
                    <li key={row.key} className={cx(DIARY_ROW, ROW_PHONE)}>
                      <time dateTime={row.date}>
                        {row.day}
                        <span className="sr-only"> {row.dayMonth}</span>
                      </time>
                      <span className={TITLE}>
                        {row.title}
                        {row.releaseYear && (
                          <span className={TITLE_YEAR}>{row.releaseYear}</span>
                        )}
                      </span>
                      <Rating rating={row.rating} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </section>
        ))}
      </div>
    </div>
  )
}
