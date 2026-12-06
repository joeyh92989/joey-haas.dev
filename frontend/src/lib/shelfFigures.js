import { ownerYear } from './formatDate.js'
import { STALE_HOURS } from './nightly.js'

/**
 * The games shelf's figures, from `stats?type=game`: owned, finished and
 * finished this year. One function for the cards page (`Games.jsx`'s tiles) and
 * the 3D room (the tally board, the rail's note), so they cannot disagree. The
 * year is the owner's (`ownerYear`, Denver), the one the cards page labels its
 * third tile with.
 *
 * Finished counts every finished game (the play history, `by_status.finished`).
 * The share counts owned games only: `finished_owned / owned`, so it can never
 * pass 100%. `finished_owned` is absent from a snapshot written before it
 * existed; then both bases are `by_status.finished`.
 *
 * @param {{ owned: number, by_status?: Record<string, number>, finished_owned?: number, finished_this_year: number }} stats
 * @param {number | Date} [now] The moment to read the year at, by default now.
 * @returns {{ owned: number, finished: number, finishedOwned: number, noLongerOwned: number, finishedThisYear: number, finishedPercent: number | null, year: number }}
 *   `finishedPercent` is the share of what is owned (null when nothing is
 *   owned); `noLongerOwned` is the finished games that left the shelf.
 */
export function shelfFigures(stats, now = Date.now()) {
  const owned = stats.owned
  const finished = stats.by_status?.finished ?? 0
  const finishedOwned = stats.finished_owned ?? finished
  return {
    owned,
    finished,
    finishedOwned,
    noLongerOwned: Math.max(0, finished - finishedOwned),
    finishedThisYear: stats.finished_this_year,
    finishedPercent:
      owned > 0 ? Math.round((finishedOwned / owned) * 100) : null,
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
