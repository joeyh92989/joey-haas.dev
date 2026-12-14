// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// #1032: the `tap-phone` utility is `@media (max-width: 700px)`, inclusive of
// 700px. Tailwind's `max-[700px]:` is `width < 700px`. A layout utility on
// the `max-[700px]:` side beside it (`inline-flex`, `items-center`, ...) drops
// out at exactly 700px while the min-height still applies, and CSS ignores
// `min-height` on an inline box. Write the pair as `[@media(max-width:700px)]:`.
// Not covered: `mastButton`'s `max-[700px]:px-2 text-xs` and `max-[384px]:px-1`.
// They are padding and type, not the tap target, and must stay strict: Tailwind
// sorts `max-[]:` variants by size (384 after 700) but the arbitrary
// `[@media(...)]:` form alphabetically (384 before 700), which would let the
// 700px padding win at 320px.

const SRC = dirname(fileURLToPath(import.meta.url))
const STRICT_LAYOUT =
  /(?<![@\w[-])max-\[700px\]:(?:inline-flex|flex|block|inline-block|items-\S+|content-\S+|min-w-\S+|-?my-\S+|py-\S+)(?=['"`\s]|$)/g

function* sources(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) yield* sources(full)
    else if (/\.(jsx?|mjs)$/.test(entry.name) && !/\.test\./.test(entry.name))
      yield full
  }
}

/** Quoted or template strings that name `tap-phone`. */
function tapPhoneStrings(text) {
  return (
    text.match(
      /(['"`])(?:(?!\1)[^\\\n]|\\.)*\btap-phone\b(?:(?!\1)[^\\\n]|\\.)*\1/g,
    ) ?? []
  )
}

describe('tap-phone pairs (#1032)', () => {
  it('no strict max-[700px]: layout utility sits beside tap-phone', () => {
    const bad = []
    for (const file of sources(SRC)) {
      for (const str of tapPhoneStrings(readFileSync(file, 'utf8'))) {
        const hits = str.match(STRICT_LAYOUT)
        if (hits) bad.push(`${relative(SRC, file)}: ${hits.join(' ')}`)
      }
    }
    expect(bad).toEqual([])
  })

  it('the pattern catches the broken pairing', () => {
    const [str] = tapPhoneStrings(
      `const A = 'max-[700px]:inline-flex tap-phone'`,
    )
    expect(str.match(STRICT_LAYOUT)).toEqual(['max-[700px]:inline-flex'])
  })
})
