/**
 * Writes a copy of dist/index.html for every public route, each with its own
 * title, description, canonical URL and link-preview tags, plus
 * sitemap.xml and robots.txt.
 *
 * Crawlers and link previewers mostly do not run JavaScript, so without this
 * every URL on the site previews as "Joey Haas". Only the head changes; the
 * body is the same SPA shell, and the app renders the page as before.
 *
 * Render serves dist/blog/<slug>/index.html at /blog/<slug>/ only: without
 * the slash the SPA catch-all wins. render.yaml therefore rewrites each
 * prerendered path to its file ahead of the catch-all, and a new page,
 * post or note needs its rule there too (prerender-lib.test.mjs checks). Item and
 * year pages are not rewritten: a rule whose file is missing serves an
 * empty page. The pre-rename /spine pages get heads too (legacyRoutes),
 * and the feed is written at both prefixes. Shelf items come from the
 * build-time snapshot, which holds public items only; without a snapshot,
 * items are simply skipped. Issue and edition pages come from the optional
 * comic-issues snapshot and, like items, stay on the catch-all.
 *
 * Runs after `vite build`, so dist/ already exists.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ADMIN_ROUTES,
  LEGACY_PREFIX,
  assertDailyPool,
  legacyRoutes,
  noindex,
  publicRoutes,
  renderHead,
  robots,
  sitemap,
  spineFeed,
  ogCardFile,
  strayTripDirs,
  useFallbackImage,
} from './prerender-lib.mjs'
import { loadFaces, renderCardPng } from './og-card.mjs'
import { readPublished } from './markdown-lib.mjs'
import { spine } from '../src/content/spine.js'
import { parseChangelog } from '../src/lib/changelog.js'
import { hiddenPathsFor } from '../src/lib/snapshotPresence.js'
import { snapshotPresence } from './snapshot-presence.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const dist = path.join(here, '..', 'dist')

// The public changelog (/stats) is parsed in the browser at module load,
// which Rollup never runs; parsing it here makes a bad file fail the build
// rather than every page of the site.
parseChangelog(await fs.readFile(path.join(here, '..', 'changelog.md'), 'utf8'))
const postsDir = path.join(here, '..', 'posts')
const notesDir = path.join(here, '..', 'notes')
const tripsDir = path.join(here, '..', 'trips')

/**
 * One snapshot file as a list, or none when this build has none. `what`
 * names the pages it feeds, for the warning.
 */
async function readList(file, what) {
  try {
    const body = JSON.parse(
      await fs.readFile(path.join(dist, 'snapshot', file), 'utf8'),
    )
    return Array.isArray(body) ? body : []
  } catch (error) {
    // No snapshot is normal (CI, local builds); a broken one is worth a line.
    if (error.code !== 'ENOENT') {
      console.warn(`prerender: snapshot unreadable, no ${what}: ${error}`)
    }
    return []
  }
}

async function write(route, html) {
  const file =
    route === '/'
      ? path.join(dist, 'index.html')
      : path.join(dist, ...route.split('/').filter(Boolean), 'index.html')
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, html, 'utf8')
}

const shell = await fs.readFile(path.join(dist, 'index.html'), 'utf8')
const items = await readList('items.json', 'item pages')
const comicIssues = await readList('comic-issues.json', 'issue pages')
const lists = await readList('lists.json', 'list pages')
const trips = await readPublished(tripsDir)

// No snapshot (CI, most local builds) means no pool to check: /daily then
// shows its empty state, as it does whenever the snapshot is missing.
if (items.length > 0) {
  console.log(`prerender: Shelfle pool ${assertDailyPool(items)} games`)
}
const routes = publicRoutes({
  posts: await readPublished(postsDir),
  notes: await readPublished(notesDir),
  trips,
  items,
  comicIssues,
  lists,
  // An empty page stays routable but is noindex and out of the sitemap.
  hidden: hiddenPathsFor(snapshotPresence(path.join(dist, 'snapshot'))),
})

// Before any head is written: a draft trip's photos leave dist/ here.
const travelDist = path.join(dist, 'travel')
const travelDirs = await fs
  .readdir(travelDist, { withFileTypes: true })
  .then((entries) => entries.filter((e) => e.isDirectory()).map((e) => e.name))
  .catch((error) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
for (const dir of strayTripDirs(travelDirs, trips)) {
  await fs.rm(path.join(travelDist, dir), { recursive: true })
  console.log(`prerender: left out dist/travel/${dir} (no published trip)`)
}

// A card per post, note and cover-less trip (scripts/og-card.mjs). A failed
// drawing logs and leaves that page on the site card; it never fails the build.
const cardRoutes = routes.filter((route) => route.ogCard)
let faces = null
try {
  if (cardRoutes.length > 0) faces = await loadFaces()
} catch (error) {
  console.warn(`prerender: card fonts unreadable, site card instead: ${error}`)
}
for (const [i, route] of routes.entries()) {
  if (!route.ogCard) continue
  try {
    if (!faces) throw new Error('no fonts')
    const file = path.join(
      dist,
      ...ogCardFile(route.ogCard.kind, route.ogCard.slug).split('/'),
    )
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, await renderCardPng(route.ogCard, faces))
  } catch (error) {
    console.warn(
      `prerender: no card for ${route.path}, site card instead: ${error}`,
    )
    routes[i] = useFallbackImage(route)
  }
}

for (const route of routes) {
  const html = renderHead(shell, route)
  await write(route.path, html)
}
// Pre-rename heads: written, never listed in the sitemap.
for (const route of legacyRoutes(routes)) {
  await write(route.path, renderHead(shell, route))
}
for (const route of ADMIN_ROUTES) await write(route, noindex(shell))
await fs.writeFile(path.join(dist, 'sitemap.xml'), sitemap(routes), 'utf8')
await fs.writeFile(path.join(dist, 'robots.txt'), robots(), 'utf8')
// The feed at its /shelf URL and, byte for byte, at the old one, so existing
// subscribers keep receiving it without a redirect rule.
const feed = spineFeed(items)
for (const prefix of [spine.path, LEGACY_PREFIX]) {
  const dir = path.join(dist, ...prefix.split('/').filter(Boolean))
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'feed.xml'), feed, 'utf8')
}
console.log(`prerender: ${cardRoutes.length} link-preview card(s)`)
console.log(`prerendered ${routes.length} route(s), sitemap.xml and robots.txt`)
