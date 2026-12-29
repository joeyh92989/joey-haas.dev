/**
 * Writes a copy of dist/index.html for every public route, each with its own
 * title, description, canonical URL and link-preview tags, plus
 * sitemap.xml and robots.txt.
 *
 * Crawlers and link previewers mostly do not run JavaScript, so without this
 * every URL on the site previews as "Joey Haas". Only the head changes; the
 * body is the same SPA shell, and the app renders the page as before.
 *
 * Render serves dist/about/index.html at /about/ only: without
 * the slash the SPA catch-all wins. render.yaml therefore rewrites each
 * prerendered path to its file ahead of the catch-all, and a new page
 * needs its rule there too (prerender-lib.test.mjs checks). Item and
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
  withHCard,
} from './prerender-lib.mjs'
import { kitchen } from '../src/content/kitchen.js'
import { spine } from '../src/content/spine.js'
import { parseChangelog } from '../src/lib/changelog.js'
import { validateRecipe } from '../src/lib/recipeSchema.js'
import { hiddenPathsFor } from '../src/lib/snapshotPresence.js'
import { snapshotPresence } from './snapshot-presence.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const dist = path.join(here, '..', 'dist')

// The public changelog (/stats) is parsed in the browser at module load,
// which Rollup never runs; parsing it here makes a bad file fail the build
// rather than every page of the site.
parseChangelog(await fs.readFile(path.join(here, '..', 'changelog.md'), 'utf8'))

/**
 * One snapshot file's body, or null when this build has none. `what` names the
 * pages it feeds, for the warning.
 */
async function readBody(file, what) {
  try {
    return JSON.parse(
      await fs.readFile(path.join(dist, 'snapshot', file), 'utf8'),
    )
  } catch (error) {
    // No snapshot is normal (CI, local builds); a broken one is worth a line.
    if (error.code !== 'ENOENT') {
      console.warn(`prerender: snapshot unreadable, no ${what}: ${error}`)
    }
    return null
  }
}

/** One snapshot file as a list, or none. */
async function readList(file, what) {
  const body = await readBody(file, what)
  return Array.isArray(body) ? body : []
}

async function write(route, html) {
  const file =
    route === '/'
      ? path.join(dist, 'index.html')
      : path.join(dist, ...route.split('/').filter(Boolean), 'index.html')
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, html, 'utf8')
}

/**
 * The recipe files the /kitchen pages are built from (the app reads them with
 * import.meta.glob, which Node lacks). Committed content, not a snapshot: a
 * file that does not parse or validate fails the build.
 */
async function readRecipes() {
  const dir = path.join(here, '..', 'src', 'content', 'recipes')
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json'))
  return Promise.all(
    files.sort().map(async (f) => {
      const recipe = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'))
      // A recipe the app would refuse would also get no head: fail here.
      const errors = validateRecipe(recipe)
      if (errors.length > 0) {
        throw new Error(
          `prerender: ${f} is not a valid recipe: ${errors.join('; ')}`,
        )
      }
      return recipe
    }),
  )
}

const shell = await fs.readFile(path.join(dist, 'index.html'), 'utf8')
const items = await readList('items.json', 'item pages')
const comicIssues = await readList('comic-issues.json', 'issue pages')
const lists = await readList('lists.json', 'list pages')
// An object, not a list; its dated reads add year pages.
const comics = await readBody('comics.json', 'comic read years')

// No snapshot (CI, most local builds) means no pool to check: /daily then
// shows its empty state, as it does whenever the snapshot is missing.
if (items.length > 0) {
  console.log(`prerender: Shelfle pool ${assertDailyPool(items)} games`)
}
const routes = publicRoutes({
  items,
  comicIssues,
  comics,
  lists,
  // Hidden Kitchen (#1262): no recipe heads or sitemap rows.
  recipes: kitchen.enabled ? await readRecipes() : [],
  // An empty page stays routable but is noindex and out of the sitemap.
  hidden: hiddenPathsFor(snapshotPresence(path.join(dist, 'snapshot'))),
})

// About's photo is a hashed asset; find its built URL, or leave it out.
const photoFile = (await fs.readdir(path.join(dist, 'assets'))).find((name) =>
  /^joey-[\w-]+\.jpg$/.test(name),
)
const photo = photoFile ? `/assets/${photoFile}` : undefined
if (!photo)
  console.warn('prerender: About photo not found, h-card has no u-photo')

for (const route of routes) {
  const html = withHCard(renderHead(shell, route), route, photo)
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
console.log(`prerendered ${routes.length} route(s), sitemap.xml and robots.txt`)
