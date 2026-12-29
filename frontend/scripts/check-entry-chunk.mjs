// Two build guards, run after `npm run build`:
//   node scripts/check-entry-chunk.mjs [dist]
// 1. The built entry chunk must not contain tailwind-merge (the `cn` package),
//    which adds ~30KB raw to every page (#530), nor three.js (the 3D shelf,
//    #712), which must stay behind the lazy Shelf3D page boundary.
// 2. The entry must not carry the changelog (`changelog.md?raw`, 31KB), the
//    full spine copy dictionary or the shelf class modules (#977): Home
//    reads its date from a build constant, and nav strings from `spineMeta.js`.
// 3. A public route chunk, or the entry chunk (the eager pages), must not statically import an admin class module,
//    directly or through another chunk (#727): a visitor would download it.
// 4. Neither may carry the query client, directly or through another chunk
//    (#1075): server-state caching is for the admin pages only.
// 5. The chunks that do carry it (the lazy admin query chunk, found by
//    QUERY_MARKERS) must exist, and together gzip to at most
//    ADMIN_QUERY_GZIP_BUDGET (about 9.2 KB gzip measured, 8,925 + 249 bytes;
//    budget 12 KB, 12,288 bytes; 5.108.7, #1076).
//    No chunk carrying the markers fails too: the guard would be blind.
// 6. The entry must not carry the closet sandbox's answers (#1299), found by
//    piece names (SANDBOX_MARKERS); a marker no chunk carries fails too.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { isEntryPoint } from './entry-point.mjs'

/** Property names of the `cn` engine's tables; they survive minification. */
const MARKERS = ['orderSensitiveModifiers', 'postfixLookupGroups']

/** A string three.js keeps through minification (a class name it registers). */
const THREE_MARKERS = ['WebGLRenderer']

/**
 * Strings that only the full changelog and the full spine dictionary carry,
 * and that survive minification: the changelog file's own intro line, and a
 * line of the tour's copy. Their presence means one of them is in the entry (#977).
 */
export const ENTRY_MARKERS = [
  'The public changelog, shown on /stats.',
  'Same read as the stop above; Try again is there.',
]

/**
 * Source files (relative to `frontend/`) the entry must not reach through
 * static imports (#977). The test walks the import graph from `main.jsx`.
 */
export const ENTRY_FORBIDDEN_SOURCES = [
  'changelog.md',
  'src/components/PosterCard.jsx',
  'src/components/comicClasses.js',
  'src/components/shelfClasses.js',
  'src/content/changelog.js',
  'src/content/spine.js',
  'src/lib/shelf.js',
]

/**
 * Strings the query client keeps through minification (#1075), checked in the
 * 5.108.7 builds: react-query's error when a hook runs outside the provider,
 * and a network mode literal in query-core's `QueryClient` class, so a bare
 * `new QueryClient()` with no hook is caught too. A chunk that carries either
 * carries the query client.
 */
export const QUERY_MARKERS = ['No QueryClient set', 'offlineFirst']

/**
 * What the admin query chunk(s) may weigh together, gzip level 9 (#1076):
 * Joey's budget for @tanstack/react-query on the admin pages (spike measured
 * 11.9 KB; the built chunk is smaller). The public pages get none of it.
 */
export const ADMIN_QUERY_GZIP_BUDGET = 12 * 1024

/** The entry script's path in a built index.html, or null. */
export function entryChunkPath(html) {
  const m = html.match(/<script[^>]*\bsrc="(\/assets\/index-[\w-]+\.js)"/)
  return m ? m[1] : null
}

/** The markers found in a chunk's text. */
export function findMarkers(text) {
  return MARKERS.filter((marker) => text.includes(marker))
}

/** The changelog and spine markers found in a chunk's text (#977). */
export function findEntryMarkers(text) {
  return ENTRY_MARKERS.filter((marker) => text.includes(marker))
}

/** The three.js markers found in a chunk's text. */
export function findThreeMarkers(text) {
  return THREE_MARKERS.filter((marker) => text.includes(marker))
}

