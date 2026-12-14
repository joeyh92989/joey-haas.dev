// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { featureAdminFiles, featureFiles } from './featureFiles.js'

// #976: an admin error is `admin-error` + `role="alert"`, a loading or saved
// line is a `role="status"` (WCAG 4.1.3), an empty list is `EmptyState` and a
// destructive ask is `ConfirmDelete` (docs/design-system.md, One of each).
const SRC = dirname(fileURLToPath(import.meta.url))

/** The JSX opening tags with a `role="alert"` that lack `admin-error`, and
 *  the `<p>` loading or saved lines that lack a role. */
export function feedbackGaps(text) {
  const gaps = []
  for (const m of text.matchAll(/<p\b[^>]*>/g)) {
    if (/role="alert"/.test(m[0]) && !/admin-error/.test(m[0])) {
      gaps.push(`alert without admin-error: ${m[0]}`)
    }
  }
  for (const m of text.matchAll(/<p\b([^>]*)>\s*\{[^}]*(?:Loading…|WAKING)/g)) {
    if (!/role="status"/.test(m[1]))
      gaps.push(`loading without status: ${m[0]}`)
  }
  // A live region must not hold a ticking counter (announced every second).
  for (const m of text.matchAll(
    /<(\w+)\b[^>]*role="status"[^>]*>((?:(?!<\/\1>)[\s\S])*)<\/\1>/g,
  )) {
    if (/\{\s*elapsed\s*\}/.test(m[2]))
      gaps.push(`counter in live region: ${m[0].slice(0, 60)}`)
  }
  return gaps
}

const dir = join(SRC, 'pages')
const PAGES = readdirSync(dir)
  .filter((f) => /^(Admin.*|PlayNext)\.jsx$/.test(f))
  .map((f) => ({ name: f, text: readFileSync(join(dir, f), 'utf8') }))
// #1075: a piece moved out of an admin page into features/<area>/admin/ is
// held to the page's full check (alerts, loading lines, no window.confirm).
const FEATURE_ADMIN = featureAdminFiles(SRC).map((f) => ({
  name: f,
  text: readFileSync(join(SRC, f), 'utf8'),
}))

// #1030: the components the admin pages render show errors too. Every
// component (and intake/) that uses role="alert" is read; one with a reason
// to keep its own error look is listed here with that reason.
const EXEMPT_ALERTS = new Set([
  'components/AccountMenu.jsx', // uses its own admin error class (ACCT_ERROR)
  'components/RecommendGame.jsx', // the visitor's recommend form, a public page
])
const componentFiles = (sub) =>
  readdirSync(join(SRC, 'components', sub), { withFileTypes: true })
    .filter(
      (e) => e.isFile() && /\.jsx$/.test(e.name) && !/\.test\./.test(e.name),
    )
    .map((e) => join(sub, e.name))
const COMPONENTS = ['', 'intake']
  .flatMap(componentFiles)
  .map((f) => ({
    name: `components/${f}`,
    text: readFileSync(join(SRC, 'components', f), 'utf8'),
  }))
  // #1075: a component moved into features/ (outside admin/, which gets the
  // full check above) keeps the alert check.
  .concat(
    featureFiles(SRC)
      .filter((f) => !FEATURE_ADMIN.some((a) => a.name === f))
      .map((f) => ({ name: f, text: readFileSync(join(SRC, f), 'utf8') })),
  )
  .filter(({ name }) => !EXEMPT_ALERTS.has(name))

describe('admin feedback and confirmation primitives', () => {
  it('finds a bare alert and a loading line with no role (the guard can fail)', () => {
    expect(feedbackGaps('<p role="alert">{error}</p>')).toHaveLength(1)
    expect(
      feedbackGaps(`<p className="muted">{slow ? WAKING : 'Loading…'}</p>`),
    ).toHaveLength(1)
    expect(
      feedbackGaps(
        `<p className="admin-error" role="alert">{e}</p><p role="status">{x ? WAKING : 'Loading…'}</p>`,
      ),
    ).toEqual([])
  })

  it('flags a live region that holds the elapsed counter', () => {
    expect(feedbackGaps('<p role="status">{a} · {elapsed} s</p>')).toHaveLength(
      1,
    )
    expect(
      feedbackGaps(
        '<p><span role="status">{a}</span><span>{elapsed} s</span></p>',
      ),
    ).toEqual([])
  })

  it('reads the admin pages', () => {
    expect(PAGES.length).toBeGreaterThan(20)
  })

  it('gives every admin alert admin-error and every loading line role="status"', () => {
    const bad = [...PAGES, ...FEATURE_ADMIN].flatMap(({ name, text }) =>
      feedbackGaps(text).map((g) => `${name}: ${g}`),
    )
    expect(bad).toEqual([])
  })

  it('gives every component alert admin-error too', () => {
    expect(COMPONENTS.length).toBeGreaterThan(30)
    const bad = COMPONENTS.flatMap(({ name, text }) =>
      feedbackGaps(text)
        .filter((g) => g.startsWith('alert without'))
        .map((g) => `${name}: ${g}`),
    )
    expect(bad).toEqual([])
  })

  it('uses EmptyState for the Discover and Radar empty sections', () => {
    for (const name of ['AdminDiscover.jsx', 'AdminRadar.jsx']) {
      const text = PAGES.find((p) => p.name === name).text
      expect(text, name).toContain("from '../components/EmptyState.jsx'")
      expect(text, name).not.toMatch(
        /<p className="muted">\{(copy\.nothing|emptyWords)/,
      )
    }
  })

  it('asks before a destructive action with ConfirmDelete, not a hand-rolled group', () => {
    const text = readFileSync(
      join(SRC, 'components/intake/GarmentCheck.jsx'),
      'utf8',
    )
    expect(text).toContain('<ConfirmDelete')
    expect(text).not.toMatch(/setAsking|Yes, remove<\/button>/)
  })

  it('never calls window.confirm in the admin pages or feature admin pieces', () => {
    for (const { name, text } of [...PAGES, ...FEATURE_ADMIN]) {
      expect(text, name).not.toMatch(/\b(window\.)?confirm\(/)
    }
  })
})
