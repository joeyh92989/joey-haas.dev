import { tagWords } from '../../../content/tags.js'
import { dayWords } from '../../../lib/releaseWords.js'

/** Consoles whose games come on a cartridge, so the copy reads "cartridge". */
const CARTRIDGE = /^Nintendo 64$/

/**
 * The owner's copy for the sheet: the platform, then "cartridge" (a cartridge
 * console) or "game card" (a Switch card), or "Not recorded" with nothing known.
 *
 * @param {{platform?: string|null, physical_format?: string|null}} item
 * @returns {string}
 */
export function copyLine(item) {
  const medium = CARTRIDGE.test(item.platform ?? '')
    ? 'cartridge'
    : item.physical_format === 'game_card'
      ? 'game card'
      : null
  return [item.platform, medium].filter(Boolean).join(', ') || 'Not recorded'
}

/** The play-style tag labels of a row, in the order stored. */
function playStyle(item) {
  const words = tagWords[item.type ?? 'game']?.play_style?.tags ?? {}
  return (Array.isArray(item.tags) ? item.tags : [])
    .filter((entry) => entry.group === 'play_style')
    .map((entry) => words[entry.tag])
    .filter(Boolean)
    .join(', ')
}

/**
 * The sheet's facts, at most three `[label, value]` rows: My copy; Play style
 * when set; then one of Finished (with ", N times" past one run), Playing
 * since (an active game), or Last played.
 *
 * @param {object} item A shelf row.
 * @returns {Array<[string, string]>}
 */
export function sheetFacts(item) {
  const rows = [['My copy', copyLine(item)]]
  const style = playStyle(item)
  if (style) rows.push(['Play style', style])
  if (item.status === 'finished' && item.finished_at) {
    const times =
      item.times_completed > 1 ? `, ${item.times_completed} times` : ''
    rows.push(['Finished', `${dayWords(item.finished_at)}${times}`])
  } else if (item.status === 'active' && item.playing_since) {
    rows.push(['Playing since', dayWords(item.playing_since)])
  } else if (item.last_played_on) {
    rows.push(['Last played', dayWords(item.last_played_on)])
  }
  return rows.slice(0, 3)
}

/** What the verdict says when there is no rating, or null when there is one. */
export function verdictWords(item) {
  if (item.rating) return null
  return item.status === 'backlog' ? 'Not played yet' : 'Not rated yet'
}
