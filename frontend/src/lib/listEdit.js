/**
 * The list editor's pure rules (`pages/AdminList.jsx`): reordering, which
 * games can still be added, and the body `PUT /api/lists/{id}/entries` takes.
 */

/** The longest note the API takes (`MAX_NOTE` in backend/shelf_lists.py). */
export const NOTE_MAX = 200

/** The most search hits shown at once. */
export const HITS_SHOWN = 8

/**
 * One entry moved a place up or down.
 *
 * @param {object[]} entries - The entries in order.
 * @param {number} index - Which entry to move.
 * @param {-1|1} step - -1 is up (toward 1), +1 is down.
 * @returns {object[]} A new array; the same order when the move leaves the list.
 */
export function moveEntry(entries, index, step) {
  const to = index + step
  if (index < 0 || index >= entries.length || to < 0 || to >= entries.length) {
    return entries
  }
  const next = [...entries]
  const [moved] = next.splice(index, 1)
  next.splice(to, 0, moved)
  return next
}

/**
 * Whether a game may go on a list: shelf games only, owned or no longer
 * owned. An unplayed game I only want belongs on the Want list, not here
 * (the rule AdminCollection uses: admin rows carry `owned_format`, never
 * `wanted`, which only the public rows have).
 *
 * @param {object} item - An admin item row.
 */
export function listable(item) {
  return (
    item.type === 'game' &&
    !(item.owned_format === 'none' && item.status === 'backlog')
  )
}

/**
 * Games to offer in the search: listable, not already on the list, whose
 * title holds the query (case-insensitive). No query offers nothing.
 *
 * @param {object[]} items - The admin items.
 * @param {string} query
 * @param {Set<string>|string[]} taken - Ids already on the list.
 * @returns {object[]} At most `HITS_SHOWN`, best (shortest) titles first.
 */
export function searchListable(items, query, taken) {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const on = new Set(taken)
  return items
    .filter(
      (item) =>
        listable(item) &&
        !on.has(item.id) &&
        item.title.toLowerCase().includes(needle),
    )
    .sort(
      (a, b) =>
        Number(b.title.toLowerCase().startsWith(needle)) -
          Number(a.title.toLowerCase().startsWith(needle)) ||
        a.title.length - b.title.length ||
        a.title.localeCompare(b.title),
    )
    .slice(0, HITS_SHOWN)
}

/** The body of `PUT /api/lists/{id}/entries`: the whole set, in order. */
export function entriesPayload(entries) {
  return {
    entries: entries.map((entry) => {
      const note = (entry.note ?? '').trim()
      return note
        ? { item_id: entry.item_id, note }
        : { item_id: entry.item_id }
    }),
  }
}

/** An entry as the editor holds it, from an item row or the API's entry. */
export function entryFrom(row) {
  return {
    item_id: row.item_id ?? row.id,
    title: row.title,
    cover_url: row.cover_url ?? null,
    is_public: row.is_public !== false,
    note: row.note ?? '',
  }
}