/**
 * Piece names only content/closet-sandbox.json carries (#1299), and that
 * survive minification: the closet sandbox's recorded answers (about 140 KB)
 * belong to its lazy chunk alone. A renamed piece fails the guard rather than
 * blinding it.
 */
export const SANDBOX_MARKERS = [
  'Comet tee',
  'Merino turtleneck',
  'Wide wool trousers',
]

/**
 * The problems with where the sandbox answers were built (#1299): the entry
 * chunk or another public route chunk carrying a marker, itself or through a
 * static import, or a marker no chunk carries (a blind guard). `files` are the built chunk names,
 * `read(file)` a chunk's text (null when absent). Empty when all is well.
 */
export function sandboxProblems(entry, files, read) {
  const problems = markerLeaks(entry, read, SANDBOX_MARKERS).map(
    ({ marker, file }) =>
      `the entry chunk carries the closet sandbox answers ("${marker}" in ${file}): only the lazy ClosetSandbox page may import content/closet-sandbox.json (#1299)`,
  )
  for (const file of files) {
    const name = chunkName(file)
    if (name === 'ClosetSandbox' || !PUBLIC_CHUNKS.includes(name)) continue
    // The entry's own leak is reported above, once.
    const leak = markerLeaks(file, read, SANDBOX_MARKERS).find(
      (l) => l.file !== entry,
    )
    if (leak)
      problems.push(
        `${file} carries the closet sandbox answers ("${leak.marker}" in ${leak.file}): only the ClosetSandbox chunk may (#1299)`,
      )
  }
  for (const marker of SANDBOX_MARKERS)
    if (!files.some((file) => read(file)?.includes(marker)))
      problems.push(
        `no chunk carries "${marker}": the closet sandbox guard is blind. Check SANDBOX_MARKERS against content/closet-sandbox.json (#1299)`,
      )
  return problems
}

/**
 * Public route chunks, by the name Vite gives them (`Item-<hash>.js`): every
 * lazy page in App.jsx that is not an admin page (#877). The test reads
 * App.jsx and fails when a lazy public page is missing here.
 */
export const PUBLIC_CHUNKS = [
  'ClosetSandbox',
  'ComicIssue',
  'ComicVolume',
  'Comics',
  'Daily',
  'Games',
  'HowItWorks',
  'IntakeDemo',
  'Item',
  'Kitchen',
  'KitchenRecipe',
  'Lists',
  'MonthInReview',
  'Next',
  'Now',
  'Shelf3D',
  'ShelfList',
  'Stats',
  'TasteMatch',
  'Watched',
  'WatchedQueue',
  'YearInReview',
]

/**
 * Public pages App.jsx imports eagerly. They have no chunk of their own, they
 * live in the entry chunk, so the entry chunk is checked for admin class
 * modules too. The test keeps this list in step with App.jsx.
 */
export const EAGER_PAGES = ['About', 'Colophon', 'Home', 'NotFound', 'Projects']

/**
 * Admin-only class modules no public route chunk may load. A module a public
 * page needs belongs in a public one (`sharedClasses.js`, `comicClasses.js`,
 * `detailClasses.js`, ...); `wrapUpClasses.js` is shared with Next, so it is
 * not listed.
 */
export const ADMIN_CLASS_CHUNKS = [
  'addClasses',
  'adminDataClasses',
  'adminFormClasses',
  'adminHomeClasses',
  'adminPageClasses',
  'adminShelfClasses',
  'adminShellClasses',
  'closetClasses',
  'closetReviewClasses',
  'comicAdminClasses',
  'intakeClasses',
  'intakeFormClasses',
  'playNextClasses',
  'watchDiscClasses',
  'watchLogClasses',
  'watchRateClasses',
]

/** Known leaks, `{ chunk: [admin chunk, ...] }`, each with its issue. Empty since #729. */
const EXCEPTIONS = {}

/**
 * The files a chunk imports statically (`import"./x.js"`, `from"./x.js"`).
 * Dynamic `import("./x.js")` does not count: it loads on demand.
 */
export function staticImports(text) {
  const found = new Set()
  for (const m of text.matchAll(
    /(?:\bimport|\bfrom)\s*["']\.\/([^"']+\.js)["']/g,
  ))
    found.add(m[1])
  return [...found]
}

