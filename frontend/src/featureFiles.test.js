// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { featureAdminFiles, featureFiles } from './featureFiles.js'

let dir
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

function tree(files) {
  dir = mkdtempSync(join(tmpdir(), 'features-'))
  for (const f of files) {
    mkdirSync(join(dir, f, '..'), { recursive: true })
    writeFileSync(join(dir, f), '')
  }
  return dir
}

describe('featureAdminFiles', () => {
  it('is empty when there is no features folder', () => {
    expect(featureAdminFiles(tree(['pages/About.jsx']))).toEqual([])
    expect(featureFiles(dir)).toEqual([])
  })

  it('lists admin jsx at any depth and misfiled Admin* files, and nothing public, test or non-jsx', () => {
    const src = tree([
      'features/shelf/admin/ItemForm.jsx',
      'features/shelf/admin/form/Relink.jsx',
      'features/shelf/admin/ItemForm.test.jsx',
      'features/shelf/admin/diff.js',
      'features/shelf/Cover.jsx',
      'features/closet/admin/Laundry.jsx',
      'features/closet/AdminMisfiled.jsx',
      'features/admin/Cover.jsx',
    ])
    expect(featureAdminFiles(src)).toEqual([
      'features/closet/AdminMisfiled.jsx',
      'features/closet/admin/Laundry.jsx',
      'features/shelf/admin/ItemForm.jsx',
      'features/shelf/admin/form/Relink.jsx',
    ])
    expect(featureFiles(src)).toContain('features/shelf/Cover.jsx')
    expect(featureFiles(src)).not.toContain('features/shelf/admin/diff.js')
  })
})
