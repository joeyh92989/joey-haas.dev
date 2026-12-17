import { Link } from 'react-router'
import CappedList from '../../components/CappedList.jsx'
import CoverImage from '../../components/CoverImage.jsx'
import NextRow from '../../components/NextRow.jsx'
import { shortDate } from '../../lib/comics.js'
import { weekdayWords } from '../../lib/next.js'
import { itemRowPath } from '../../lib/spinePaths.js'
import {
  NEXT_FRESH,
  NEXT_H2,
  NEXT_ROW,
  NEXT_ROW_COVER,
  NEXT_ROW_LINK,
  NEXT_ROW_TEXT,
  NEXT_ROW_TITLE,
  NEXT_ROWS,
  NEXT_ROWS_COLS,
  NEXT_SECTION,
  NEXT_SECTION_HEAD,
} from '../../components/tonightClasses.js'
import { copy, rowKey } from './nextLib.js'

export function Freshness({ generated }) {
  // The picks are live (recommendation engine spec), so they carry a word
  // rather than a date; the nightly jobs keep theirs.
  const dated = [
    [copy.fresh.catalogue, generated?.catalogue],
    [copy.fresh.discover, generated?.discover],
  ]
    .map(([label, value]) => [label, value && weekdayWords(value)])
    .filter(([, words]) => words)
    .map(([label, words]) => `${label} ${words}`)
  const parts = [copy.fresh.picksLive, ...dated]
  return <p className={`muted next-fresh ${NEXT_FRESH}`}>{parts.join(' · ')}</p>
}

/** A section with something in it; one with nothing is left out whole. */
export function Section({ id, children, count, head }) {
  if (count === 0) return null
  return (
    <section
      className={`next-section ${NEXT_SECTION}`}
      aria-labelledby={`next-${id}`}
    >
      <div className={`next-section-head ${NEXT_SECTION_HEAD}`}>
        <h2 id={`next-${id}`} className={NEXT_H2}>
          {copy.sections[id]}
        </h2>
        {head}
      </div>
      {children}
    </section>
  )
}

/**
 * One list of rows, cut short with "Show all N". `topPicks` lets the
 * section draw "Top pick" on its first few rows that carry it; the badge
 * means little on every row, and the data is untouched (the Tour reads
 * `top_pick`).
 */
export function Rows({ rows, section, topPicks = 0, label }) {
  const badged = new Set()
  rows.forEach((row, index) => {
    if (row.top_pick && badged.size < topPicks) badged.add(index)
  })
  return (
    <CappedList
      items={rows}
      className={`next-rows next-rows-cols ${NEXT_ROWS} ${NEXT_ROWS_COLS}`}
      label={label}
      resetKey={rows.map(rowKey).join('|')}
    >
      {(row, index) => (
        <NextRow
          key={rowKey(row, index)}
          row={row}
          section={section}
          showTopPick={badged.has(index)}
        />
      )}
    </CappedList>
  )
}

/**
 * Comics this week (comics spec, AC6): issues of followed public series out
 * this week, read-only, never with a price or a store. Shown only when
 * there is one, since a quiet week is most weeks.
 */
export function ComicsThisWeek({ rows }) {
  if (!rows.length) return null
  return (
    <section
      className={`next-section ${NEXT_SECTION}`}
      aria-labelledby="next-comics"
    >
      <h2 id="next-comics" className={NEXT_H2}>
        {copy.sections.comics}
      </h2>
      <ul className={`next-rows ${NEXT_ROWS}`}>
        {rows.map((row) => (
          <li
            key={`${row.item_id}-${row.number}`}
            className={`next-row ${NEXT_ROW}`}
          >
            <Link
              to={itemRowPath(row)}
              className={`next-row-link ${NEXT_ROW_LINK}`}
            >
              <span className={`next-row-cover ${NEXT_ROW_COVER}`}>
                <CoverImage src={row.cover_url} type="comic" alt="" />
              </span>
              <span className={`next-row-title ${NEXT_ROW_TITLE}`}>
                {`${row.title} #${row.number}`}
              </span>
            </Link>
            <div className={`next-row-text ${NEXT_ROW_TEXT}`}>
              <span className="muted">
                {[row.publisher, shortDate(row.store_date)]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              {row.owned_text && (
                <span className="muted">
                  {copy.comics.owned(row.owned_text, row.released)}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
