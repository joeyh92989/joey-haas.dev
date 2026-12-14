// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BEGIN, END, lightBody, syncedPrintCss } from './sync-print-tokens.mjs'

const read = (name) =>
  readFileSync(new URL(`../src/styles/${name}`, import.meta.url), 'utf8')
const tokens = read('tokens.css')
const print = read('print.css')

describe('sync-print-tokens (#995)', () => {
  it('print.css carries the current light tokens', async () => {
    // Fails when a light token in tokens.css changed and the script was not run.
    expect(await syncedPrintCss(tokens, print)).toBe(print)
  })

  it('notices a stale copy', async () => {
    const edited = tokens.replace('--accent: #a8321f;', '--accent: #123456;')
    expect(edited).not.toBe(tokens)
    expect(await syncedPrintCss(edited, print)).not.toBe(print)
  })

  it('copies every light declaration between the markers', () => {
    const region = print.slice(print.indexOf(BEGIN), print.indexOf(END))
    const names = [...lightBody(tokens).matchAll(/^\s*(--[\w-]+):/gm)]
    expect(names.length).toBeGreaterThan(30)
    for (const [, name] of names) expect(region).toContain(`${name}:`)
  })

  it('refuses a print.css without markers', async () => {
    await expect(syncedPrintCss(tokens, '@media print {}')).rejects.toThrow(
      /markers/,
    )
  })
})
