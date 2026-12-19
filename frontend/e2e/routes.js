import fs from 'node:fs'
import { kitchen } from '../src/content/kitchen.js'
import { STATIC_PAGES } from '../src/content/pages.js'

/** A path that matches no route, so the NotFound page renders. */
export const NOT_FOUND_PATH = '/e2e-no-such-page'

/**
 * The public routes to test, in their canonical form, exactly as `pages.js` gives them (no trailing
 * slash, which is what the nav links and sitemap use; NavLink `end` would not
 * match `/shelf/`).
 *
 * @returns {string[]}
 */
export function routePaths() {
  return STATIC_PAGES.map((page) => page.path)
}

/**
 * The first committed recipe (by file name), as the build prerenders it. Read
 * from the files, not `content/recipes.js` (Vite's import.meta.glob), so a
 * renamed or added recipe needs no change here.
 *
 * @returns {{slug: string, title: string, path: string}}
 */
export function sampleRecipe() {
  const dir = new URL('../src/content/recipes/', import.meta.url)
  const [file] = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
  const { slug, title } = JSON.parse(
    fs.readFileSync(new URL(file, dir), 'utf8'),
  )
  return { slug, title, path: `/kitchen/${slug}/` }
}

/**
 * Detail pages the browser runs cover beside the static pages: one recipe,
 * at the slash form every link uses (none while Kitchen is hidden, #1262).
 *
 * @returns {string[]}
 */
export function detailPaths() {
  return kitchen.enabled ? [sampleRecipe().path] : []
}
