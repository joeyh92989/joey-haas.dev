import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readPublished } from './markdown-lib.mjs'

let root

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'markdown-lib-'))
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

/** Writes a markdown file with frontmatter into a folder under root. */
async function write(folder, name, frontmatter, body = 'First paragraph.') {
  const dir = path.join(root, folder)
  await fs.mkdir(dir, { recursive: true })
  const yaml = Object.entries(frontmatter)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n')
  await fs.writeFile(path.join(dir, name), `---\n${yaml}\n---\n\n${body}\n`)
}

describe('readPublished', () => {
  it('reads published entries newest first and skips drafts', async () => {
    await write('notes', 'older.md', { title: 'Older', date: '2026-10-01' })
    await write('notes', 'newer.md', { title: 'Newer', date: '2026-11-01' })
    await write('notes', 'hidden.md', {
      title: 'Hidden',
      date: '2026-12-01',
      draft: true,
    })
    const entries = await readPublished(path.join(root, 'notes'))
    expect(entries.map((entry) => entry.slug)).toEqual(['newer', 'older'])
    // An unquoted YAML date comes back as the same plain string.
    expect(entries[0].date).toBe('2026-11-01')
  })

  it('reads a missing folder as empty', async () => {
    expect(await readPublished(path.join(root, 'nowhere'))).toEqual([])
  })
})

describe('readPublished reading time and updated date', () => {
  it('derives minutes from the body and reads an optional updated date', async () => {
    await write(
      'notes',
      'long.md',
      { title: 'Long', date: '2026-10-01', updated: '2026-10-05' },
      Array(500).fill('word').join(' '),
    )
    await write('notes', 'short.md', { title: 'Short', date: '2026-09-01' })
    const entries = await readPublished(path.join(root, 'notes'))
    const long = entries.find((e) => e.slug === 'long')
    const short = entries.find((e) => e.slug === 'short')
    expect(long.readingMinutes).toBe(3)
    expect(long.updated).toBe('2026-10-05')
    expect(short.readingMinutes).toBe(1)
    expect(short.updated).toBeNull()
  })
})
