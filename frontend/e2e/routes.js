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
