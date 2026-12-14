// Test helper (#1075): lists the files under src/features/ for the source
// guards. Node only; nothing in the app imports it.
import { existsSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

/** Every `.jsx` (not a test) under `src/features/`, relative to `src`. */
export function featureFiles(src) {
  const root = join(src, 'features')
  if (!existsSync(root)) return []
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name)
      if (e.isDirectory()) return walk(path)
      return /\.jsx$/.test(e.name) && !/\.test\./.test(e.name) ? [path] : []
    })
  return walk(root)
    .map((path) => relative(src, path))
    .sort()
}

/**
 * Every admin `.jsx` (not a test) under `features/`, as paths relative to
 * `src`: anything under a `features/<area>/admin/` folder at any depth, plus
 * an `Admin*.jsx` filed anywhere else in `features/`. A piece moved out of an
 * Admin page is held to the same admin guards as the page. Empty while there
 * is no `features/` folder.
 */
export function featureAdminFiles(src) {
  return featureFiles(src).filter(
    (rel) =>
      /^features\/[^/]+\/admin\//.test(rel) ||
      /^Admin/.test(rel.replace(/^.*\//, '')),
  )
}
