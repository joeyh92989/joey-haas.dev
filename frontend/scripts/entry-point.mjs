/**
 * Whether a build script was started directly (`node scripts/x.mjs`) rather
 * than imported by a test, so it runs its work only then. Shared by
 * fetch-snapshot.mjs and build-search-index.mjs.
 */
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * True when the module at `moduleUrl` is the file node was started with,
 * through symlinks or not.
 *
 * @param {string} moduleUrl The caller's `import.meta.url`.
 * @returns {boolean}
 */
export function isEntryPoint(moduleUrl) {
  try {
    return (
      realpathSync(process.argv[1]) === realpathSync(fileURLToPath(moduleUrl))
    )
  } catch {
    return false
  }
}
