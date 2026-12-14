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

// #1031: only the 500 cut of Source Serif 4 is installed, so a heading that
// stays serif must be `font-medium`; `font-semibold` or `font-bold` without
// `font-sans` is faux-bold. The scan reads every opening tag of an h1-h3 or of
// a local alias for one (`const Title = `h${level}``), takes the whole tag
// (an arrow function in a prop does not end it early), and resolves its
// `className` through string constants: a literal in any quote, a template's
// parts, `cx(...)` or `cn(...)` arguments, and a name defined in this file or
// exported from another. A name defined twice with different values is
// reported rather than guessed.
const HEAVY = /(?<![\w-])font-(?:semibold|bold)(?![\w-])/
const SANS = /(?<![\w-])font-sans(?![\w-])/

/** Index one past the string or template starting at `i`. */
function endOfString(text, i) {
  const quote = text[i]
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === '\\') j++
    else if (text[j] === quote) return j + 1
  }
  return text.length
}

/** Index one past the `{...}` or the opening tag's `>` that starts at `i`. */
function endOfTag(text, i) {
  let depth = 0
  for (let j = i; j < text.length; j++) {
    const c = text[j]
    if (c === '"' || c === "'" || c === '`') j = endOfString(text, j) - 1
    else if (c === '{') depth++
    else if (c === '}') depth--
    else if (c === '>' && depth === 0) return j + 1
  }
  return text.length
}

/** The string constants a file defines: name to value. */
function stringConsts(text) {
  const found = new Map()
  for (const m of text.matchAll(/\bconst\s+(\w+)\s*=\s*(?=['"`])/g)) {
    const at = m.index + m[0].length
    found.set(m[1], text.slice(at + 1, endOfString(text, at) - 1))
  }
  return found
}

/** Every name a file defines, to the set of values it is defined with. */
function constIndex(texts) {
  const index = new Map()
  for (const text of texts)
    for (const [name, value] of stringConsts(text))
      index.set(name, (index.get(name) ?? new Set()).add(value))
  return index
}

/** A lookup that finds a name's values wherever it is defined. */
const byName = (index) => (name) => [...(index.get(name) ?? [])]

/** The class text an expression can produce, constants expanded. */
function classText(expr, local, lookup, problems, depth = 0) {
  let out = expr
  if (depth > 5) return out
  for (const [, name] of expr.matchAll(/(?<![\w.$-])([A-Za-z_$][\w$]*)/g)) {
    const values = local.has(name) ? [local.get(name)] : lookup(name)
    if (values.length > 1)
      problems.add(`${name} is defined with ${values.length} values`)
    for (const value of values)
      out += ` ${classText(value, local, lookup, problems, depth + 1)}`
  }
  return out
}

/** The text of a tag's `className`, the quoted string or the braced code. */
function classNameOf(tag) {
  const at = tag.search(/\bclassName=/)
  if (at < 0) return null
  const start = at + 'className='.length
  if (/["'`]/.test(tag[start])) return tag.slice(start, endOfString(tag, start))
  let depth = 0
  for (let j = start; j < tag.length; j++) {
    const c = tag[j]
    if (c === '"' || c === "'" || c === '`') j = endOfString(tag, j) - 1
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return tag.slice(start + 1, j)
  }
  return tag.slice(start)
}

/** The h1-h3 tags (and aliases for them) with a heavy weight and no
 *  `font-sans`, and the constant names that could not be resolved. */
function fauxBoldHeadings(text, lookup = byName(constIndex([text]))) {
  const local = stringConsts(text)
  const tags = new Set(['h1', 'h2', 'h3'])
  for (const m of text.matchAll(
    /\bconst\s+(\w+)\s*=[^;\n]*?['"`]h(?:[1-3]['"`]|\$\{)/g,
  ))
    tags.add(m[1])
  const hits = []
  const problems = new Set()
  for (const m of text.matchAll(/<(\w+)(?=[\s>])/g)) {
    if (!tags.has(m[1])) continue
    const tag = text.slice(m.index, endOfTag(text, m.index))
    const expr = classNameOf(tag)
    if (expr === null) continue
    const classes = classText(expr, local, lookup, problems)
    if (HEAVY.test(classes) && !SANS.test(classes)) hits.push(tag.slice(0, 80))
  }
  return [...hits, ...[...problems].map((p) => `ambiguous: ${p}`)]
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

  // #1031: the same rule for Tailwind classes (see fauxBoldHeadings).
  describe('fauxBoldHeadings', () => {
    const hits = (text, extra = '') =>
      fauxBoldHeadings(text, byName(constIndex([text, extra]))).length

    it('flags a heavy serif heading and passes font-sans or font-medium', () => {
      expect(hits('<h2 className="m-0 font-semibold">x</h2>')).toBe(1)
      expect(hits("<h3 className='font-bold'>x</h3>")).toBe(1)
      expect(hits('<h2 className="font-sans font-semibold">x</h2>')).toBe(0)
      expect(hits('<h2 className="font-medium">x</h2>')).toBe(0)
    })

    it('resolves constants, templates and cx() arguments', () => {
      const head = "const HEAD = 'mt-0 font-bold'\n"
      expect(hits(`${head}<h2 className={HEAD}>x</h2>`)).toBe(1)
      expect(hits(`${head}<h2 className={\`a ${'${HEAD}'}\`}>x</h2>`)).toBe(1)
      expect(hits(`${head}<h2 className={cx('a', HEAD)}>x</h2>`)).toBe(1)
      expect(hits('<h2 className={HEAD}>x</h2>', head)).toBe(1)
    })

    it('follows a heading alias', () => {
      expect(
        hits(
          'const Title = `h${level}`\n<Title className="font-semibold">x</Title>',
        ),
      ).toBe(1)
      expect(
        hits("const Tag = big ? 'h2' : 'h3'\n<Tag className=\"font-bold\" />"),
      ).toBe(1)
    })

    it('reads past an arrow function in a prop', () => {
      expect(
        hits('<h2 onClick={() => go()} className="font-semibold">x</h2>'),
      ).toBe(1)
    })

    it('reports a name defined twice with different values', () => {
      const a = "const HEAD = 'font-medium'\n"
      const b = "const HEAD = 'font-bold'\n"
      const text = '<h2 className={HEAD}>x</h2>'
      expect(
        fauxBoldHeadings(text, byName(constIndex([a, b]))).some((h) =>
          h.startsWith('ambiguous'),
        ),
      ).toBe(true)
    })

    it('leaves a non-heading tag alone', () => {
      expect(hits('<p className="font-semibold">x</p>')).toBe(0)
    })
  })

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
    // A name is read from the module it is imported from.
    const consts = new Map(all.map((f) => [f.path, stringConsts(f.text)]))
    const lookupFor = (path, text) => {
      const imported = new Map()
      for (const m of text.matchAll(
        /import\s*\{([^}]*)\}\s*from\s*'(\.[^']*)'/g,
      )) {
        const target = join(dirname(path), m[2])
        for (const part of m[1].split(',')) {
          const [name, alias = name] = part.trim().split(/\s+as\s+/)
          if (name) imported.set(alias, consts.get(target)?.get(name))
        }
      }
      return (name) =>
        imported.get(name) === undefined ? [] : [imported.get(name)]
    }
    const bad = all.flatMap(({ path, text }) =>
      fauxBoldHeadings(text, lookupFor(path, text)).map(
        (h) => `${relative(SRC, path)}: ${h}`,
      ),
    )
    expect(bad).toEqual([])
  })
})
