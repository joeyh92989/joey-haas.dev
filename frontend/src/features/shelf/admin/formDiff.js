// @ts-check
/**
 * The form diff the admin detail twins share (#1085): AdminItem and AdminComic
 * each turn the stored row and the form into API payloads, then send only
 * what differs, so Save never re-saves a field the page did not touch.
 */

/**
 * The keys of `after` whose value differs from `before`, compared as JSON
 * (so arrays and nulls compare by value), with their new values.
 *
 * @param {Record<string, unknown>} before the stored row as a payload
 * @param {Record<string, unknown>} after the form as a payload
 * @param {string[]} [keys] the keys to compare; every key of `after` by default
 * @returns {Record<string, unknown>}
 */
export function changedPayload(before, after, keys = Object.keys(after)) {
  return Object.fromEntries(
    keys
      .filter(
        (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
      )
      .map((key) => [key, after[key]]),
  )
}
