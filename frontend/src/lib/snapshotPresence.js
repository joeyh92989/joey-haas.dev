/* global __SNAPSHOT_PRESENCE__ */

/**
 * Whether Games and Comics have anything to show, decided at build time
 * from the snapshot (`scripts/snapshot-presence.mjs`, injected by
 * `vite.config.js`). A static fact, like the nav's own links: no
 * request, so the Comics tab never flashes.
 *
 * Only a snapshot that was written and is empty hides a link. Dev, tests and
 * a build whose optional fetch failed have no answer, and keep the links.
 */
const presence =
  typeof __SNAPSHOT_PRESENCE__ === 'undefined' ? {} : __SNAPSHOT_PRESENCE__

/** False only when the build's items snapshot holds no public game. */
export const hasGames = presence.games !== false

/** False only when the build's comics snapshot holds no series. */
export const hasComics = presence.comics !== false

/** False only when the build's lists snapshot holds no public list. */
export const hasLists = presence.lists !== false

/**
 * The pages whose snapshot is written and empty. They stay routable, but the
 * sitemap, search and changelog links leave them out. A future page joins by
 * adding a line here.
 *
 * Presence is read from the snapshot the build fetched, and `dist/snapshot`
 * is a copy of the same file (`public/snapshot`), so the prerender step and
 * the app agree whichever directory is read.
 *
 * @param {{comics?: boolean|null, games?: boolean|null, lists?: boolean|null}} p A presence record.
 * @returns {string[]}
 */
export function hiddenPathsFor(p) {
  return [
    ...(p.comics === false ? ['/shelf/comics'] : []),
    ...(p.games === false ? ['/shelf/games', '/shelf/taste'] : []),
    ...(p.lists === false ? ['/shelf/lists'] : []),
  ]
}

/**
 * Whether an href or path is one of the hidden pages: judged on its
 * pathname, so `/shelf/comics#top`, `/shelf/comics?x=1` and `/shelf/comics/`
 * all match.
 *
 * @param {string} href
 * @param {string[]} hidden
 * @returns {boolean}
 */
export function isHiddenPath(href, hidden) {
  const path = href.split(/[?#]/)[0]
  return hidden.includes(path.length > 1 ? path.replace(/\/+$/, '') : path)
}

/** This build's hidden pages. */
export const hiddenPaths = hiddenPathsFor(presence)
