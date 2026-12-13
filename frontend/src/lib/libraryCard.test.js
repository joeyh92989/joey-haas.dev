import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  coverCrop,
  drawLibraryCard,
  drawYearCard,
  firstFamily,
  readTheme,
  renderYearCard,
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

describe('drawLibraryCard fixes (#923, #924, #925)', () => {
  const cover = { naturalWidth: 264, naturalHeight: 352 }
  const fillTexts = (ctx) =>
    ctx.calls.filter((c) => c[0] === 'fillText').map((c) => [c[1], c[3]])

  it('draws tag labels, not keys, and keeps an unknown key as itself', () => {
    const ctx = stubCtx()
    const item = {
      ...GAME,
      tags: [
        { group: 'play_style', tag: 'rpg' },
        { group: 'setting', tag: 'sci-fi' },
        { group: 'play_style', tag: 'not-a-tag' },
      ],
    }
    drawLibraryCard(ctx, { item, theme: THEME, image: null })
    expect(textsOf(ctx)).toContain('RPG · Sci-fi · not-a-tag')
  })

  it('keeps the take clear of the footer on a maximal cover card', () => {
    const ctx = stubCtx()
    const item = {
      ...GAME,
      title: 'Word '.repeat(30).trim(),
      tags: [
        { group: 'play_style', tag: 'rpg' },
        { group: 'setting', tag: 'sci-fi' },
        { group: 'play_style', tag: 'open-world' },
        { group: 'tone', tag: 'cozy' },
      ],
      take: 'opinion '.repeat(60).trim(),
    }
    drawLibraryCard(ctx, { item, theme: THEME, image: cover })
    const take = fillTexts(ctx).filter(([t]) => t.startsWith('opi'))
    expect(take.length).toBeGreaterThan(0)
    for (const [, y] of take)
      expect(y).toBeLessThanOrEqual(CARD_HEIGHT - 72 - 80)
    expect(take.at(-1)[0].endsWith('…')).toBe(true)
  })

  it('still draws a two-line take when there is room', () => {
    const ctx = stubCtx()
    const item = {
      ...GAME,
      platform: null,
      year: null,
      rating: null,
      tags: [],
      take: 'opinion '.repeat(60).trim(),
    }
    drawLibraryCard(ctx, { item, theme: THEME, image: cover })
    const take = fillTexts(ctx).filter(([t]) => t.startsWith('opi'))
    expect(take).toHaveLength(2)
  })

  it('falls back to the id in the footer when there is no slug', () => {
    const ctx = stubCtx()
    const item = { ...GAME, slug: undefined, id: 'abc' }
    drawLibraryCard(ctx, { item, theme: THEME, image: null })
    expect(textsOf(ctx)).toContain('joey-haas.dev/shelf/abc')
  })
})

const IMG = { naturalWidth: 264, naturalHeight: 352 }
const finish = (n, extra = {}) => ({
  title: `Game ${n}`,
  rating: 10 - n,
  cover_url: `https://example.test/${n}.jpg`,
  ...extra,
})
const YEAR = {
  year: 2026,
  count: 8,
  averageRating: 7.3,
  topFinishes: [finish(1), finish(2), finish(3)],
  favouriteTags: [
    { label: 'Platformer', count: 3 },
    { label: 'RPG', count: 3 },
    { label: 'Comedy', count: 2 },
  ],
}
const textsOf = (ctx) =>
  ctx.calls.filter((c) => c[0] === 'fillText').map((c) => c[1])

