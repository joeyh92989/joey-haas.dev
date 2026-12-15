// @ts-check
/**
 * The Watched diary's grouping: entries from /api/public/watched into years,
 * months and rows. Pure, so the page stays markup. Only the shown fields
 * (title, release year, date, rating) are carried into a row.
 */

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * @typedef {{key: string, title: string, releaseYear: number|null,
 *   rating: number|null, date: string, day: string, dayMonth: string}} DiaryRow
 * @typedef {{id: string, month: number, name: string, year: number,
 *   count: number, rows: DiaryRow[]}} DiaryMonth
 * @typedef {{id: string, year: number, count: number,
 *   months: DiaryMonth[]}} DiaryYear
 */

/**
 * "1 film" or "3 films".
 *
 * @param {number} n
 */
export function filmsLabel(n) {
  return `${n} ${n === 1 ? 'film' : 'films'}`
}

/**
 * Splits 'YYYY-MM-DD' without a Date's time zone: the string is the day.
 *
 * @param {unknown} iso
 * @returns {{year: number, month: number, day: number, weekday: string}|null}
 */
function parts(iso) {
  const m = typeof iso === 'string' ? ISO.exec(iso) : null
  if (!m) return null
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (month < 1 || month > 12) return null
  const weekday = DAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]
  return { year, month, day, weekday }
}

/**
 * Entries newest first, grouped by year and month. A row without a title or a
 * readable date is left out; a rewatch is its own row.
 *
 * @param {any} entries The API's `entries` array.
 * @returns {DiaryYear[]}
 */
export function groupWatched(entries) {
  if (!Array.isArray(entries)) return []
  const rows = entries
    .map((entry, index) => ({ entry, index, when: parts(entry?.watched_on) }))
    .filter(
      ({ entry, when }) =>
        when && typeof entry.title === 'string' && entry.title,
    )
    .sort((a, b) =>
      a.entry.watched_on === b.entry.watched_on
        ? a.index - b.index
        : a.entry.watched_on < b.entry.watched_on
          ? 1
          : -1,
    )
  /** @type {DiaryYear[]} */
  const years = []
  for (const { entry, index, when } of rows) {
    if (!when) continue
    let year = years.find((y) => y.year === when.year)
    if (!year) {
      year = {
        id: `watched-${when.year}`,
        year: when.year,
        count: 0,
        months: [],
      }
      years.push(year)
    }
    let month = year.months.find((m) => m.month === when.month)
    if (!month) {
      const mm = String(when.month).padStart(2, '0')
      month = {
        id: `watched-${when.year}-${mm}`,
        month: when.month,
        name: MONTHS[when.month - 1],
        year: when.year,
        count: 0,
        rows: [],
      }
      year.months.push(month)
    }
    month.rows.push({
      key: `${entry.watched_on}-${index}`,
      title: entry.title,
      releaseYear: Number.isInteger(entry.year) ? entry.year : null,
      rating: typeof entry.rating === 'number' ? entry.rating : null,
      date: entry.watched_on,
      day: `${when.weekday} ${when.day}`,
      dayMonth: month.name,
    })
    month.count += 1
    year.count += 1
  }
  return years
}

/**
 * "12 films since March 2024", from the oldest entry's month.
 *
 * @param {any} entries
 * @returns {string} Empty when no entry can be placed.
 */
export function sinceLabel(entries) {
  const years = groupWatched(entries)
  if (years.length === 0) return ''
  const total = years.reduce((sum, y) => sum + y.count, 0)
  const first = years[years.length - 1]
  const month = first.months[first.months.length - 1]
  return `${filmsLabel(total)} since ${month.name} ${first.year}`
}
