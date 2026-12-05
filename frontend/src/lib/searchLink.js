/**
 * A path with the shelf search carried as `?q=` (trimmed, encoded, left out
 * when blank). `extra` holds params that come first, e.g. `{ view: 'spines' }`.
 *
 * @param {string} path - A path with no query string.
 * @param {string} [query] - The search text.
 * @param {Record<string,string>} [extra]
 * @returns {string}
 */
export function withSearch(path, query = '', extra = {}) {
  const params = new URLSearchParams(extra)
  const q = query.trim()
  if (q) params.set('q', q)
  const text = params.toString()
  return text ? `${path}?${text}` : path
}
