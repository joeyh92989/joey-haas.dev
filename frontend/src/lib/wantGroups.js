// @ts-check
import { spine } from '../content/spine.js'
import { isUpcoming, releaseWords } from './releaseWords.js'
import { localToday } from './statusMoves.js'

const copy = spine.games.want

/** The What's next sections the Want list shows, in order. */
const NEXT_GROUPS = ['buy_now', 'preorders', 'later', 'not_on_cartridge']

const list = (value) => (Array.isArray(value) ? value : [])

/**
 * "Coming Q4 2026" for a release whose period has not ended by today, worded
 * as What's next words it (`releaseWords`), otherwise null. A year, quarter or
 * month release stays coming until its period's last day passes, since its
 * `release_date` is only the start.
 *
 * @param {{release_date?: string|null, release_precision?: string|null}} row
 * @param {string} [today] Local `YYYY-MM-DD`; today when omitted.
 * @returns {string|null}
 */
export function comingWords(row, today = localToday()) {
  if (!isUpcoming(row, today)) return null
  return copy.coming(releaseWords(row))
}

/**
 * The Want list's groups, in order, empty ones left out: What's next's Out
 * now, Preorders, Later and Not on cartridge yet, then the unplayed shelf
 * games marked wanted. The two sources never overlap: What's next's rows come
 * from the store lists, which carry no shelf item.
 *
 * @param {object|null} next What's next's body, or null before it has arrived.
 * @param {object[]} wantedItems Shelf rows marked wanted and still in backlog.
 * @returns {{key: string, label: string, rows: object[]}[]}
 */
export function wantGroups(next, wantedItems = []) {
  const groups = NEXT_GROUPS.map((key) => ({
    key,
    label: copy.groups[key],
    rows: list(next?.[key]),
  }))
  groups.push({ key: 'marked', label: copy.groups.marked, rows: wantedItems })
  return groups.filter((group) => group.rows.length > 0)
}
