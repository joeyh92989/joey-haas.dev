import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isEntryPoint } from './entry-point.mjs'

describe('isEntryPoint', () => {
  let dir
  let argv1
  let script
  beforeEach(() => {
    argv1 = process.argv[1]
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entry-point-'))
    script = path.join(dir, 'script.mjs')
    fs.writeFileSync(script, '')
  })
  afterEach(() => {
    process.argv[1] = argv1
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('is true for the file node was started with', () => {
    process.argv[1] = script
    expect(isEntryPoint(pathToFileURL(script).href)).toBe(true)
  })

  it('is true when started through a symlink', () => {
    const link = path.join(dir, 'link.mjs')
    fs.symlinkSync(script, link)
    process.argv[1] = link
    expect(isEntryPoint(pathToFileURL(script).href)).toBe(true)
  })

  it('is false for a module that was only imported', () => {
    const other = path.join(dir, 'other.mjs')
    fs.writeFileSync(other, '')
    process.argv[1] = other
    expect(isEntryPoint(pathToFileURL(script).href)).toBe(false)
  })

  it('is false when there is no started file', () => {
    process.argv[1] = undefined
    expect(isEntryPoint(pathToFileURL(script).href)).toBe(false)
  })
})
