import { describe, expect, it } from 'vitest'
import {
  colourName,
  fill,
  fitsTitle,
  gapRead,
  gapTitle,
  judgedOnLine,
  metaLine,
  overlapSummary,
  overlapTitle,
  pairsLine,
  priceLine,
  readSummary,
  topStageLine,
} from './fitCheck.js'
import { READ, overlap, gap } from '../testing/fitCheckFixture.js'

describe('fill', () => {
  it('replaces every placeholder', () => {
    expect(fill('{a} and {b} and {a}', { a: 1, b: 'x' })).toBe('1 and x and 1')
  })
})

describe('priceLine', () => {
  it('formats the decimal string as currency', () => {
    expect(priceLine('68.00', 'USD')).toBe('$68.00')
  })
  it('drops the part when either is null or the price is not a number', () => {
    expect(priceLine(null, 'USD')).toBeNull()
    expect(priceLine('68.00', null)).toBeNull()
    expect(priceLine('free', 'USD')).toBeNull()
  })
})

describe('colourName', () => {
  it('prefers the colour name, else the title', () => {
    expect(colourName({ color_name: 'Olive', title: 'Olive green' })).toBe(
      'Olive',
    )
    expect(colourName({ color_name: null, title: 'Stone' })).toBe('Stone')
  })
  it('falls back to the title for an empty colour name', () => {
    expect(colourName({ color_name: '', title: 'Stone' })).toBe('Stone')
  })
  it('maps the old British fallback to the American one', () => {
    expect(colourName({ color_name: null, title: 'No colour listed' })).toBe(
      'No color listed',
    )
  })
  it('passes the resolver fallback through as the server spells it', () => {
    expect(colourName({ color_name: null, title: 'No color listed' })).toBe(
      'No color listed',
    )
  })
})

describe('metaLine', () => {
  it('joins brand, price, category, warmth and formality', () => {
    expect(metaLine(READ)).toBe(
      'Example Co · $68.00 · Top · warmth 2 of 5 · formality 3 of 5',
    )
  })
  it('drops null parts', () => {
    const bare = {
      ...READ,
      brand: null,
      currency: null,
      piece: { ...READ.piece, warmth: null, formality: null },
    }
    expect(metaLine(bare)).toBe('Top')
  })
  it('keeps one of warmth and formality when the other is null', () => {
    const one = { ...READ.piece, warmth: 2, formality: null }
    expect(metaLine({ ...READ, piece: one })).toMatch(/warmth 2 of 5$/)
  })
  it('is null without a piece', () => {
    expect(metaLine({ ...READ, piece: null })).toBeNull()
  })
})

describe('judgedOnLine', () => {
  it('says one temperature when low equals high', () => {
    expect(judgedOnLine({ low: 58, high: 58, sentence: '' })).toBe(
      'Judged on a typical 58° day for its warmth',
    )
  })
  it('says a range otherwise', () => {
    expect(judgedOnLine({ low: 50, high: 62, sentence: '' })).toBe(
      'Judged on a typical day for its warmth, 50° to 62°',
    )
  })
  it('is null without weather', () => {
    expect(judgedOnLine(null)).toBeNull()
  })
})

describe('fitsTitle', () => {
  it('counts occasions', () => {
    expect(fitsTitle(READ)).toBe('Fits 2 occasions')
    expect(fitsTitle({ ...READ, fits: READ.fits.slice(0, 1) })).toBe(
      'Fits 1 occasion',
    )
  })
  it('uses the server message when nothing fits', () => {
    expect(fitsTitle({ ...READ, fits: [], message: 'Nothing fits.' })).toBe(
      'Nothing fits.',
    )
  })
  it('has its own words when there is no message either', () => {
    expect(fitsTitle({ ...READ, fits: [], message: null })).toBe(
      'No occasion this week suits its formality.',
    )
  })
})

describe('fitsTitle with no outfits', () => {
  it('counts only occasions with an outfit, else says so', () => {
    const none = READ.fits.map((f) => ({ ...f, outfits: [] }))
    expect(fitsTitle({ ...READ, fits: none })).toBe(
      'Suits 2 occasions, but nothing to wear it with yet',
    )
    expect(fitsTitle({ ...READ, fits: [none[0]] })).toBe(
      'Suits 1 occasion, but nothing to wear it with yet',
    )
    expect(fitsTitle({ ...READ, fits: [READ.fits[0], none[1]] })).toBe(
      'Fits 1 occasion',
    )
  })
})

describe('pairsLine', () => {
  it('lists the slots with their counts and notes relaxed steps', () => {
    expect(pairsLine(READ.fits[0].pairs)).toBe(
      'Pairs with 14 bottoms, 1 pair of shoes, no coats. Relaxed: formality widened.',
    )
  })
  it('is null with no pairs', () => {
    expect(pairsLine([])).toBeNull()
  })
  it('names an unknown relaxed step as it came', () => {
    expect(pairsLine([{ slot: 'top', count: 2, relaxed: ['odd_step'] }])).toBe(
      'Pairs with 2 tops. Relaxed: odd_step.',
    )
  })
})

describe('overlapTitle', () => {
  it('reads each case', () => {
    expect(overlapTitle(overlap(0))).toBe('Nothing like it owned')
    expect(overlapTitle(overlap(1))).toBe('You own 1 like it')
    expect(overlapTitle(overlap(2))).toBe('You own 2 like it')
    expect(overlapTitle(overlap(0, { key: null }))).toBe('Color not read')
  })
  it('summarises the key with the category label', () => {
    expect(overlapSummary(overlap(1))).toBe('navy top, formality 3')
    expect(overlapSummary(overlap(0, { key: null }))).toBe('')
  })
})

describe('gap lines', () => {
  it('titles each case', () => {
    expect(gapTitle(gap({ fills: true }))).toBe('Fills a gap')
    expect(gapTitle(gap({ fills: false }))).toBe('A gap it would not fill')
    expect(gapTitle(gap({ fills: false, matches: [] }))).toBe(
      'No recurring gap',
    )
  })
  it('reads plans_read, one and none', () => {
    expect(gapRead(5)).toBe('From 5 plans in the last 90 days')
    expect(gapRead(1)).toBe('From 1 plan in the last 90 days')
    expect(gapRead(0)).toBe('No plans in the last 90 days yet')
  })
  it('words the top stage by its machine key', () => {
    expect(topStageLine({ rule: 'formality', removed: 4 }, 'office')).toBe(
      '“fits Office” cut the most: about 4 pieces a plan.',
    )
    expect(topStageLine(null, 'office')).toBeNull()
  })
})

describe('readSummary', () => {
  it('joins the title and the three answers', () => {
    expect(readSummary(READ)).toBe(
      'Oxford shirt: fits 2 occasions, you own 2 like it, fills a gap',
    )
  })
  it('drops the title prefix when the title is null', () => {
    expect(readSummary({ ...READ, title: null })).toBe(
      'Fits 2 occasions, you own 2 like it, fills a gap',
    )
  })
  it('drops a hidden block', () => {
    expect(readSummary({ ...READ, overlap: null, gap: null })).toBe(
      'Oxford shirt: fits 2 occasions',
    )
  })
})