/** The chunk name of a built file: `adminDataClasses-uS00il6X.js` -> `adminDataClasses`. */
export function chunkName(file) {
  return file.replace(/\.js$/, '').replace(/-[\w-]{8}$/, '')
}

/**
 * The admin class chunks a chunk loads, following static imports through
 * other chunks. `read(file)` returns a chunk's text, or null when absent.
 * Returns `[{ admin, via }]`, `via` being the importing file's name.
 */
export function adminLeaks(file, read, admin = ADMIN_CLASS_CHUNKS) {
  const leaks = []
  const seen = new Set([file])
  const queue = [file]
  while (queue.length > 0) {
    const current = queue.shift()
    const text = read(current)
    if (text == null) continue
    for (const dep of staticImports(text)) {
      const name = chunkName(dep)
      if (admin.includes(name)) {
        leaks.push({ admin: name, via: chunkName(current) })
        continue
      }
      if (!seen.has(dep)) {
        seen.add(dep)
        queue.push(dep)
      }
    }
  }
  return leaks
}

/**
 * The markers a chunk carries, itself or through the chunks it imports
 * statically (#1075). Returns `[{ marker, chunk, file }]`, `chunk` being the
 * name of the chunk that holds the marker and `file` its file (Rollup gives
 * several chunks the name `index`, so a name does not identify one).
 */
export function markerLeaks(file, read, markers = QUERY_MARKERS) {
  const leaks = []
  const seen = new Set([file])
  const queue = [file]
  while (queue.length > 0) {
    const current = queue.shift()
    const text = read(current)
    if (text == null) continue
    for (const marker of markers)
      if (text.includes(marker))
        leaks.push({ marker, chunk: chunkName(current), file: current })
    for (const dep of staticImports(text)) {
      if (!seen.has(dep)) {
        seen.add(dep)
        queue.push(dep)
      }
    }
  }
  return leaks
}

/**
 * The chunks that carry a query marker, with their sizes (#1076). `files`
 * are the built chunk names, `read(file)` a chunk's text (null when absent).
 * Returns `[{ file, raw, gzip }]` in `files` order; `raw` is bytes, `gzip` is
 * level 9.
 */
export function queryChunkSizes(files, read, markers = QUERY_MARKERS) {
  const sizes = []
  for (const file of files) {
    const text = read(file)
    if (text == null || !markers.some((marker) => text.includes(marker)))
      continue
    sizes.push({
      file,
      raw: Buffer.byteLength(text),
      gzip: gzipSync(text, { level: 9 }).length,
    })
  }
  return sizes
}

/**
 * The problems with the query chunks' sizes: none found (a blind guard), or
 * a total gzip over the budget. Empty when all is well.
 */
export function queryBudgetProblems(sizes, budget = ADMIN_QUERY_GZIP_BUDGET) {
  if (sizes.length === 0)
    return [
      `no chunk carries the query client markers (${QUERY_MARKERS.join(', ')}): the size guard is blind. Check QUERY_MARKERS against the built library, or that the admin pages still load it (#1076)`,
    ]
  const total = sizes.reduce((sum, { gzip }) => sum + gzip, 0)
  if (total > budget)
    return [
      `the admin query chunk(s) gzip to ${total} bytes, over the ${budget} budget (#1076): ${sizes.map((s) => `${s.file} ${s.raw} raw / ${s.gzip} gzip`).join(', ')}`,
    ]
  return []
}

function checkQueryBudget(dist) {
  const assets = join(dist, 'assets')
  const files = readdirSync(assets).filter((f) => f.endsWith('.js'))
  const sizes = queryChunkSizes(files, (f) =>
    readFileSync(join(assets, f), 'utf8'),
  )
  const problems = queryBudgetProblems(sizes)
  if (problems.length > 0) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
  const gzip = sizes.reduce((sum, s) => sum + s.gzip, 0)
  console.log(
    `admin query chunk: ${sizes.map((s) => `${s.file} ${s.raw} raw / ${s.gzip} gzip`).join(', ')} (budget ${ADMIN_QUERY_GZIP_BUDGET} gzip, ${ADMIN_QUERY_GZIP_BUDGET - gzip} to spare)`,
  )
}

