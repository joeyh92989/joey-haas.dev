import { describe, expect, it } from 'vitest'
import {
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
})
