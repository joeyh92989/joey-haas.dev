// @vitest-environment node
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isEntryPoint } from './entry-point.mjs'

describe('isEntryPoint', () => {
  let dir
  let script
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entry-point-'))
    script = path.join(dir, 'script.mjs')
    fs.writeFileSync(script, '')
  })
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('is true for the file node was started with', () => {
    expect(isEntryPoint(pathToFileURL(script).href, script)).toBe(true)
  })

  it('is true when started through a symlink', () => {
    const link = path.join(dir, 'link.mjs')
    fs.symlinkSync(script, link)
    expect(isEntryPoint(pathToFileURL(script).href, link)).toBe(true)
  })

  it('is false for a module that was only imported', () => {
    const other = path.join(dir, 'other.mjs')
    fs.writeFileSync(other, '')
    expect(isEntryPoint(pathToFileURL(script).href, other)).toBe(false)
  })

  it('is false when there is no started file, or it is gone', () => {
    expect(isEntryPoint(pathToFileURL(script).href, undefined)).toBe(false)
    expect(
      isEntryPoint(pathToFileURL(script).href, path.join(dir, 'gone.mjs')),
    ).toBe(false)
  })

  it('reads node’s started file by default: true when run, false when imported', () => {
    const helper = new URL('./entry-point.mjs', import.meta.url).href
    fs.writeFileSync(
      script,
      `import { isEntryPoint } from ${JSON.stringify(helper)}\nconsole.log(isEntryPoint(import.meta.url))\n`,
    )
    const run = (args) =>
      execFileSync(process.execPath, args, {
        encoding: 'utf8',
        timeout: 20000,
      }).trim()
    expect(run([script])).toBe('true')
    expect(
      run([
        '--input-type=module',
        '-e',
        `await import(${JSON.stringify(pathToFileURL(script).href)})`,
      ]),
    ).toBe('false')
  })
})
