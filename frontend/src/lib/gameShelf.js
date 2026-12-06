/**
 * The games shelf as the game page needs it: the grid's games (read the way
 * the Games page reads them, snapshot first), the neighbours of one game in a
 * `from` list, and which chips of the Facts rail lead to a list that narrows.
 */
import { useMemo } from 'react'
import { platformGroup } from './shelf.js'
import { MAX_SHARE, tagChipGroups } from './tags.js'
import { listFromState, readFrom } from './shelfFrom.js'
import { itemPath } from './spinePaths.js'
import { useSnapshotThenLive } from './useSnapshotThenLive.js'

const NONE = []

/**
 * The games the grid shows: owned ones, plus played ones I no longer own
 * (an unplayed unowned game belongs to the Want list). The same rule as
 * `useGamesShelf`'s `items`.
 *
 * @param {object[]} rows - Snapshot or live item rows of any type.
 */
export function gridGames(rows) {
  return rows.filter(
    (row) => row.type === 'game' && !(row.wanted && row.status === 'backlog'),
  )
}

/**
 * A light read of the grid's games: no URL state, nothing written back.
 *
 * @returns {{items: object[], ready: boolean}} `ready` once any answer
 *   (snapshot or live) has arrived.
 */
export function useGridGames() {
  const read = useSnapshotThenLive('items')
  const rows = Array.isArray(read.data) ? read.data : NONE
  const items = useMemo(() => gridGames(rows), [rows])
  return { items, ready: Array.isArray(read.data) }
}

/**
 * Where a game stands in the list it was opened from.
 *
 * @param {object[]} items - The grid's games.
 * @param {string|null|undefined} from - The `from` value; null or unreadable
 *   walks the whole grid, recently added first.
 * @param {string} id - The current game's id.
 * @returns {{position: number, total: number, previous: object|null,
 *   next: object|null, from: string}|null} Null when the game is not in the
 *   list.
 */
export function neighboursOf(items, from, id) {
  const list = listFromState(items, readFrom(from) ?? undefined)
  const at = list.findIndex((row) => row.id === id)
  if (at < 0) return null
  return {
    position: at + 1,
    total: list.length,
    previous: list[at - 1] ?? null,
    next: list[at + 1] ?? null,
  }
}

/** A game's page link, keeping the list it was reached from. */
export function pathKeepingFrom(row, from) {
  return from
    ? `${itemPath(row)}?${new URLSearchParams({ from })}`
    : itemPath(row)
}

/**
 * The chips of the Facts rail that may be links: a tag the Games page draws
 * (one matching over half the shelf is hidden there) and a platform the shelf
 * has two or more of (the page draws no Platform row otherwise).
 *
 * @param {object[]} items - The grid's games.
 * @returns {{tags: Set<string>, platforms: Set<string>}} `group/tag` keys and
 *   platform names.
 */
export function linkableChips(items) {
  const tags = new Set()
  for (const group of tagChipGroups('game', items, { maxShare: MAX_SHARE })) {
    for (const option of group.options) {
      if (option.count > 0) tags.add(`${group.key}/${option.value}`)
    }
  }
  const platforms = new Set(
    (platformGroup(items)?.options ?? []).map((option) => option.value),
  )
  return { tags, platforms }
}

/** The Games page link a tag chip opens, or null when it stays text. */
export function tagLink(links, group, tag) {
  return links.tags.has(`${group}/${tag}`)
    ? `/shelf/games?tag=${group}/${tag}`
    : null
}

/** The Games page link a platform chip opens, or null. */
export function platformLink(links, platform) {
  return links.platforms.has(platform)
    ? `/shelf/games?platform=${encodeURIComponent(platform)}`
    : null
}
