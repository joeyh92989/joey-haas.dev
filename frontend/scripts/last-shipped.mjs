/**
 * The date of the newest changelog entry, for Home's "Last shipped" fact (#977).
 *
 * `vite.config.js` calls this once per build and hands the answer to the app
 * as `__LAST_SHIPPED__` (read by `src/lib/lastShipped.js`). Home used to import
 * the whole changelog (`changelog.md?raw`, ~31KB, parsed at module load) for
 * one date, which put it in the entry chunk of every page. /stats still reads
 * the full file, in its own lazy chunk.
 *
 * A bad changelog throws here, as `prerender.mjs` already does for the same
 * file, so it fails the build rather than a visitor's browser.
 */
import fs from 'node:fs'
import { parseChangelog } from '../src/lib/changelog.js'

/**
 * @param {string} file Path to `changelog.md`.
 * @returns {string|null} `YYYY-MM-DD` of the newest entry; null for a missing or empty file.
 */
export function lastShipped(file) {
  if (!fs.existsSync(file)) return null
  return parseChangelog(fs.readFileSync(file, 'utf8'))[0]?.date ?? null
}
