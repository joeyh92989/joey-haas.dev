// The Taste Match page's pure logic (#861): picks in the URL, the score's
// band, the tag grid and the picker's search. Scoring itself is tasteMatch.js.
import { tagGroupsOf, tagWords } from '../content/tags.js'
import { tasteMatch } from '../content/tasteMatch.js'
import { itemKey } from './spinePaths.js'
import { TAG_WEIGHTS } from './tasteMatch.js'

/** The groups that count toward a score, heaviest first. */
export const GROUPS = Object.freeze(['play_style', 'setting', 'tone'])

const sortTitle = (item) => item.title.replace(/^the\s+/i, '').toLowerCase()

/** An owned game: a game not on the want list (as tasteMatch.js reads it). */
export const isOwnedGame = (item) => item?.type === 'game' && !item.wanted

/**
 * The games a visitor can pick: owned games, by title (a leading "The" is
 * ignored), then key.
 *
 * @param {object[]|null} items Snapshot items.
 * @returns {object[]}
 */
export function ownedGames(items) {
  return (Array.isArray(items) ? items : [])
    .filter(isOwnedGame)
    .sort(
      (a, b) =>
        sortTitle(a).localeCompare(sortTitle(b), 'en') ||
        (itemKey(a) < itemKey(b) ? -1 : itemKey(a) > itemKey(b) ? 1 : 0),
    )
}

/**
 * Reads `?picks=a,b,c` against the owned games. Keys are an item's slug (its
 * id when it has none). Unknown keys are dropped and counted, repeats are
 * collapsed, and more than `max` keeps the first `max` and counts the rest.
 *
 * @param {string} search A location's search string (`?picks=…`), or empty.
 * @param {object[]} owned From `ownedGames`.
 * @param {{max?: number}} [options]
 * @returns {{picks: object[], dropped: number, extra: number, asked: number}}
 *   `asked` is how many distinct keys the link named.
 */
export function parsePicks(search, owned, { max = tasteMatch.max } = {}) {
  const raw = new URLSearchParams(search ?? '').get('picks') ?? ''
  const asked = [...new Set(raw.split(',').filter(Boolean))]
  // A link may name a game by slug or by id; the page writes the slug.
  const byKey = new Map()
  for (const item of owned) {
    byKey.set(item.id, item)
    byKey.set(itemKey(item), item)
  }
  const found = []
  for (const key of asked) {
    const item = byKey.get(key)
    if (item && !found.includes(item)) found.push(item)
  }
  return {
    picks: found.slice(0, max),
    dropped: asked.length - asked.filter((key) => byKey.has(key)).length,
    extra: Math.max(0, found.length - max),
    asked: asked.length,
  }
}

/**
 * The search string for these picks, commas left readable.
 *
 * @param {string[]} keys
 * @returns {string} `?picks=a,b`, or '' for none.
 */
export function picksSearch(keys) {
  return keys.length ? `?picks=${keys.map(encodeURIComponent).join(',')}` : ''
}

/**
 * The words for a score: 45 and up is Close picks, 20 to 44 Some common
 * ground, under 20 Eclectic picks (the shelf's real scores run low).
 *
 * @param {number} score 0 to 100.
 * @returns {{id: string, title: string, line: string}}
 */
export function band(score) {
  const id =
    score >= 45
      ? 'close'
      : score >= 20
        ? 'some'
        : score === 0
          ? 'none'
          : 'eclectic'
  return { id, ...tasteMatch.bands[id] }
}

/** A tag's words, falling back to its key for one the page doesn't know. */
export function tagLabel(group, tag) {
  return tagWords.game[group]?.tags[tag] ?? tag
}

/** "Platformer, Sci-fi", the counted tags in group order, or "No tags". */
export function tagsText(item) {
  const own = (item?.tags ?? []).filter((t) => GROUPS.includes(t.group))
  own.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group))
  const words = [...new Set(own.map((t) => tagLabel(t.group, t.tag)))]
  return words.length ? words.join(', ') : tasteMatch.picks.noTags
}

/** "1998, Nintendo 64": the year and platform, whichever are known. */
export const facts = (item) =>
  [item.year, item.platform].filter(Boolean).join(', ')

/**
 * The tag grid: one row per tag the picks carry, in groups.
 *
 * Groups run Play style, Setting, Tone and show their weight; a group the
 * picks have no tag in is left out. Rows go by how many picks share the tag,
 * then by the vocabulary's order. `all` marks a row every pick shares (never
 * with a single pick). Tags outside the three counted groups are ignored.
 *
 * @param {object[]} picks Snapshot items.
 * @returns {{group: string, label: string, weight: string, rows: {group: string, tag: string, label: string, has: boolean[], count: number, all: boolean}[]}[]}
 */
export function gridRows(picks) {
  const order = new Map()
  for (const { key, tags } of tagGroupsOf('game')) {
    tags.forEach((tag, index) => order.set(`${key}/${tag.key}`, index))
  }
  const n = picks.length
  return GROUPS.map((group) => {
    const seen = new Map()
    for (const pick of picks) {
      for (const t of pick.tags ?? []) {
        if (t.group === group) seen.set(t.tag, true)
      }
    }
    const rows = [...seen.keys()].map((tag) => {
      const has = picks.map((pick) =>
        (pick.tags ?? []).some((t) => t.group === group && t.tag === tag),
      )
      const count = has.filter(Boolean).length
      return {
        group,
        tag,
        label: tagLabel(group, tag),
        has,
        count,
        all: n > 1 && count === n,
      }
    })
    rows.sort(
      (a, b) =>
        b.count - a.count ||
        (order.get(`${group}/${a.tag}`) ?? 1e6) -
          (order.get(`${group}/${b.tag}`) ?? 1e6) ||
        a.tag.localeCompare(b.tag, 'en'),
    )
    return {
      group,
      label: tagWords.game[group].label,
      weight: TAG_WEIGHTS[group].toFixed(1),
      rows,
    }
  }).filter((g) => g.rows.length > 0)
}

/**
 * The picker's search: every word must appear in the game's title, tags or
 * platform. A blank query matches everything. Picked games are left out.
 *
 * @param {object[]} owned From `ownedGames`.
 * @param {string} query
 * @param {Set<string>|string[]} [picked] Keys already picked.
 * @returns {object[]}
 */
export function searchGames(owned, query, picked = []) {
  const taken = new Set(picked)
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return owned.filter((item) => {
    if (taken.has(itemKey(item))) return false
    if (!words.length) return true
    const hay =
      `${item.title} ${tagsText(item)} ${item.platform ?? ''}`.toLowerCase()
    return words.every((w) => hay.includes(w))
  })
}
