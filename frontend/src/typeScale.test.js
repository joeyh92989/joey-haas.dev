// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { runCell } from './components/comicClasses.js'
import { readCss } from './testing/readCss.js'

// Read from disk (testing/readCss.js): Vitest stubs CSS imports.
const css = readCss()
const lines = css.split('\n')

const STEPS = [12, 13, 14, 16, 18, 20, 24, 28, 32, 40, 48, 56]

/**
 * The only font sizes allowed off the scale, by selector. Each entry is a
 * label inside a drawing that carries its accessible name elsewhere, or
 * prose-relative inline code. Adding one means adding it here, on purpose.
 */
const EXEMPT = {}

// The run cells' tick and cross (0.5rem, 0.5625rem; decoration, the cell's
// name carries the state) are utilities now (comicClasses.js); the test
// below pins their sizes.

// The intake demo's drawn spines (0.625 to 0.4375rem) are utilities now
// (intakeDemoClasses.js); intakeStyles.test.js pins their sizes.

/** Sizes in em or %, which follow the text around them. Selector -> value. */
const RELATIVE = {}

/** Every line that sets a size: `font-size:` or a `font:` shorthand. */
const sized = lines.flatMap((text, index) => {
  if (!/^\s*font(-size)?:/.test(text) || /font:\s*inherit/.test(text)) return []
  let at = index
  while (at > 0 && !lines[at].trimEnd().endsWith('{')) at--
  return [
    { text: text.trim(), selector: lines[at].replace(/\s*\{$/, '').trim() },
  ]
})

/** Tailwind `text-[...]` sizes under 12px in a source text. Only an `after:`
 *  or `before:` decoration is exempt: a breakpoint or state variant is still
 *  readable text. */
export function smallSizes(text) {
  const found = []
  for (const m of text.matchAll(/(?<![\w-])text-\[([\d.]+)(rem|px)\]/g)) {
    const px = Number(m[1]) * (m[2] === 'rem' ? 16 : 1)
    if (px >= 12) continue
    const before = text.slice(Math.max(0, m.index - 7), m.index)
    if (/(?:^|[^\w-])(?:after|before):$/.test(before)) continue
    found.push(m[0])
  }
  return found
}

/** The h1-h3 (and `Heading`) tags whose classes carry a heavy weight but not
 *  `font-sans`. `consts` maps a constant's name to its class string. */
function fauxBoldHeadings(text, consts) {
  const hits = []
  for (const m of text.matchAll(
    /<(h[1-3]|Heading)\b[^>]*?className=(?:"([^"]*)"|\{(\w+)\})/g,
  )) {
    const classes = m[2] ?? consts[m[3]] ?? ''
    if (/(?<![\w-])font-(semibold|bold)(?![\w-])/.test(classes)) {
      if (!/(?<![\w-])font-sans(?![\w-])/.test(classes)) hits.push(m[0])
    }
  }
  return hits
}

