/**
 * A year of finishes, worked out from the public items alone (no private
 * field, no API of its own): what Letterboxd, Trakt and StoryGraph call a
 * year in review, for Spine. Pure, so the page and its tests share it.
 */

import { finishRows } from './finishes.js'
import { itemTagGroups } from './tags.js'

const TOP_GENRES = 5
const TOP_FINISHES = 3
const TOP_TAGS = 5

/** A game on the shelf, not a want: the year is about games played. */
export function isOwnedGame(item) {
  return item.type === 'game' && !item.wanted
}

/** Every finish of every owned game, one row each (see finishes.js). */
export function ownedFinishes(items) {
  return items.filter(isOwnedGame).flatMap(finishRows)
}

/** One row per game: the first of each id. */
function distinctGames(rows) {
  const seen = new Set()
  return rows.filter((row) => !seen.has(row.id) && seen.add(row.id))
}

/**
 * The years with at least one finish, newest first.
 *
 * @param {object[]} items Public items.
 * @returns {number[]}
 */
export function finishYears(items) {
  const years = new Set(
    ownedFinishes(items).map((row) => Number(row.finished_at.slice(0, 4))),
  )
  return [...years].sort((a, b) => b - a)
}

/**
 * Everything the year page shows.
 *
 * `finished` is one row per finish, so a game finished twice in the year
 * is listed twice (the second marked `again`); `count`, `byMonth`, genres
 * and `hours` count finishes. A rating is the game's, not the run's, so
 * the average, favourites and `versusCommunity` count each game once.
 * `hours` sums IGDB's "normally" time to beat over the finishes that have
 * one, and says how many did, since a total over some games is not a total
 * over all of them. `versusCommunity` compares a 1-10 rating with IGDB's
 * 0-100 community score at the same scale.
 *
 * @param {object[]} items Public items.
 * @param {number} year
 */
export function yearInReview(items, year) {
  const finished = ownedFinishes(items)
    .filter((row) => row.finished_at.startsWith(`${year}-`))
    .sort((a, b) => a.finished_at.localeCompare(b.finished_at))
  const games = distinctGames(finished)

  const rated = games.filter((item) => item.rating != null)
  const timed = finished.filter((item) => item.time_to_beat_hours != null)

  const byMonth = Array.from({ length: 12 }, () => 0)
  for (const item of finished) {
    byMonth[Number(item.finished_at.slice(5, 7)) - 1] += 1
  }

  const genreCounts = new Map()
  for (const item of finished) {
    for (const genre of item.genres ?? []) {
      genreCounts.set(genre, (genreCounts.get(genre) ?? 0) + 1)
    }
  }
  const topGenres = [...genreCounts]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .slice(0, TOP_GENRES)
    .map(([genre, count]) => ({ genre, count }))

  const compared = rated
    .filter((item) => item.community_score != null)
    // Rounded as the page shows it, so "higher" never contradicts the
    // figures printed beside it.
    .map((item) => ({
      item,
      gap: item.rating * 10 - Math.round(item.community_score),
    }))
  const furthest = compared.reduce(
    (best, entry) =>
      best === null || Math.abs(entry.gap) > Math.abs(best.gap) ? entry : best,
    null,
  )

  return {
    year,
    finished,
    count: finished.length,
    averageRating: rated.length
      ? Math.round(
          (rated.reduce((sum, item) => sum + item.rating, 0) / rated.length) *
            10,
        ) / 10
      : null,
    hours: timed.reduce((sum, item) => sum + item.time_to_beat_hours, 0),
    timedCount: timed.length,
    favourites: games.filter((item) => item.favorite),
    byMonth,
    topGenres,
    versusCommunity: {
      compared: compared.length,
      higher: compared.filter((entry) => entry.gap > 0).length,
      lower: compared.filter((entry) => entry.gap < 0).length,
      furthest,
    },
  }
}

/**
 * The highlight strip: the year's best finishes, the tags it leaned on, the
 * biggest game and any takes. One finish per game, its latest in the year.
 * Tags count every finish, so a replay weighs twice. `biggest` is IGDB's
 * "normally" time to beat, an estimate and not a playthrough length.
 *
 * @param {object[]} items Public items.
 * @param {number} year
 */
export function yearHighlights(items, year) {
  const finished = ownedFinishes(items).filter((row) =>
    row.finished_at.startsWith(`${year}-`),
  )
  const games = distinctGames(
    [...finished].sort((a, b) => b.finished_at.localeCompare(a.finished_at)),
  )

  const topFinishes = [...games]
    .sort(
      (a, b) =>
        (b.rating ?? -1) - (a.rating ?? -1) ||
        Number(b.favorite) - Number(a.favorite) ||
        b.finished_at.localeCompare(a.finished_at) ||
        a.title.localeCompare(b.title),
    )
    .slice(0, TOP_FINISHES)

  const tagCounts = new Map()
  for (const row of finished) {
    for (const group of itemTagGroups(row)) {
      for (const tag of group.tags) {
        const known = tagCounts.get(tag.key)
        tagCounts.set(tag.key, {
          key: tag.key,
          label: tag.label,
          count: (known?.count ?? 0) + 1,
        })
      }
    }
  }
  const favouriteTags = [...tagCounts.values()]
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, TOP_TAGS)

  const biggest = games
    .filter((row) => row.time_to_beat_hours != null)
    .reduce(
      (best, row) =>
        best === null || row.time_to_beat_hours > best.time_to_beat_hours
          ? row
          : best,
      null,
    )

  const takes = games.filter((row) => row.take?.trim())

  return { topFinishes, favouriteTags, biggest, takes }
}