describe('drawYearCard', () => {
  it('draws the header, the summary and the footer', () => {
    const ctx = stubCtx()
    drawYearCard(ctx, { data: YEAR, theme: THEME, images: [IMG, IMG, IMG] })
    const texts = textsOf(ctx)
    expect(texts).toContain('2026 in review')
    expect(texts).toContain('8 finished · 7.3 / 10 average')
    expect(texts).toContain('joey-haas.dev/shelf/year/2026')
    expect(texts).toContain('LIBRARY CARD')
  })

  it('draws one cover per finish that has an image, and ratings', () => {
    const ctx = stubCtx()
    const used = drawYearCard(ctx, {
      data: YEAR,
      theme: THEME,
      images: [IMG, IMG, IMG],
    })
    expect(used).toBe(3)
    expect(ctx.drawImage).toHaveBeenCalledTimes(3)
    expect(textsOf(ctx)).toEqual(
      expect.arrayContaining(['9 / 10', '8 / 10', '7 / 10']),
    )
  })

  it.each([0, 1, 2])('handles %i finishes', (n) => {
    const ctx = stubCtx()
    const data = { ...YEAR, topFinishes: YEAR.topFinishes.slice(0, n) }
    drawYearCard(ctx, { data, theme: THEME, images: [IMG, IMG, IMG] })
    expect(ctx.drawImage).toHaveBeenCalledTimes(n)
    expect(textsOf(ctx)).toContain('2026 in review')
  })

  it('draws at most three finishes', () => {
    const ctx = stubCtx()
    const data = {
      ...YEAR,
      topFinishes: [1, 2, 3, 4, 5].map((n) => finish(n)),
    }
    drawYearCard(ctx, { data, theme: THEME, images: Array(5).fill(IMG) })
    expect(ctx.drawImage).toHaveBeenCalledTimes(3)
  })

  it('gives a missing cover the accent panel with the title in it', () => {
    const ctx = stubCtx()
    drawYearCard(ctx, { data: YEAR, theme: THEME, images: [IMG, null, null] })
    expect(ctx.drawImage).toHaveBeenCalledTimes(1)
    const texts = textsOf(ctx)
    expect(texts).toContain('Game 2')
    expect(texts).toContain('Game 3')
  })

  it('keeps long titles inside the card', () => {
    const ctx = stubCtx()
    const long = 'Word '.repeat(60).trim()
    const data = {
      ...YEAR,
      topFinishes: YEAR.topFinishes.map((t) => ({ ...t, title: long })),
    }
    drawYearCard(ctx, { data, theme: THEME, images: [IMG, null, IMG] })
    for (const c of ctx.calls) {
      if (c[0] === 'fillText') expect(c[3]).toBeLessThan(CARD_HEIGHT)
    }
  })

  it('draws a tag line that fits, and none when there are no tags', () => {
    const ctx = stubCtx()
    drawYearCard(ctx, { data: YEAR, theme: THEME, images: [IMG, IMG, IMG] })
    const line = textsOf(ctx).find((t) => t.includes('Platformer'))
    expect(line).toBe('Platformer ×3  ·  RPG ×3  ·  Comedy ×2')
    expect(measure(line)).toBeLessThanOrEqual(CARD_WIDTH - 192)

    const bare = stubCtx()
    drawYearCard(bare, {
      data: { ...YEAR, favouriteTags: [] },
      theme: THEME,
      images: [IMG, IMG, IMG],
    })
    expect(textsOf(bare).some((t) => t.includes('×'))).toBe(false)
  })

  it('leaves the average out when the year has none', () => {
    const ctx = stubCtx()
    drawYearCard(ctx, {
      data: { ...YEAR, averageRating: null },
      theme: THEME,
      images: [],
    })
    expect(textsOf(ctx)).toContain('8 finished')
  })
})

describe('renderYearCard', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('retries without covers when the canvas is tainted', async () => {
    class LoadedImage {
      naturalWidth = 264
      naturalHeight = 352
      set src(_) {
        queueMicrotask(() => this.onload())
      }
    }
    vi.stubGlobal('Image', LoadedImage)
    const blob = new Blob(['png'], { type: 'image/png' })
    const canvases = []
    const real = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      if (tag !== 'canvas') return real(tag)
      const ctx = stubCtx()
      const first = canvases.length === 0
      const canvas = {
        ctx,
        getContext: () => ctx,
        toBlob: vi.fn((cb) => {
          if (first) throw new Error('tainted')
          cb(blob)
        }),
      }
      canvases.push(canvas)
      return canvas
    })

    const result = await renderYearCard(YEAR)

    expect(canvases).toHaveLength(2)
    expect(canvases[0].ctx.drawImage).toHaveBeenCalled()
    expect(canvases[1].ctx.drawImage).not.toHaveBeenCalled()
    expect(result).toEqual({ blob, mode: 0 })
  })
})
