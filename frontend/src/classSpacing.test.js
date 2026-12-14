// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// spaceScale.test.js reads the stylesheets only; the Tailwind class modules and
// components write spacing as arbitrary utilities (`gap-[0.6rem]`,
// `[padding:6px_3px]`) it never saw (#993). Two guards:
//  1. a literal that is exactly a --space-* step must be the step's utility
//     (`gap-2`, `p-(--space-4)`), never an arbitrary value;
//  2. the off-scale literals that already exist are counted per file and may
//     only go down (a ratchet), so a new one is a deliberate edit to BASELINE.

const SRC = dirname(fileURLToPath(import.meta.url))
const STEPS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]

const UTILITY =
  /(?<![\w-])-?(?:p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|gap|gap-x|gap-y)-\[([^\]]+)\]/g
const PROPERTY =
  /\[(?:padding|margin|gap|row-gap|column-gap)(?:-[a-z-]+)?:([^\]]+)\]/g

/** Each arbitrary padding, margin or gap value in a source text. */
export function spacingLiterals(text) {
  return [...text.matchAll(UTILITY), ...text.matchAll(PROPERTY)].map((m) => ({
    token: m[0],
    value: m[1],
  }))
}

const NUMBER = /^(\d*\.?\d+)(rem|px)$/
const toRem = (v) => {
  const m = NUMBER.exec(v)
  return m ? (m[2] === 'px' ? +m[1] / 16 : +m[1]) : null
}
const isLiteral = (v) =>
  !/(var|env|calc|clamp|min|max)\(/.test(v) &&
  v.split('_').some((p) => /^-?\d*\.?\d+(rem|px|em)$/.test(p) && +parseFloat(p))

/** A literal that is exactly a step, by value. */
export function stepLiterals(text) {
  return spacingLiterals(text).filter(({ value }) =>
    value.split('_').some((p) => STEPS.includes(toRem(p))),
  )
}

/** The off-scale literals in a text. */
export function offScale(text) {
  return spacingLiterals(text).filter(({ value }) => isLiteral(value))
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return walk(path)
    return /\.jsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [path] : []
  })
}

const files = walk(SRC).map((path) => ({
  name: relative(SRC, path),
  text: readFileSync(path, 'utf8'),
}))

/** Off-scale literals per file as of #993. Lower a number when one is fixed;
 *  never raise one without a reason in the PR. */
const BASELINE = {
  'components/ActivityPanel.jsx': 1,
  'components/PosterCard.jsx': 1,
  'components/Rating.jsx': 1,
  'components/SearchButton.jsx': 1,
  'components/adminPageClasses.js': 1,
  'components/adminShellClasses.js': 4,
  'components/closetClasses.js': 40,
  'components/closetReviewClasses.js': 2,
  'components/comicAdminClasses.js': 1,
  'components/comicClasses.js': 6,
  'components/dailyClasses.js': 3,
  'components/intakeClasses.js': 3,
  'components/intakeDemoClasses.js': 2,
  'components/intakeFormClasses.js': 1,
  'components/overview-classes.js': 3,
  'components/playNextClasses.js': 2,
  'components/sharedClasses.js': 4,
  'components/shelf-classes.js': 3,
  'components/tonightClasses.js': 2,
  'components/tourClasses.js': 1,
  'components/wrapUpClasses.js': 1,
}

describe('spacing literals in class modules and components', () => {
  it('finds literals in a sample (the guard can fail)', () => {
    expect(stepLiterals('gap-[0.5rem] p-[16px] px-[0.6rem]')).toHaveLength(2)
    expect(offScale('gap-[0.6rem] [padding:6px_3px] gap-2')).toHaveLength(2)
    expect(offScale('p-(--space-4) pb-[env(safe-area-inset-bottom)]')).toEqual(
      [],
    )
  })

  it('writes no step as an arbitrary value', () => {
    const bad = files.flatMap(({ name, text }) =>
      stepLiterals(text).map((l) => `${name}: ${l.token}`),
    )
    expect(bad).toEqual([])
  })

  it('adds no off-scale literal beyond the recorded count per file', () => {
    const over = []
    const seen = {}
    for (const { name, text } of files) {
      const n = offScale(text).length
      if (n) seen[name] = n
      if (n > (BASELINE[name] ?? 0))
        over.push(`${name}: ${n} > ${BASELINE[name] ?? 0}`)
    }
    expect(over).toEqual([])
    // A baseline entry the file no longer needs is stale.
    for (const [name, n] of Object.entries(BASELINE)) {
      expect(seen[name] ?? 0, name).toBe(n)
    }
  })
})
