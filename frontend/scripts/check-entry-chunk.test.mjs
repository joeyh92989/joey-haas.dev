// @vitest-environment node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { gzipSync } from 'node:zlib'
import {
  ADMIN_CLASS_CHUNKS,
  ADMIN_QUERY_GZIP_BUDGET,
  EAGER_PAGES,
  PUBLIC_CHUNKS,
  QUERY_MARKERS,
  adminLeaks,
  chunkName,
  entryChunkPath,
  ENTRY_FORBIDDEN_SOURCES,
  ENTRY_MARKERS,
  findEntryMarkers,
  findMarkers,
  findThreeMarkers,
  markerLeaks,
  queryBudgetProblems,
  queryChunkSizes,
  SANDBOX_MARKERS,
  sandboxProblems,
  staticImports,
} from './check-entry-chunk.mjs'

describe('check-entry-chunk', () => {
  it('finds the entry script in a built index.html', () => {
    expect(
      entryChunkPath(
        '<script type="module" crossorigin src="/assets/index-AbC_12-x.js"></script>',
      ),
    ).toBe('/assets/index-AbC_12-x.js')
    expect(
      entryChunkPath('<script src="/assets/other.js"></script>'),
    ).toBeNull()
  })

  it('flags a chunk that carries the tailwind-merge tables', () => {
    expect(findMarkers('const t={orderSensitiveModifiers:[]}')).toEqual([
      'orderSensitiveModifiers',
    ])
    expect(findMarkers('const x = 1')).toEqual([])
  })

  it('lists static imports and ignores dynamic ones', () => {
    const text =
      'import"./a-AAAAAAAA.js";import{x}from"./b-BBBBBBBB.js";const l=()=>import("./c-CCCCCCCC.js")'
    expect(staticImports(text)).toEqual(['a-AAAAAAAA.js', 'b-BBBBBBBB.js'])
  })

  it('names a chunk without its hash', () => {
    expect(chunkName('adminDataClasses-uS00il6X.js')).toBe('adminDataClasses')
    expect(chunkName('Item-aMcNrLba.js')).toBe('Item')
  })

  it('finds an admin class chunk, direct or through another chunk', () => {
    const files = {
      'Item-aaaaaaaa.js':
        'import"./Table-bbbbbbbb.js";import"./ok-cccccccc.js"',
      'Table-bbbbbbbb.js': 'import"./adminDataClasses-dddddddd.js"',
      'ok-cccccccc.js': 'export{}',
    }
    const read = (f) => files[f] ?? null
    expect(adminLeaks('Item-aaaaaaaa.js', read)).toEqual([
      { admin: 'adminDataClasses', via: 'Table' },
    ])
    expect(adminLeaks('ok-cccccccc.js', read)).toEqual([])
  })

  it('does not loop on a cycle', () => {
    const files = {
      'a-aaaaaaaa.js': 'import"./b-bbbbbbbb.js"',
      'b-bbbbbbbb.js': 'import"./a-aaaaaaaa.js"',
    }
    expect(adminLeaks('a-aaaaaaaa.js', (f) => files[f] ?? null)).toEqual([])
  })

  it('finds the query-client marker in a chunk, direct or through another chunk (#1075)', () => {
    const files = {
      'Item-aaaaaaaa.js':
        'import"./Table-bbbbbbbb.js";import("./lazy-dddddddd.js")',
      'Table-bbbbbbbb.js': `x="${QUERY_MARKERS[0]}, use QueryClientProvider"`,
      'lazy-dddddddd.js': `x="${QUERY_MARKERS[0]}"`,
      'ok-cccccccc.js': 'import"./ok-cccccccc.js"',
    }
    const read = (f) => files[f] ?? null
    expect(markerLeaks('Item-aaaaaaaa.js', read)).toEqual([
      { marker: QUERY_MARKERS[0], chunk: 'Table', file: 'Table-bbbbbbbb.js' },
    ])
    expect(markerLeaks('Table-bbbbbbbb.js', read)).toEqual([
      { marker: QUERY_MARKERS[0], chunk: 'Table', file: 'Table-bbbbbbbb.js' },
    ])
    expect(markerLeaks('ok-cccccccc.js', read)).toEqual([])
  })

  it('tells two chunks named index apart by file (#1075)', () => {
    // The entry is index-*, and a vendor chunk built from a package's
    // index.js is index-* too; a leak in the second is not the entry's.
    const files = {
      'Item-aaaaaaaa.js':
        'import"./index-entry000.js";import"./index-vendor00.js"',
      'index-entry000.js': 'export{}',
      'index-vendor00.js': `x="${QUERY_MARKERS[1]}"`,
    }
    expect(markerLeaks('Item-aaaaaaaa.js', (f) => files[f] ?? null)).toEqual([
      { marker: QUERY_MARKERS[1], chunk: 'index', file: 'index-vendor00.js' },
    ])
  })

  it('sizes the chunks that carry a query marker, in raw and gzip bytes (#1076)', () => {
    const lib = `x="${QUERY_MARKERS[0]}";${'abcdefgh'.repeat(500)}`
    const files = { 'AdminQueryRoot-aaaaaaaa.js': lib, 'Item-bbbbbbbb.js': 'x' }
    const sizes = queryChunkSizes(
      ['AdminQueryRoot-aaaaaaaa.js', 'Item-bbbbbbbb.js', 'gone-cccccccc.js'],
      (f) => files[f] ?? null,
    )
    expect(sizes).toEqual([
      {
        file: 'AdminQueryRoot-aaaaaaaa.js',
        raw: Buffer.byteLength(lib),
        gzip: gzipSync(lib, { level: 9 }).length,
      },
    ])
  })

  it('passes a query chunk inside the budget and fails one over it (#1076)', () => {
    const at = (gzip) => [{ file: 'q-aaaaaaaa.js', raw: gzip * 3, gzip }]
    expect(ADMIN_QUERY_GZIP_BUDGET).toBe(12 * 1024)
    expect(queryBudgetProblems(at(ADMIN_QUERY_GZIP_BUDGET))).toEqual([])
    const over = queryBudgetProblems(at(ADMIN_QUERY_GZIP_BUDGET + 1))
    expect(over).toHaveLength(1)
    expect(over[0]).toContain('q-aaaaaaaa.js')
    expect(over[0]).toContain(`${ADMIN_QUERY_GZIP_BUDGET + 1} gzip`)
  })

  it('adds up several query chunks against the one budget (#1076)', () => {
    const half = ADMIN_QUERY_GZIP_BUDGET / 2 + 1
    const sizes = [
      { file: 'a-aaaaaaaa.js', raw: 1, gzip: half },
      { file: 'b-bbbbbbbb.js', raw: 1, gzip: half },
    ]
    expect(queryBudgetProblems(sizes)).toHaveLength(1)
  })

  it('fails when no chunk carries the markers, rather than passing blind (#1076)', () => {
    const problems = queryBudgetProblems([])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('blind')
  })

  it('flags a chunk that carries three.js', () => {
    expect(findThreeMarkers('class x{};new WebGLRenderer({})')).toEqual([
      'WebGLRenderer',
    ])
    expect(findThreeMarkers('const x = 1')).toEqual([])
  })

  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')

  it('lists every lazy public page of App.jsx (#877)', () => {
    const lazyPages = [
      ...app.matchAll(/lazy\(\(\) =>\s*import\('\.\/pages\/(\w+)\.jsx'\)/g),
    ].map((m) => m[1])
    const publicPages = lazyPages.filter(
      (name) =>
        !name.startsWith('Admin') &&
        name !== 'PlayNext' &&
        name !== 'WatchLog' &&
        name !== 'WatchQueue' &&
        name !== 'WatchDiscs' &&
        name !== 'WatchRate',
    )
    expect(publicPages.length).toBeGreaterThan(10)
    expect(PUBLIC_CHUNKS).toEqual(expect.arrayContaining(publicPages))
  })

  it('lists every eager page of App.jsx (#877)', () => {
    const eager = [
      ...app.matchAll(/^import \w+ from '\.\/pages\/(\w+)\.jsx'/gm),
    ].map((m) => m[1])
    expect([...EAGER_PAGES].sort()).toEqual(eager.sort())
  })

  /** Class modules a public page may load; every other one must be in ADMIN_CLASS_CHUNKS. */
  const PUBLIC_CLASS_MODULES = [
    'aboutClasses',
    'archClasses',
    'cardClasses',
    'chipClasses',
    'comicClasses',
    'dailyClasses',
    'detailClasses',
    'fieldClasses',
    'intakeDemoClasses',
    'kitchenClasses',
    'overviewClasses',
    'proseClasses',
    'sandboxClasses',
    'sharedClasses',
    'shelfClasses',
    'shelfListClasses',
    'tabsClasses',
    'tasteMatchClasses',
    'tonightClasses',
    'tourClasses',
    'watchedClasses',
    'watchedQueueClasses',
    'wrapUpClasses',
  ]

  it('sorts every class module into admin-only or public (#877)', () => {
    const dir = (sub) =>
      readdirSync(new URL(`../src/components/${sub}`, import.meta.url))
    // #1075: a feature folder's class modules are sorted too.
    const features = fileURLToPath(new URL('../src/features', import.meta.url))
    const featureFiles = existsSync(features)
      ? readdirSync(features, { recursive: true }).map((f) =>
          String(f).replace(/^.*\//, ''),
        )
      : []
    const modules = [...dir(''), ...dir('ui'), ...featureFiles]
      .filter((f) => /Classes\.js$/.test(f))
      .map((f) => f.replace(/\.js$/, ''))
    for (const name of ADMIN_CLASS_CHUNKS) expect(modules).toContain(name)
    const unsorted = modules.filter(
      (name) =>
        !ADMIN_CLASS_CHUNKS.includes(name) &&
        !PUBLIC_CLASS_MODULES.includes(name),
    )
    expect(unsorted).toEqual([])
    for (const name of [
      'adminPageClasses',
      'adminFormClasses',
      'comicAdminClasses',
    ])
      expect(ADMIN_CLASS_CHUNKS).toContain(name)
  })

  /**
   * Why a source file (relative to `src`) is admin-only, or null. A public
   * root must not reach one (#1075): `features/<area>/admin/**`, an `Admin*`
   * file filed elsewhere in `features/` (as `src/featureFiles.js` counts it),
   * and the admin query hooks are the admin half of the feature-folder tree.
   */
  function adminOnlySource(rel) {
    if (/^features\/[^/]+\/admin\//.test(rel)) return 'feature admin piece'
    if (/^features\/(?:.*\/)?Admin[^/]*\.jsx?$/.test(rel))
      return 'feature admin piece'
    if (rel === 'lib/adminQueries.js') return 'admin query hooks'
    const name = rel.replace(/^.*\//, '').replace(/\.jsx?$/, '')
    if (ADMIN_CLASS_CHUNKS.includes(name)) return 'admin class module'
    return null
  }

  it('names the admin-only sources a public page must not reach (#1075)', () => {
    expect(adminOnlySource('features/shelf/admin/ItemForm.jsx')).toBe(
      'feature admin piece',
    )
    expect(adminOnlySource('features/shelf/admin/form/diff.js')).toBe(
      'feature admin piece',
    )
    expect(adminOnlySource('lib/adminQueries.js')).toBe('admin query hooks')
    expect(adminOnlySource('components/adminFormClasses.js')).toBe(
      'admin class module',
    )
    expect(adminOnlySource('features/closet/AdminLaundry.jsx')).toBe(
      'feature admin piece',
    )
    expect(adminOnlySource('features/shelf/Cover.jsx')).toBeNull()
    expect(adminOnlySource('features/admin/Cover.jsx')).toBeNull()
    expect(adminOnlySource('pages/AdminItem.jsx')).toBeNull()
  })

  /** A bare import of the query client packages (#1075). */
  const QUERY_PACKAGE =
    /(?:\bimport|\bfrom|\bimport\()\s*['"]@tanstack\/(?:react-query|query-core)(?:\/[^'"]*)?['"]/

  it('spots an import of the query client package, static or lazy (#1075)', () => {
    expect(
      QUERY_PACKAGE.test(`import { useQuery } from '@tanstack/react-query'`),
    ).toBe(true)
    expect(QUERY_PACKAGE.test(`import("@tanstack/react-query")`)).toBe(true)
    expect(QUERY_PACKAGE.test(`from '@tanstack/query-core'`)).toBe(true)
    expect(QUERY_PACKAGE.test(`from '@tanstack/react-query-devtools'`)).toBe(
      false,
    )
    expect(QUERY_PACKAGE.test(`from '@/lib/api.js'`)).toBe(false)
  })

  /**
   * The admin-only sources (and query client imports) a source file reaches.
   * The built-chunk check cannot see an eager page's leak: Rollup puts a module
   * the entry and a lazy page both import into the entry chunk itself, so no
   * chunk of that module's name exists to find. The source graph can.
   */
  function sourceLeaks(root, why_ = adminOnlySource) {
    const src = fileURLToPath(new URL('../src', import.meta.url))
    const resolve = (from, specWithQuery) => {
      const spec = specWithQuery.replace(/\?.*$/, '')
      const base = spec.startsWith('@/')
        ? spec.slice(2)
        : normalize(join(dirname(from), spec))
      for (const rel of [
        base,
        `${base}.js`,
        `${base}.jsx`,
        `${base}/index.js`,
        `${base}/index.jsx`,
      ]) {
        const abs = join(src, rel)
        if (existsSync(abs) && !statSync(abs).isDirectory()) return rel
      }
      throw new Error(`${from}: cannot resolve ${spec}`)
    }
    const found = []
    const seen = new Set([root])
    const queue = [root]
    while (queue.length > 0) {
      const file = queue.shift()
      const text = readFileSync(join(src, file), 'utf8')
      const specs = [
        ...text.matchAll(/(?:\bimport|\bfrom)\s*['"]((?:\.|@\/)[^'"]+)['"]/g),
      ].map((m) => m[1])
      // A lazy chunk a public file loads (SearchDialog from RootLayout) ships
      // to visitors too. App.jsx's own lazy imports are the pages: the public
      // ones are roots of their own, the admin ones are not public.
      if (file !== 'App.jsx')
        for (const m of text.matchAll(
          /\bimport\(\s*['"]((?:\.|@\/)[^'"]+)['"]\s*\)/g,
        ))
          specs.push(m[1])
      if (QUERY_PACKAGE.test(text))
        found.push(`@tanstack query client package <- ${file}`)
      for (const spec of specs) {
        const rel = resolve(file, spec)
        const why = why_(rel)
        if (why) found.push(`${rel} (${why}) <- ${file}`)
        else if (/\.jsx?$/.test(rel) && !seen.has(rel)) {
          seen.add(rel)
          queue.push(rel)
        }
      }
    }
    return found
  }

  it('reaches no admin-only source or query client from App.jsx, its eager pages or a public page (#877, #1075)', () => {
    const roots = [
      'App.jsx',
      ...EAGER_PAGES.map((name) => `pages/${name}.jsx`),
      ...PUBLIC_CHUNKS.map((name) => `pages/${name}.jsx`),
    ]
    const leaks = roots.flatMap((root) => sourceLeaks(root))
    expect([...new Set(leaks)]).toEqual([])
  })

  /** Why the public closet sandbox must not reach a source file, or null (#1299). */
  function sandboxForbidden(rel) {
    if (rel === 'lib/api.js') return 'API client'
    if (/^lib\/closet[^/]*\.js$/.test(rel)) return 'signed-in closet code'
    if (rel === 'content/adminCopy.js') return 'admin copy'
    return adminOnlySource(rel)
  }

  const answers = (rel) =>
    rel === 'content/closet-sandbox.json' ? 'sandbox answers' : null

  it('names the sources the closet sandbox must not reach (#1299)', () => {
    expect(sandboxForbidden('lib/api.js')).toBe('API client')
    expect(sandboxForbidden('lib/closet.js')).toBe('signed-in closet code')
    expect(sandboxForbidden('lib/closetTrips.js')).toBe('signed-in closet code')
    expect(sandboxForbidden('content/adminCopy.js')).toBe('admin copy')
    expect(sandboxForbidden('components/closetClasses.js')).toBe(
      'admin class module',
    )
    expect(sandboxForbidden('lib/sandbox.js')).toBeNull()
    expect(sandboxForbidden('content/closetSandbox.js')).toBeNull()
  })

  it('keeps the closet sandbox away from the API, the closet code and the admin half (#1299)', () => {
    expect(sourceLeaks('pages/ClosetSandbox.jsx', sandboxForbidden)).toEqual([])
    // The walk does see the page's own answers, so it is not passing blind.
    expect(sourceLeaks('pages/ClosetSandbox.jsx', answers)).toEqual([
      'content/closet-sandbox.json (sandbox answers) <- pages/ClosetSandbox.jsx',
    ])
  })

  it('takes the shelf’s name from the slim copy, as the intake demo does (#1299)', () => {
    const fullCopy = (rel) =>
      rel === 'content/spine.js' ? 'full spine copy' : null
    expect(sourceLeaks('pages/ClosetSandbox.jsx', fullCopy)).toEqual([])
  })

  it('keeps the sandbox answers out of site search (#1299)', () => {
    expect(sourceLeaks('components/SearchDialog.jsx', answers)).toEqual([])
  })

  it('keeps each sandbox marker in the answers file and nowhere else (#1299)', () => {
    const src = fileURLToPath(new URL('../src', import.meta.url))
    const carriers = (marker) =>
      readdirSync(src, { recursive: true })
        .map(String)
        .filter((f) => /\.(jsx?|json|css)$/.test(f) && !/\.test\./.test(f))
        .filter((f) => readFileSync(join(src, f), 'utf8').includes(marker))
    expect(SANDBOX_MARKERS.length).toBeGreaterThan(1)
    for (const marker of SANDBOX_MARKERS)
      expect(carriers(marker)).toEqual(['content/closet-sandbox.json'])
  })

  it('fails when the sandbox answers reach the entry chunk, direct or through another (#1299)', () => {
    const lazy = SANDBOX_MARKERS.join(';')
    const files = {
      'index-entry000.js': 'import"./shared-bbbbbbbb.js"',
      'shared-bbbbbbbb.js': `x="${SANDBOX_MARKERS[0]}"`,
      'ClosetSandbox-aaaaaaaa.js': lazy,
    }
    const read = (f) => files[f] ?? null
    const problems = sandboxProblems(
      'index-entry000.js',
      Object.keys(files),
      read,
    )
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('shared-bbbbbbbb.js')
    expect(problems[0]).toContain(SANDBOX_MARKERS[0])
  })

  it('fails when another public chunk carries the sandbox answers (#1299)', () => {
    const files = {
      'index-entry000.js': 'export{}',
      'ClosetSandbox-aaaaaaaa.js': SANDBOX_MARKERS.join(';'),
      'Item-bbbbbbbb.js': 'import"./shared-cccccccc.js"',
      'shared-cccccccc.js': `x="${SANDBOX_MARKERS[0]}"`,
    }
    const read = (f) => files[f] ?? null
    const problems = sandboxProblems(
      'index-entry000.js',
      Object.keys(files),
      read,
    )
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('Item-bbbbbbbb.js')
    expect(problems[0]).toContain(SANDBOX_MARKERS[0])
  })

  it('passes the sandbox answers in their own chunk (#1299)', () => {
    const files = {
      'index-entry000.js': 'import("./ClosetSandbox-aaaaaaaa.js")',
      'ClosetSandbox-aaaaaaaa.js': SANDBOX_MARKERS.join(';'),
    }
    const read = (f) => files[f] ?? null
    expect(
      sandboxProblems('index-entry000.js', Object.keys(files), read),
    ).toEqual([])
  })

  it('fails when a sandbox marker is in no chunk, rather than passing blind (#1299)', () => {
    const files = {
      'index-entry000.js': 'export{}',
      'ClosetSandbox-aaaaaaaa.js': SANDBOX_MARKERS.slice(1).join(';'),
    }
    const read = (f) => files[f] ?? null
    const problems = sandboxProblems(
      'index-entry000.js',
      Object.keys(files),
      read,
    )
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('blind')
    expect(problems[0]).toContain(SANDBOX_MARKERS[0])
  })

  /**
   * Every source file the entry reaches through static imports only (a
   * dynamic `import()` is a chunk of its own). Paths are relative to
   * `frontend/`; a `?raw` import keeps its file name.
   */
  function entryGraph() {
    const root = fileURLToPath(new URL('..', import.meta.url))
    const reached = new Set()
    const queue = ['src/main.jsx']
    while (queue.length > 0) {
      const file = queue.shift()
      if (reached.has(file)) continue
      reached.add(file)
      if (!/\.jsx?$/.test(file)) continue
      const text = readFileSync(join(root, file), 'utf8')
      for (const m of text.matchAll(
        /(?:\bimport|\bfrom)\s*['"]((?:\.|@\/)[^'"]+)['"]/g,
      )) {
        const spec = m[1].replace(/\?.*$/, '')
        const base = spec.startsWith('@/')
          ? join('src', spec.slice(2))
          : normalize(join(dirname(file), spec))
        const hit = [base, `${base}.js`, `${base}.jsx`].find(
          (rel) =>
            existsSync(join(root, rel)) &&
            !statSync(join(root, rel)).isDirectory(),
        )
        if (hit) queue.push(hit)
      }
    }
    return reached
  }

  it('keeps the changelog, the full spine copy and the shelf classes out of the entry (#977)', () => {
    const reached = entryGraph()
    expect(reached).toContain('src/pages/Home.jsx')
    const leaks = ENTRY_FORBIDDEN_SOURCES.filter((f) => reached.has(f))
    expect(leaks).toEqual([])
  })

  it('keeps every entry marker in the file it guards, so a copy edit cannot blind the guard', () => {
    const read = (rel) =>
      readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
    const guarded = `${read('../changelog.md')}\n${read('../src/content/spine.js')}`
    for (const marker of ENTRY_MARKERS) expect(guarded).toContain(marker)
    // The full spine file is the only place the tour line lives.
    expect(read('../src/content/spineMeta.js')).not.toContain(ENTRY_MARKERS[1])
  })

  it('finds the changelog and spine markers in a chunk (#977)', () => {
    expect(findEntryMarkers('x')).toEqual([])
    for (const marker of ENTRY_MARKERS) {
      expect(findEntryMarkers(`a${marker}b`)).toEqual([marker])
    }
  })
})
