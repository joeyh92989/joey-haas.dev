import { ownerYear } from './formatDate.js'
import { STALE_HOURS } from './nightly.js'

/**
 * The games shelf's three figures, from `stats?type=game`: owned, finished and
 * finished this year. One function for the cards page (`Games.jsx`'s tiles) and
 * the 3D room (the tally board, the rail's note), so they cannot disagree. The
 * year is the owner's (`ownerYear`, Denver), the one the cards page labels its
 * third tile with.
 *
 * @param {{ owned: number, by_status?: Record<string, number>, finished_this_year: number }} stats
 * @param {number | Date} [now] The moment to read the year at, by default now.
 * @returns {{ owned: number, finished: number, finishedThisYear: number, finishedPercent: number | null, year: number }}
 *   `finishedPercent` is the share of what is owned (null when nothing is owned).
 */
export function shelfFigures(stats, now = Date.now()) {
  const owned = stats.owned
  const finished = stats.by_status?.finished ?? 0
  return {
    owned,
    finished,
    finishedThisYear: stats.finished_this_year,
    finishedPercent: owned > 0 ? Math.round((finished / owned) * 100) : null,
    year: ownerYear(now),
  }
}

/** The tally board's and the rail's line: "109 owned, 58 finished, 9 this year". */
export function figuresLine(figures) {
  return `${figures.owned} owned, ${figures.finished} finished, ${figures.finishedThisYear} this year`
}

/** Whether the catalog was last refreshed over STALE_HOURS ago (or never). */
export function isStale(refreshedAt, now) {
  return (
    !refreshedAt || now - Date.parse(refreshedAt) > STALE_HOURS * 3600 * 1000
  )
}