describe('type scale', () => {
  it('flags a small size under a responsive or state prefix, not a pseudo decoration', () => {
    expect(smallSizes('max-[700px]:text-[0.6875rem]')).toEqual([
      'text-[0.6875rem]',
    ])
    expect(smallSizes('hover:text-[11px] text-[0.5rem]')).toHaveLength(2)
    expect(smallSizes('after:text-[0.5rem] before:text-[9px]')).toEqual([])
    expect(
      smallSizes('max-[700px]:after:text-[0.5rem] text-[0.75rem]'),
    ).toEqual([])
  })

  it('defines the --fs steps on :root', () => {
    for (const step of STEPS) {
      expect(css).toMatch(new RegExp(`--fs-${step}: [0-9.]+rem;`))
    }
  })

  it('sizes every font from a defined token, or is listed above', () => {
    const loose = []
    for (const { text, selector } of sized) {
      const tokens = [...text.matchAll(/var\(--fs-(\d+)\)/g)].map((m) => +m[1])
      // A bare token (optionally as the size in a shorthand): never inside
      // calc(), max(), min() or clamp(), which could carry a smaller size.
      const bare = tokens.length > 0 && !/(calc|max|min|clamp)\(/.test(text)
      if (bare) {
        for (const step of tokens) expect(STEPS, text).toContain(step)
        continue
      }
      if (EXEMPT[selector] === text || RELATIVE[selector] === text) continue
      loose.push(`${selector}: ${text}`)
    }
    expect(loose).toEqual([])
  })

  it("keeps the run cells' tick and cross small, as the old rules drew them", () => {
    expect(runCell('read').split(' ')).toContain('after:text-[0.5rem]')
    expect(runCell('skip').split(' ')).toContain('after:text-[0.5625rem]')
  })

  it('lists no exemption that the stylesheet no longer has', () => {
    const present = new Set(
      sized.map(({ selector, text }) => `${selector}|${text}`),
    )
    for (const [selector, text] of [
      ...Object.entries(EXEMPT),
      ...Object.entries(RELATIVE),
    ]) {
      expect(present.has(`${selector}|${text}`), selector).toBe(true)
    }
  })

  it('has no size under 12px outside the listed illustration labels', () => {
    for (const { text, selector } of sized) {
      if (selector in EXEMPT) continue
      const size = text.match(/([0-9.]+)(rem|px)/)
      if (!size) continue
      const px = size[2] === 'px' ? +size[1] : +size[1] * 16
      expect(px, `${selector}: ${text}`).toBeGreaterThanOrEqual(12)
    }
  })

  // Only the 500 cuts of Source Serif 4 are installed (main.jsx): a heavier
  // weight set beside the serif is synthesised by the browser.
  it('sets h1, h2 and h3 in --font-display', () => {
    const base = css.match(/(?:^|\n)h1,\s*h2,\s*h3 \{([^{}]*)\}/)
    expect(base, 'the h1, h2, h3 base rule').not.toBeNull()
    expect(base[1]).toMatch(/font-family:\s*var\(--font-display\)/)
  })

  it('never sets a weight above 500 beside --font-display', () => {
    const heavy = []
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/var\(--font-display\)/.test(body)) continue
      const weights = [
        ...body.matchAll(/font-weight:\s*(\d+)/g),
        ...body.matchAll(/font:[^;]*?\b([1-9]00)\b/g),
      ].map((m) => +m[1])
      if (weights.some((w) => w > 500)) heavy.push(selector.trim())
    }
    expect(heavy).toEqual([])
  })

  it('never sets a weight above 500 on a heading selector', () => {
    const heavy = []
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const onHeading = selector
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split(',')
        .some((part) => /(^|[\s>+~])h[1-3]$/.test(part.trim()))
      if (!onHeading) continue
      const weights = [
        ...body.matchAll(/font-weight:\s*(\d+)/g),
        ...body.matchAll(/font:[^;]*?\b([1-9]00)\b/g),
      ].map((m) => +m[1])
      if (weights.some((w) => w > 500)) heavy.push(selector.trim())
    }
    expect(heavy).toEqual([])
  })

  // #941: Tailwind arbitrary sizes in the JS class modules and components
  // were never read, so 11px notes shipped. An `after:` or `before:` prefix
  // marks a decoration whose name is carried elsewhere (any other prefix, a
  // breakpoint or a state, is still readable text); the intake demo's drawn
  // spines are the one drawing exempt by file (intakeStyles.test.js pins them).
  it('has no readable Tailwind text size under 12px in src', () => {
    const SRC = dirname(fileURLToPath(import.meta.url))
    const DRAWN = new Set(['intakeDemoClasses.js'])
    const files = (dir) =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const path = join(dir, e.name)
        if (e.isDirectory()) return files(path)
        return /\.jsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [path] : []
      })
    const small = []
    for (const path of files(SRC)) {
      if (DRAWN.has(path.split('/').pop())) continue
      const text = readFileSync(path, 'utf8')
      for (const hit of smallSizes(text)) {
        small.push(`${relative(SRC, path)}: ${hit}`)
      }
    }
    expect(small).toEqual([])
  })

  // #1031: the same rule for Tailwind classes. A `font-semibold` or
  // `font-bold` on an h1-h3 (or the local `Heading` alias) that is not
  // `font-sans` is faux-bold Source Serif 4. Resolves `className={NAME}` to the
  // `export const NAME = '...'` it names.
  it('puts no font-semibold or font-bold on a serif h1-h3 in src', () => {
    const SRC = dirname(fileURLToPath(import.meta.url))
    const files = (dir) =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const path = join(dir, e.name)
        if (e.isDirectory()) return files(path)
        return /\.jsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [path] : []
      })
    const all = files(SRC).map((path) => ({
      path,
      text: readFileSync(path, 'utf8'),
    }))
    expect(
      fauxBoldHeadings('<h2 className="m-0 font-semibold">x</h2>', {}),
    ).toHaveLength(1)
    expect(
      fauxBoldHeadings('<h2 className="font-sans font-semibold">x</h2>', {}),
    ).toEqual([])
    expect(
      fauxBoldHeadings('<Heading className={HEAD}>x</Heading>', {
        HEAD: 'mt-0 font-bold',
      }),
    ).toHaveLength(1)
    const consts = {}
    for (const { text } of all)
      for (const m of text.matchAll(/const (\w+) =\s*(['`])([^'`]*)\2/g))
        consts[m[1]] = m[3]
    const bad = all.flatMap(({ path, text }) =>
      fauxBoldHeadings(text, consts).map((h) => `${relative(SRC, path)}: ${h}`),
    )
    expect(bad).toEqual([])
  })
})
