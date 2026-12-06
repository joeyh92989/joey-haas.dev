import { spine } from '../content/spine.js'
import { MONTH_YEAR, DAY_YEAR } from './formatDate.js'
import { utc } from './releaseWords.js'
import { localToday } from './statusMoves.js'

const copy = spine.games.want

/** The What's next sections the Want list shows, in order. */
const NEXT_GROUPS = ['buy_now', 'preorders', 'later', 'not_on_cartridge']

const list = (value) => (Array.isArray(value) ? value : [])

/**
 * "Coming Dec 10, 2026" for a release after today, as precisely as the date is
 * known (`release_precision`: day, month, year; a quarter reads "Q4 2026"),
 * otherwise null. Never claims a day the date does not have.
 *
 * @param {{release_date?: string|null, release_precision?: string|null}} row
 * @returns {string|null}
 */
export function comingWords(row) {
  if (!row.release_date || row.release_date <= localToday()) return null
  const date = utc(row.release_date)
  const precision = row.release_precision
  const when =
    precision === 'year'
      ? String(date.getUTCFullYear())
      : precision === 'quarter'
        ? `Q${Math.floor(date.getUTCMonth() / 3) + 1} ${date.getUTCFullYear()}`
        : precision === 'month'
          ? MONTH_YEAR.format(date)
          : DAY_YEAR.format(date)
  return copy.coming(when)
}

/**
 * The Want list's groups, in order, empty ones left out: What's next's Out
 * now, Preorders, Later and Not on cartridge yet, then the shelf games marked
 * wanted (minus any What's next already lists by `item_id`).
 *
 * @param {object|null} next What's next's body, or null before it has arrived.
 * @param {object[]} wantedItems Shelf rows with `wanted: true`.
 * @returns {{key: string, label: string, rows: object[]}[]}
 */
export function wantGroups(next, wantedItems = []) {
  const groups = NEXT_GROUPS.map((key) => ({
    key,
    label: copy.groups[key],
    rows: list(next?.[key]),
  }))
  const listed = new Set(
    groups.flatMap((group) => group.rows.map((row) => row.item_id)),
  )
  groups.push({
    key: 'marked',
    label: copy.groups.marked,
    rows: wantedItems.filter((item) => !listed.has(item.id)),
  })
  return groups.filter((group) => group.rows.length > 0)
}
