import { DAY_YEAR as DAY, MONTH_YEAR_LONG as MONTH } from './formatDate.js'

/** "October 2026": a month as the shelf and Radar group by it. */
export { MONTH }

/** A date-only ISO string as a UTC Date, so formatting never shifts a day. */
export function utc(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day))
}

/** How a date-only ISO string reads on a card: "Nov 8, 2026". */
export function dayWords(isoDate) {
  return DAY.format(utc(isoDate))
}

/**
 * A release date as precisely as it is known: "Dec 4, 2026", "October 2026",
 * "Q4 2026", "2026", or "Date not announced" when there is none.
 *
 * @param {{release_date?: string|null, release_precision?: string|null}} row
 * @returns {string}
 */
export function releaseWords(row) {
  if (!row.release_date) return 'Date not announced'
  const date = utc(row.release_date)
  if (row.release_precision === 'year') return String(date.getUTCFullYear())
  if (row.release_precision === 'quarter')
    return `Q${Math.floor(date.getUTCMonth() / 3) + 1} ${date.getUTCFullYear()}`
  if (row.release_precision === 'month') return MONTH.format(date)
  return dayWords(row.release_date)
}

/**
 * The last day of a release's period as `YYYY-MM-DD`: a year ends Dec 31, a
 * quarter on its last month's end, a month on its last day, a day is itself.
 * The `release_date` of a coarse release is the START of its period, so
 * comparing it with today calls a Q4 release "out" on Oct 1. Mirrors the
 * backend's `physical_sources/release_rules.period_end`.
 *
 * @param {{release_date: string, release_precision?: string|null}} row
 * @returns {string}
 */
export function releaseEnd(row) {
  const [year, month] = row.release_date.split('-').map(Number)
  const pad = (n) => String(n).padStart(2, '0')
  const lastOf = (m) => new Date(Date.UTC(year, m, 0)).getUTCDate()
  if (row.release_precision === 'year') return `${year}-12-31`
  if (row.release_precision === 'quarter') {
    const last = Math.ceil(month / 3) * 3
    return `${year}-${pad(last)}-${lastOf(last)}`
  }
  if (row.release_precision === 'month')
    return `${year}-${pad(month)}-${lastOf(month)}`
  return row.release_date
}

/**
 * Dated, and its period has not ended by `today` (`YYYY-MM-DD`): the backend's
 * `is_upcoming`. An undated row is not upcoming.
 *
 * @param {{release_date?: string|null, release_precision?: string|null}} row
 * @param {string} today
 * @returns {boolean}
 */
export function isUpcoming(row, today) {
  return Boolean(row.release_date) && releaseEnd(row) > today
}
