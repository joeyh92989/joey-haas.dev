import { platformsLabel } from '../../content/tags.js'
import { itemTagGroups } from '../../lib/tags.js'
import { spine } from '../../content/spine.js'
import { fromCrumb } from '../../lib/shelfFrom.js'
import { runModel } from '../../lib/comicRun.js'
import { runWords, STATUS_LABEL } from '../../lib/shelf.js'
import {
  MONTH_YEAR as SHORT_MONTH_YEAR,
  MONTH_YEAR_LONG as MONTH_YEAR,
  DAY_YEAR as DAY,
} from '../../lib/formatDate.js'

export const COMICS = spine.comics
export const SERIES = COMICS.series
export const BOOKS = COMICS.books
export const ITEM = spine.item
export const COMIC_VINE = 'https://comicvine.gamespot.com/'

/** A "YYYY-MM-DD" column value as a UTC date, so no day shifts by zone. */
export function parseDate(value) {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day))
}

/**
 * A snapshot description as plain text.
 *
 * Comic Vine descriptions arrive as HTML. Parsing into an inert document and
 * reading its text drops the markup without ever rendering it; nothing here
 * is inserted as HTML.
 */
export function plainText(value) {
  if (!value.includes('<')) return value
  const document = new DOMParser().parseFromString(value, 'text/html')
  return (document.body.textContent ?? '').trim()
}

/** "once", "twice", "3 times". */
function timesWord(count) {
  if (count === 1) return 'once'
  if (count === 2) return 'twice'
  return `${count} times`
}

/**
 * The hero's status line; comics in comic words.
 *
 * "Finished · June 2026", "Finished twice · last Oct 2026", "Paused · since
 * Aug 2026", "Playing · since Oct 24, 2026". A replay in progress says
 * "again" instead of a date: the public `started_at` is the first run's.
 */
export function statusInWords(item) {
  const labels = item.type === 'comic' ? COMICS.status : STATUS_LABEL
  const label =
    item.type === 'comic' && item.comic?.caught_up
      ? COMICS.caughtUp
      : (labels[item.status] ?? item.status)
  const times = item.times_completed ?? 0
  if (item.status === 'finished' && item.finished_at) {
    const when = parseDate(item.finished_at)
    return times > 1
      ? `${label} ${timesWord(times)} · last ${SHORT_MONTH_YEAR.format(when)}`
      : `${label} · ${MONTH_YEAR.format(when)}`
  }
  if (item.status === 'paused' && item.paused_on) {
    return `${label} · since ${SHORT_MONTH_YEAR.format(parseDate(item.paused_on))}`
  }
  if (item.status === 'active') {
    if (times > 0) return `${label} again`
    // The open run's start: after Try again, not the abandoned run's.
    const since = item.playing_since ?? item.started_at
    if (since) return `${label} · since ${DAY.format(parseDate(since))}`
  }
  return label
}

/**
 * The Played tile's muted line: "Last Oct 19, 2026 · first Mar 2024" over
 * the dated finishes, "Playing again" while a replay is open, or the date
 * range when nothing was finished.
 */
export function playedLine(item) {
  const times = item.times_completed ?? 0
  const finishes = item.finishes ?? []
  if (times > 0 && (item.status === 'active' || item.status === 'paused')) {
    const verb =
      item.status === 'paused'
        ? `${runWords(item.type).replay} paused`
        : runWords(item.type).again
    const last = item.finished_at
      ? ` · last finished ${DAY.format(parseDate(item.finished_at))}`
      : ''
    return `${verb}${last}`
  }
  if (finishes.length > 1) {
    const first = SHORT_MONTH_YEAR.format(parseDate(finishes[0]))
    const last = DAY.format(parseDate(finishes[finishes.length - 1]))
    return `Last ${last} · first ${first}`
  }
  return playedRange(item)
}

/** Dates played as "Jan 2, 2026 → Jun 12, 2026", or whichever end exists. */
function playedRange(item) {
  const ends = [item.started_at, item.finished_at]
  if (!ends.some(Boolean)) return null
  return ends.map((end) => (end ? DAY.format(parseDate(end)) : '…')).join(' → ')
}

const FORMAT_LABEL = {
  game_card: 'Full game on cartridge',
  game_key_card: 'Game-Key Card',
  code_in_box: 'Code in a box',
  disc: 'Disc',
}

const COMPLETENESS_LABEL = {
  loose: 'Loose',
  boxed: 'Boxed',
  cib: 'Complete in box',
  sealed: 'Sealed',
}

/**
 * The format in words, or null.
 *
 * A Switch 2 copy with no recorded format says so: it may be a Game-Key
 * Card, so silence would read as a cartridge. Elsewhere no format means
 * nothing to say.
 */
