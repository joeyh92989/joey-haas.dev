import { tagGroupsOf } from '../content/tags.js'
import { decadeOf } from './shelf.js'
import { tagsOf } from './tags.js'

/**
 * The "Finished, by" card's figures: for each platform, play style, release
 * decade or studio, how many of the grid's games are finished, of how many.
 * Computed in the browser from the same rows the grid shows.
 */

/** The card's tabs, in order. `param` is the Games list filter a row opens. */
export const FINISHED_BY_TABS = [
  { key: 'platform', label: 'Platform' },
  { key: 'play_style', label: 'Play style' },
  { key: 'decade', label: 'Decade' },
  { key: 'studio', label: 'Studio' },
]

/** Rows a tab draws at most: the biggest groups. */
export const FINISHED_BY_ROWS = 8

/** The group keys a game falls in for one tab. */
function keysOf(item, tab) {
  if (tab === 'platform') return item.platform ? [item.platform] : []
  if (tab === 'decade') {
    const decade = decadeOf(item.year)
    return decade ? [decade] : []
  }
  if (tab === 'studio') return item.creator ? [item.creator] : []
  return tagsOf(item)
    .filter((entry) => entry.group === tab)
    .map((entry) => entry.tag)
}

/**
 * The rows of one tab, biggest group first (then more finished, then name).
 * A decade tab is the exception only in label: it sorts by size too.
 *
 * @param {object[]} items - The grid's games.
 * @param {'platform'|'play_style'|'decade'|'studio'} tab
 * @param {number} [limit] - Rows kept.
 * @returns {{value: string, label: string, finished: number, total: number}[]}
 */
export function finishedBy(items, tab, limit = FINISHED_BY_ROWS) {
  const groups = new Map()
  for (const item of items) {
    for (const value of new Set(keysOf(item, tab))) {
      const row = groups.get(value) ?? { value, finished: 0, total: 0 }
      row.total += 1
      if (item.status === 'finished') row.finished += 1
      groups.set(value, row)
    }
  }
  const words = Object.fromEntries(
    (tagGroupsOf('game').find((g) => g.key === tab)?.tags ?? []).map((t) => [
      t.key,
      t.label,
    ]),
  )
  return [...groups.values()]
    .map((row) => ({ ...row, label: words[row.value] ?? row.value }))
    .sort(
      (a, b) =>
        b.total - a.total ||
        b.finished - a.finished ||
        a.label.localeCompare(b.label),
    )
    .slice(0, limit)
}

/** The Games list URL a row opens, as the filters write it. */
export function finishedByLink(tab, value) {
  const encoded = encodeURIComponent(value)
  if (tab === 'platform' || tab === 'decade' || tab === 'studio')
    return `/shelf/games?${tab}=${encoded}`
  return `/shelf/games?tag=${tab}/${value}`
}
