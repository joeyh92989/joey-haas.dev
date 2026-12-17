import { spine } from '../../content/spine.js'
import { readShelfPref } from '../../lib/shelf.js'

export const copy = spine.next
export const SORTS = copy.sorts.map((sort) => ({ ...sort, direction: 'desc' }))
export const SORT_KEY = 'shelf.next.sort'

/** A stored sort the page no longer offers falls back to the best fit. */
export function storedSort() {
  const value = readShelfPref(SORT_KEY, 'best')
  return SORTS.some((sort) => sort.value === value) ? value : 'best'
}

/**
 * Rows carry no id, and a game can be on both Switches, so the title alone
 * is not unique; two rows can still agree on every field shown, so the IGDB
 * link and the position settle it.
 */
export function rowKey(row, index) {
  return [
    row.platform,
    row.title,
    row.release_date ?? '',
    row.item_id ?? '',
    row.igdb_url ?? '',
    index,
  ].join('|')
}

/** A list from the body, or an empty one when it is missing. */
function list(value) {
  return Array.isArray(value) ? value : []
}

/**
 * The body with every list the page reads. The shape check in
 * lib/snapshot.js guards both the snapshot and the live answer; this keeps
 * the page rendering rather than going blank if a body slips past it.
 */
export function withLists(data) {
  return {
    generated_at: data.generated_at,
    tonight: {
      // Absent from a snapshot written before the Continue card: the picks
      // lead until the live body arrives.
      continuing: list(data.tonight?.continuing),
      up_next: data.tonight?.up_next ?? null,
      picks: list(data.tonight?.picks),
      last_finish: data.tonight?.last_finish ?? null,
      // Absent from a body written before the lanes.
      read_next: list(data.tonight?.read_next),
      watch_next: list(data.tonight?.watch_next),
    },
    comics_this_week: list(data.comics_this_week),
    wanted: list(data.wanted),
    buy_now: list(data.buy_now),
    preorders: list(data.preorders),
    later: list(data.later),
    not_on_cartridge: list(data.not_on_cartridge),
  }
}

/** The jump links: one per section that renders, in page order. */
export function jumpItems(data, hasPickForMe) {
  const sections = copy.sections
  const counted = (id) => ({
    id: `next-${id}`,
    label: sections[id],
    count: data[id].length,
  })
  return [
    { id: 'next-tonight', label: sections.tonight },
    hasPickForMe && { id: 'pick-for-me', label: copy.pickForMe.heading },
    data.comics_this_week.length > 0 && {
      id: 'next-comics',
      label: sections.comics,
      count: data.comics_this_week.length,
    },
    data.wanted.length > 0 && counted('wanted'),
    data.buy_now.length > 0 && counted('buy_now'),
    data.preorders.length > 0 && counted('preorders'),
    data.later.length > 0 && counted('later'),
    data.not_on_cartridge.length > 0 && counted('not_on_cartridge'),
  ].filter(Boolean)
}

/** The most "Top pick" badges In stores now draws, in the order shown. */
export const TOP_PICKS_SHOWN = 3
