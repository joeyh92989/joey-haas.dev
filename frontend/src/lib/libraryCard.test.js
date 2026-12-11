import { describe, expect, it, vi } from 'vitest'
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  coverCrop,
  drawLibraryCard,
  firstFamily,
  readTheme,
  wrapText,
} from './libraryCard.js'

// Ten pixels a character: wrapping maths without a browser.
const measure = (s) => s.length * 10

function stubCtx() {
  const calls = []
  const record = (name) =>
    vi.fn((...args) => {
      calls.push([name, ...args])
    })
  const ctx = {
    calls,
    measureText: (s) => ({ width: measure(s) }),
    fillRect: record('fillRect'),
    strokeRect: record('strokeRect'),
    fillText: record('fillText'),
    drawImage: record('drawImage'),
    save: record('save'),
    restore: record('restore'),
    beginPath: record('beginPath'),
    rect: record('rect'),
    clip: record('clip'),
    roundRect: record('roundRect'),
    fill: record('fill'),
    stroke: record('stroke'),
  }
  return ctx
}

const THEME = {
  bg: '#111',
  surface: '#222',
  text: '#fff',
  text2: '#ddd',
  accent: '#f90',
  accentInk: '#000',
  line: '#888',
  rating: '#fa0',
  serif: '"Source Serif 4", Georgia, serif',
  sans: 'Inter, sans-serif',
  mono: '"JetBrains Mono", monospace',
}

const GAME = {
  slug: 'dredge',
  title: 'Dredge',
  year: 2023,
  platform: 'Nintendo Switch',
  rating: 10,
  tags: [{ group: 'genre', tag: 'rpg' }],
  take: null,
}

describe('wrapText', () => {
  it('keeps short text on one line', () => {
    expect(wrapText(measure, 'Hello world', 500, 3)).toEqual(['Hello world'])
  })

  it('wraps on words', () => {
    expect(wrapText(measure, 'one two three four', 90, 4)).toEqual([
      'one two',
      'three',
      'four',
    ])
  })

  it('ends the last line with an ellipsis when text is cut', () => {
    const lines = wrapText(measure, 'aaa bbb ccc ddd eee fff', 70, 2)
    expect(lines).toHaveLength(2)
    expect(lines[1].endsWith('…')).toBe(true)
    expect(measure(lines[1])).toBeLessThanOrEqual(70)
  })

  it('breaks a word longer than the line', () => {
    const lines = wrapText(measure, 'abcdefghijklmnop', 50, 5)
    expect(lines.join('')).toBe('abcdefghijklmnop')
    for (const l of lines) expect(measure(l)).toBeLessThanOrEqual(50)
  })

  it('returns no lines for empty text', () => {
    expect(wrapText(measure, '   ', 100, 2)).toEqual([])
  })
})

describe('coverCrop', () => {
  it('crops the sides of a too-wide image', () => {
    expect(coverCrop(400, 300, 300, 400)).toEqual({
      sx: 87.5,
      sy: 0,
      sw: 225,
      sh: 300,
    })
  })

  it('crops top and bottom of a too-tall image', () => {
    expect(coverCrop(300, 600, 300, 400)).toEqual({
      sx: 0,
      sy: 100,
      sw: 300,
      sh: 400,
    })
  })
})

describe('firstFamily', () => {
  it('takes the first family and strips quotes', () => {
    expect(firstFamily("'Source Serif 4', 'Iowan Old Style', serif")).toBe(
      'Source Serif 4',
    )
    expect(firstFamily('Inter, sans-serif')).toBe('Inter')
  })
})

describe('readTheme', () => {
  it('reads the tokens from the computed style', () => {
    const map = {
      '--bg': ' #111 ',
      '--font-display': "'Source Serif 4', serif",
    }
    const el = {}
    const theme = readTheme(el, () => ({
      getPropertyValue: (k) => map[k] ?? '',
    }))
    expect(theme.bg).toBe('#111')
    expect(theme.serif).toBe("'Source Serif 4', serif")
  })
})

describe('drawLibraryCard', () => {
  it('draws the cover when an image is given', () => {
    const ctx = stubCtx()
    const image = { naturalWidth: 264, naturalHeight: 352 }
    const mode = drawLibraryCard(ctx, { item: GAME, theme: THEME, image })
    expect(mode).toBe('cover')
    expect(ctx.drawImage).toHaveBeenCalledTimes(1)
  })

  it('falls back to the coverless card without an image', () => {
    const ctx = stubCtx()
    const mode = drawLibraryCard(ctx, { item: GAME, theme: THEME, image: null })
    expect(mode).toBe('coverless')
    expect(ctx.drawImage).not.toHaveBeenCalled()
    const texts = ctx.calls.filter((c) => c[0] === 'fillText').map((c) => c[1])
    expect(texts).toContain('Dredge')
  })

  it('stays inside the card for a very long title', () => {
    const ctx = stubCtx()
    const item = { ...GAME, title: 'Word '.repeat(80).trim() }
    drawLibraryCard(ctx, { item, theme: THEME, image: null })
    for (const c of ctx.calls) {
      if (c[0] === 'fillText') {
        expect(c[3]).toBeLessThan(CARD_HEIGHT)
      }
    }
  })

  it('keeps a long slug in the footer inside the card', () => {
    const ctx = stubCtx()
    const item = { ...GAME, slug: 'x'.repeat(200) }
    drawLibraryCard(ctx, { item, theme: THEME, image: null })
    const footer = ctx.calls
      .filter((c) => c[0] === 'fillText')
      .map((c) => c[1])
      .find((t) => t.startsWith('joey-haas.dev'))
    expect(measure(footer)).toBeLessThanOrEqual(CARD_WIDTH - 192)
  })

  it('has the 4:5 size', () => {
    expect(CARD_WIDTH / CARD_HEIGHT).toBeCloseTo(0.8)
  })
})
