// @vitest-environment node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ADMIN_CLASS_CHUNKS,
  EAGER_PAGES,
  PUBLIC_CHUNKS,
  adminLeaks,
  chunkName,
  entryChunkPath,
  findMarkers,
  findThreeMarkers,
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
      (name) => !name.startsWith('Admin') && name !== 'PlayNext',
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

  it('lists every admin-only class module that exists (#877)', () => {
    const modules = readdirSync(new URL('../src/components', import.meta.url))
    for (const name of ADMIN_CLASS_CHUNKS)
      expect(modules).toContain(`${name}.js`)
    for (const name of [
      'adminPageClasses',
      'adminFormClasses',
      'comicAdminClasses',
    ])
      expect(ADMIN_CLASS_CHUNKS).toContain(name)
  })

  /**
   * The admin class modules a source file reaches through static imports.
   * The built-chunk check cannot see an eager page's leak: Rollup puts a module
   * the entry and a lazy page both import into the entry chunk itself, so no
   * chunk of that module's name exists to find. The source graph can.
   */
  function sourceLeaks(root) {
    const src = fileURLToPath(new URL('../src', import.meta.url))
    const found = []
    const seen = new Set([root])
    const queue = [root]
    while (queue.length > 0) {
      const file = queue.shift()
      const text = readFileSync(join(src, file), 'utf8')
      for (const m of text.matchAll(
        /(?:\bimport|\bfrom)\s*['"](\.[^'"]+)['"]/g,
      )) {
        const rel = normalize(join(dirname(file), m[1]))
        const abs = join(src, rel)
        if (!existsSync(abs) || statSync(abs).isDirectory()) continue
        const name = rel.replace(/^.*\//, '').replace(/\.jsx?$/, '')
        if (ADMIN_CLASS_CHUNKS.includes(name)) found.push(`${rel} <- ${file}`)
        else if (/\.jsx?$/.test(rel) && !seen.has(rel)) {
          seen.add(rel)
          queue.push(rel)
        }
      }
    }
    return found
  }

  it('reaches no admin class module from App.jsx, its eager pages or a public page (#877)', () => {
    const roots = [
      'App.jsx',
      ...EAGER_PAGES.map((name) => `pages/${name}.jsx`),
      ...PUBLIC_CHUNKS.map((name) => `pages/${name}.jsx`),
    ]
    const leaks = roots.flatMap((root) => sourceLeaks(root))
    expect([...new Set(leaks)]).toEqual([])
  })
})
