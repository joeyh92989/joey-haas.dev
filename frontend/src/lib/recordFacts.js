import { releaseWords } from './releaseWords.js'
import { localToday } from './statusMoves.js'

/**
 * A game's release as the record page words it.
 *
 * A date after today reads "Coming Dec 10, 2026", otherwise "Released Sep 30,
 * 1998", as precisely as it is known (year only when only a year is). With no
 * release date the item's `year` stands in; with neither, there is nothing to
 * say.
 *
 * @param {{release_date?: string|null, release_precision?: string|null, year?: number|null}} item
 * @param {string} [today] Local `YYYY-MM-DD`; today when omitted.
 * @returns {{label: 'Released'|'Coming', value: string}|null}
 */
export function releaseFact(item, today = localToday()) {
  if (item.release_date) {
    return {
      label: item.release_date > today ? 'Coming' : 'Released',
      value: releaseWords(item),
    }
  }
  if (item.year) return { label: 'Released', value: String(item.year) }
  return null
}
