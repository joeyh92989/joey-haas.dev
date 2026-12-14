// @vitest-environment node
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { lastShipped } from './last-shipped.mjs'

function changelog(text) {
  const dir = mkdtempSync(join(tmpdir(), 'last-shipped-'))
  const file = join(dir, 'changelog.md')
  writeFileSync(file, text)
  return file
}

describe('lastShipped', () => {
  it('is the newest date whatever the file order', () => {
    const file = changelog(
      '# Changes\n\n## 2026-10-02\n\n- One.\n\n## 2026-11-05\n\n- Two.\n',
    )
    expect(lastShipped(file)).toBe('2026-11-05')
  })

  it('is null when the file has no entry', () => {
    expect(lastShipped(changelog('# Changes\n\nNothing yet.\n'))).toBeNull()
  })

  it('is null when the file is missing', () => {
    expect(lastShipped(join(tmpdir(), 'no-such-changelog.md'))).toBeNull()
  })
})
