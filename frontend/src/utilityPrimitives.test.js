// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// #994: the 44px phone tap target and the 2px accent focus ring are
// `@utility` primitives in styles/utilities.css, not strings repeated in every
// class module. The computed values were measured against the utilities they
// replaced (min-height 44px at the breakpoint; outline 2px solid --accent,
// offset 2px, in both themes).
const SRC = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(SRC, 'styles/utilities.css'), 'utf8')

const block = (name) =>
  css.match(new RegExp(`@utility ${name} \\{([\\s\\S]*?)\\n\\}\\n`))?.[1]

describe('utility primitives', () => {
  it('defines tap-phone as 44px up to and including 700px', () => {
    expect(block('tap-phone')).toMatch(
      /@media \(max-width: 700px\)\s*\{\s*min-height: 2\.75rem;/,
    )
  })

  it('defines tap-tablet as 44px up to and including 900px', () => {
    expect(block('tap-tablet')).toMatch(
      /@media \(max-width: 900px\)\s*\{\s*min-height: 2\.75rem;/,
    )
  })

  it('defines focus-ring as the 2px accent ring, 2px off', () => {
    expect(block('focus-ring')).toMatch(
      /&:focus-visible\s*\{\s*outline: 2px solid var\(--accent\);\s*outline-offset: 2px;/,
    )
  })

  // Not in :where(): the primitives stand in for utilities and must tie with
  // a sibling `min-h-*`, which a zero-specificity rule would lose to.
  it('writes the primitives without :where()', () => {
    for (const name of ['tap-phone', 'tap-tablet', 'focus-ring']) {
      expect(block(name), name).not.toContain(':where(')
    }
  })

  const files = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name)
      if (e.isDirectory()) return files(path)
      return /\.jsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [path] : []
    })

  // Home.jsx and shelf3d/RoomFacts.jsx are owned by another change and take
  // the primitive when it lands; a new file must not add a hand-written one.
  const PENDING = new Set([
    'pages/Home.jsx',
    'components/shelf3d/RoomFacts.jsx',
  ])
  const RING_PENDING = new Set([
    'components/comicClasses.js',
    'components/shelf3d/RoomSheet.jsx',
    'components/shelf3d/RoomWantList.jsx',
    'components/shelf3d/ShelfList.jsx',
  ])
  it('repeats no tap-target or focus-ring string the primitives replace', () => {
    const bad = []
    for (const path of files(SRC)) {
      const name = relative(SRC, path)
      if (PENDING.has(name)) continue
      const text = readFileSync(path, 'utf8')
      for (const m of text.matchAll(
        /(?<![\w@-])(max-\[700px\]|max-\[900px\]|\[@media\(max-width:700px\)\]):min-h-11(?![\w-])/g,
      ))
        bad.push(`${name}: ${m[0]}`)
      // components/ui/ strings pass through `cn`, whose merge knows the
      // Tailwind utilities but not `focus-ring`; they keep the long form.
      if (name.startsWith('components/ui/') || RING_PENDING.has(name)) continue
      for (const str of text.matchAll(/(['"`])((?:(?!\1)[^\n])*)\1/g)) {
        const t = new Set(str[2].split(/\s+/))
        if (
          t.has('focus-visible:outline-solid') &&
          t.has('focus-visible:outline-2') &&
          t.has('focus-visible:outline-offset-2') &&
          (t.has('focus-visible:outline-ring') ||
            t.has('focus-visible:outline-(--accent)'))
        )
          bad.push(`${name}: focus ring ${str[2].slice(0, 60)}`)
      }
    }
    expect(bad).toEqual([])
  })
})
