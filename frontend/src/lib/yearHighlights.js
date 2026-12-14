// @ts-check
/**
 * The Year in review highlight strip, kept apart from yearInReview.js: the
 * prerender script imports that file under plain Node, and tag words come
 * from a JSON import Node will not load without an attribute.
 */

import { distinctGames, ownedFinishes } from './yearInReview.js'
import { itemTagGroups } from './tags.js'

const TOP_FINISHES = 3
const TOP_TAGS = 5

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

  const biggest =
    games
      .filter((row) => row.time_to_beat_hours != null)
      .sort(
        (a, b) =>
          b.time_to_beat_hours - a.time_to_beat_hours ||
          a.title.localeCompare(b.title) ||
          String(a.id).localeCompare(String(b.id)),
      )[0] ?? null

  const takes = games.filter((row) => row.take?.trim())

  return { topFinishes, favouriteTags, biggest, takes }
}
