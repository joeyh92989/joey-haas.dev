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
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Property names of the `cn` engine's tables; they survive minification. */
export const MARKERS = ['orderSensitiveModifiers', 'postfixLookupGroups']

/** A string three.js keeps through minification (a class name it registers). */
export const THREE_MARKERS = ['WebGLRenderer']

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
  'src/components/shelf-classes.js',
  'src/content/changelog.js',
  'src/content/spine.js',
  'src/lib/shelf.js',
]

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
 * Public route chunks, by the name Vite gives them (`Item-<hash>.js`): every
 * lazy page in App.jsx that is not an admin page (#877). The test reads
 * App.jsx and fails when a lazy public page is missing here.
 */
export const PUBLIC_CHUNKS = [
  'ComicIssue',
  'ComicVolume',
  'Comics',
  'Daily',
  'Games',
  'HowItWorks',
  'IntakeDemo',
  'Item',
  'Lists',
  'MonthInReview',
  'Next',
  'Now',
  'Shelf3D',
  'ShelfList',
  'Stats',
  'TasteMatch',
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
 * `detail-classes.js`, ...); `wrapUpClasses.js` is shared with Next, so it is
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
  'siteAdminClasses',
]

/** Known leaks, `{ chunk: [admin chunk, ...] }`, each with its issue. Empty since #729. */
export const EXCEPTIONS = {}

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

function checkPublicChunks(dist, entryPath) {
  const assets = join(dist, 'assets')
  const files = readdirSync(assets).filter((f) => f.endsWith('.js'))
  const read = (f) =>
    existsSync(join(assets, f)) ? readFileSync(join(assets, f), 'utf8') : null
  const problems = []
  const entry = entryPath.replace(/^\/assets\//, '')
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
    const allowed = EXCEPTIONS[name] ?? []
    for (const { admin, via } of adminLeaks(file, read)) {
      if (allowed.includes(admin)) continue
      const line = `${file} loads ${admin} (via ${via})`
      if (!problems.includes(line)) problems.push(line)
    }
  }
  if (problems.length > 0) {
    console.error(
      `A public route chunk or the entry chunk imports an admin class module (#727):\n  ${problems.join('\n  ')}\nSplit the admin parts out of the public component, or list a known leak in EXCEPTIONS with its issue.`,
    )
    process.exit(1)
  }
  console.log(`public chunks: no admin class imports`)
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
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv[2] ?? 'dist')
}
