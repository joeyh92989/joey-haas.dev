// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

/**
 * The build scripts run in plain Node, not through Vite: anything they import
 * from src/ (adminAreas.js, snapshotSchema.js, the content modules) must
 * load there, with no JSX, `@/` alias or import.meta.glob. Vitest would hide
 * such an import, so each is loaded in a child node process.
 */
// Every importable script that loads src/ modules or the entry guard. The
// build's own steps (prerender.mjs, generate-rss.mjs) run on import, so the
// build itself is their check.
const SCRIPTS = [
  './prerender-lib.mjs',
  './fetch-snapshot.mjs',
  './build-search-index.mjs',
  './check-entry-chunk.mjs',
  './doctor.mjs',
  './sync-print-tokens.mjs',
]

describe('build scripts in plain Node', () => {
  it.each(SCRIPTS)('%s loads without Vite', (file) => {
    const url = new URL(file, import.meta.url).href
    const out = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `await import(${JSON.stringify(url)}); console.log('ok')`,
      ],
      { encoding: 'utf8', timeout: 20000 },
    )
    expect(out.trim()).toBe('ok')
  })
})
