/* global __LAST_SHIPPED__ */

/**
 * `YYYY-MM-DD` of the newest changelog entry, fixed at build time
 * (`scripts/last-shipped.mjs`, injected by `vite.config.js`), or null when
 * the build has none: tests and an unconfigured dev server. A constant rather
 * than an import of the changelog, which would put `changelog.md` (~31KB) in
 * the entry chunk for one date (#977).
 */
export const lastShippedDate =
  typeof __LAST_SHIPPED__ === 'undefined' ? null : __LAST_SHIPPED__