function checkSandbox(dist, entryPath) {
  const assets = join(dist, 'assets')
  const files = readdirSync(assets).filter((f) => f.endsWith('.js'))
  const read = (f) =>
    existsSync(join(assets, f)) ? readFileSync(join(assets, f), 'utf8') : null
  const problems = sandboxProblems(
    entryPath.replace(/^\/assets\//, ''),
    files,
    read,
  )
  if (problems.length > 0) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
  console.log('closet sandbox answers: in no other public chunk')
}

function checkPublicChunks(dist, entryPath) {
  const assets = join(dist, 'assets')
  const files = readdirSync(assets).filter((f) => f.endsWith('.js'))
  const read = (f) =>
    existsSync(join(assets, f)) ? readFileSync(join(assets, f), 'utf8') : null
  const problems = []
  const entry = entryPath.replace(/^\/assets\//, '')
  const queryLeak = (file, label) => {
    for (const { chunk, file: holder } of markerLeaks(file, read)) {
      // Every route chunk imports the entry; an entry leak is reported once.
      // Compared by file: other chunks are named `index` too.
      if (file !== entry && holder === entry) continue
      const line = `${label} loads the query client (in ${chunk}); keep @tanstack/react-query and lib/adminQueries.js behind the admin pages (#1075)`
      if (!problems.includes(line)) problems.push(line)
    }
  }
  queryLeak(entry, `${entry} (the eager pages)`)
  for (const { admin, via } of adminLeaks(entry, read)) {
    const line = `${entry} loads ${admin} (via ${via}); the eager pages (${EAGER_PAGES.join(', ')}) are in it`
    if (!problems.includes(line)) problems.push(line)
  }
  for (const name of PUBLIC_CHUNKS) {
    const file = files.find((f) => chunkName(f) === name)
    if (!file) {
      console.log(`${name}: no chunk of its own (bundled elsewhere), skipped`)
      continue
    }
    queryLeak(file, file)
    const allowed = EXCEPTIONS[name] ?? []
    for (const { admin, via } of adminLeaks(file, read)) {
      if (allowed.includes(admin)) continue
      const line = `${file} loads ${admin} (via ${via})`
      if (!problems.includes(line)) problems.push(line)
    }
  }
  if (problems.length > 0) {
    console.error(
      `A public route chunk or the entry chunk imports an admin class module (#727) or the query client (#1075):\n  ${problems.join('\n  ')}\nSplit the admin parts out of the public component. A known admin class leak can be listed in EXCEPTIONS with its issue; the query client has no exceptions.`,
    )
    process.exit(1)
  }
  console.log(`public chunks: no admin class imports, no query client`)
}

function main(dist) {
  const html = readFileSync(join(dist, 'index.html'), 'utf8')
  const path = entryChunkPath(html)
  if (!path) throw new Error(`no entry script in ${dist}/index.html`)
  const text = readFileSync(join(dist, path), 'utf8')
  const found = findMarkers(text)
  const three = findThreeMarkers(text)
  if (found.length > 0) {
    console.error(
      `${path} contains tailwind-merge (${found.join(', ')}): an eager file imports cn. See frontend/CLAUDE.md, "cx".`,
    )
  }
  if (three.length > 0) {
    console.error(
      `${path} contains three.js (${three.join(', ')}): an eager file imports three or @react-three. Keep them behind the lazy Shelf3D page boundary (pages/Shelf3D.jsx).`,
    )
  }
  const content = findEntryMarkers(text)
  if (content.length > 0) {
    console.error(
      `${path} contains the changelog or the full spine copy (${content.join(' | ')}): an eager file imports content/changelog.js or content/spine.js. Use lib/lastShipped.js and content/spineMeta.js (#977).`,
    )
  }
  if (found.length > 0 || three.length > 0 || content.length > 0)
    process.exit(1)
  console.log(
    `${path}: no tailwind-merge, no three.js, no changelog, no full spine copy`,
  )
  checkPublicChunks(dist, path)
  checkSandbox(dist, path)
  checkQueryBudget(dist)
}

if (isEntryPoint(import.meta.url)) {
  main(process.argv[2] ?? 'dist')
}
