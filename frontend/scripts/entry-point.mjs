/**
 * Whether a build script was started directly (`node scripts/x.mjs`) rather
 * than imported by a test, so it runs its work only then. Shared by
 * fetch-snapshot.mjs, build-search-index.mjs, check-entry-chunk.mjs,
 * doctor.mjs and sync-print-tokens.mjs.
 */
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * True when the module at `moduleUrl` is the file node was started with,
 * through symlinks or not.
 *
 * @param {string} moduleUrl The caller's `import.meta.url`.
 * @param {string | undefined} [entry] The started file; node's by default.
 * @returns {boolean}
 */
export function isEntryPoint(moduleUrl, entry = process.argv[1]) {
  if (!entry) return false
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(moduleUrl))
  } catch {
    return false
  }
}