function formatText(item) {
  if (item.physical_format) return FORMAT_LABEL[item.physical_format] ?? null
  return item.platform === 'Nintendo Switch 2' ? 'Format not recorded' : null
}

/**
 * The owner's copy as a Facts row: a different kind of fact from the genre
 * chips -- this copy, not the game -- so it is kept out of them.
 *
 * @returns {{label: string, value: string}|null} "My copy" with "Nintendo
 *   Switch 2 · Full game on cartridge · Complete in box", "Want list" with
 *   "Wanted for …" / "On my want list" for the want list, or null when
 *   nothing about the copy is known.
 */
export function copyFact(item) {
  if (item.wanted) {
    return {
      label: 'Want list',
      value: item.platform ? `Wanted for ${item.platform}` : 'On my want list',
    }
  }
  const parts = [
    item.platform,
    formatText(item),
    COMPLETENESS_LABEL[item.completeness],
  ].filter(Boolean)
  return parts.length > 0
    ? { label: 'My copy', value: parts.join(' · ') }
    : null
}

/** Hours as a tile figure, or null when IGDB has none. */
function hours(value) {
  return value == null ? null : `${Math.round(value)} h`
}

/** Main story and To complete as labelled figures; a missing one is omitted. */
export function timeToBeatFigures(timeToBeat) {
  if (!timeToBeat) return []
  const main = hours(timeToBeat.normally)
  const full = hours(timeToBeat.completely)
  return [
    main && [ITEM.mainStory, `≈ ${main}`],
    full && [ITEM.toComplete, full],
  ].filter(Boolean)
}

/**
 * The trail above the title: My Shelf / Games or Comics / the title, the same
 * pattern for a game and a comic (#474), as the comic issue pages use.
 *
 * @param {string|null} title - Null while nothing is known yet.
 * @param {boolean} comic
 * @param {string} [from] - A valid `from` value; the Games crumb carries it.
 * @param {string|null} [listTitle] - The walked list's title, once loaded.
 */
export function itemTrail(title, comic, from = '', listTitle = null) {
  const trail = [{ label: spine.name, to: spine.path }]
  // One pattern for every kind: My Shelf / Games or Comics / the title.
  const tab = comic ? spine.tabs.comics : spine.tabs.games
  // The Games crumb returns to the list the game was opened from.
  trail.push(
    comic
      ? { label: tab.label, to: from ? `${tab.to}?${from}` : tab.to }
      : fromCrumb(from, listTitle),
  )
  if (title) trail.push({ label: title })
  return trail
}

/** "Comic · Image · 2012 – ongoing": the series page's line above the title. */
export function comicKicker(item) {
  const publisher = item.comic?.publisher ?? item.creator
  const year = item.year
    ? `${item.year}${item.comic?.ongoing ? ` – ${SERIES.ongoing}` : ''}`
    : null
  return [SERIES.kicker, publisher, year].filter(Boolean).join(' · ')
}

/** A comic's run model from the public detail. Skips are never public. */
export function publicRun(item) {
  const comic = item.comic
  return runModel({
    singles: comic.owned_text,
    editions: comic.editions,
    readTo: comic.read_to,
    released: comic.released,
    ongoing: comic.ongoing,
    nextIssue: comic.next_issue?.store_date ? comic.next_issue : null,
    wanted: item.wanted,
  })
}

/**
 * The item's chip rows, as [key, label, chips] triples. (Moved out of ItemView
 * unchanged; the comments below are its own.)
 */
export function itemChipGroups(item) {
  // What it is, in the type's curated groups, then where it exists: tags and
  // platforms are separate labelled rows and never mix. The copy on the shelf
  // has its own line.
  return [
    ...itemTagGroups(item).map((group) => [
      group.key,
      group.label,
      group.tags.map((tag) => [
        `${group.key}-${tag.key}`,
        tag.label,
        false,
        { group: group.key, tag: tag.key },
      ]),
    ]),
    [
      'platforms',
      platformsLabel,
      (item.platforms ?? []).map((platform) => [
        `platform-${platform}`,
        platform,
        platform !== item.platform,
        // Only the game's own platform may link; the others it is on are
        // muted text (design-system.md).
        platform === item.platform ? { platform } : null,
      ]),
    ],
  ].filter(([, , chips]) => chips.length > 0)
}

/** The chip rows in the Facts rail's order. (Moved out of ItemView unchanged.) */
export function itemRailGroups(chipGroups) {
  // The rail reads platforms first, then the tag groups (the record sheet's
  // order); a comic keeps the groups-then-platforms rows above its tiles.
  return [
    ...chipGroups.filter(([key]) => key === 'platforms'),
    ...chipGroups.filter(([key]) => key !== 'platforms'),
  ]
}
