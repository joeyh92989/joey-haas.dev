import { describe, expect, it } from 'vitest'
import { fitTitle, padNumber } from './spineText.js'

const measure = (text, size) => text.length * size * 0.5

describe('padNumber', () => {
  it('zero-pads to three digits', () => {
    expect(padNumber(7)).toBe('007')
    expect(padNumber(42)).toBe('042')
    expect(padNumber(109)).toBe('109')
  })
  it('does not truncate longer numbers', () => {
    expect(padNumber(1234)).toBe('1234')
  })
  it('honours a width and tolerates a missing number', () => {
    expect(padNumber(5, 2)).toBe('05')
    expect(padNumber(undefined)).toBe('')
    expect(padNumber(null)).toBe('')
  })
})

describe('fitTitle', () => {
  const base = { measure, maxWidth: 400, maxLines: 2 }

  it('puts a short title on one line at the largest size', () => {
    expect(fitTitle('Hades', base)).toEqual({ lines: ['Hades'], size: 40 })
  })

  it('wraps a long title to two lines at a space', () => {
    // 28 chars: one line needs size <= 28.57 only if it fits; 400/(28*.5)=28.6
    const r = fitTitle('Alpha Beta Gamma Delta Omega', {
      ...base,
      maxWidth: 300,
    })
    expect(r.lines.length).toBe(2)
    expect(r.lines.join(' ')).toBe('Alpha Beta Gamma Delta Omega')
    for (const l of r.lines) expect(measure(l, r.size)).toBeLessThanOrEqual(300)
  })

  it('prefers the largest size that fits', () => {
    const r = fitTitle('aaaa bbbb', { ...base, maxWidth: 100 })
    // one line: 9*s*.5 <= 100 -> s <= 22.2 (22); two lines: 4*s*.5 <= 100 -> s <= 50 (40)
    expect(r.size).toBe(40)
    expect(r.lines).toEqual(['aaaa', 'bbbb'])
  })

  it('shrinks a very long title', () => {
    const r = fitTitle('one two three four five six seven', {
      ...base,
      maxWidth: 260,
    })
    expect(r.size).toBeLessThan(40)
    expect(r.lines.length).toBeLessThanOrEqual(2)
    for (const l of r.lines) expect(measure(l, r.size)).toBeLessThanOrEqual(260)
  })

  it('ellipsises a word too long at the smallest size, never mid-word broken', () => {
    const r = fitTitle('Supercalifragilisticexpialidocious Go', {
      ...base,
      maxWidth: 100,
    })
    expect(r.size).toBe(18)
    expect(r.lines[0].endsWith('…')).toBe(true)
    expect(r.lines.length).toBeLessThanOrEqual(2)
    for (const l of r.lines) expect(measure(l, 18)).toBeLessThanOrEqual(100)
  })

  it('ellipsises the last line when the words overflow the line count', () => {
    const r = fitTitle('aa bb cc dd ee ff gg hh ii jj kk ll', {
      ...base,
      maxWidth: 60,
    })
    expect(r.lines.length).toBe(2)
    expect(r.lines[1].endsWith('…')).toBe(true)
    for (const l of r.lines) expect(measure(l, r.size)).toBeLessThanOrEqual(60)
  })

  it('never returns a line wider than maxWidth', () => {
    for (const t of [
      'A',
      'The Legend of Zelda: Tears of the Kingdom',
      'Xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
      'a b c d e f g h i j k l m n o p',
    ]) {
      const r = fitTitle(t, { ...base, maxWidth: 120 })
      for (const l of r.lines)
        expect(measure(l, r.size)).toBeLessThanOrEqual(120)
    }
  })

  it('handles an empty or missing title', () => {
    expect(fitTitle('', base).lines).toEqual([])
    expect(fitTitle('   ', base).lines).toEqual([])
    expect(fitTitle(undefined, base).lines).toEqual([])
  })

  it('accepts custom sizes', () => {
    expect(fitTitle('Hi', { ...base, sizes: [30, 20] }).size).toBe(30)
  })

  it('drops whole words, not letters, to fit the ellipsis', () => {
    const r = fitTitle('alpha beta gamma delta epsilon zeta eta theta', {
      ...base,
      maxWidth: 100,
      maxLines: 2,
      sizes: [20],
    })
    expect(r.lines.length).toBe(2)
    const last = r.lines[1]
    expect(last.endsWith('…')).toBe(true)
    for (const word of last.slice(0, -1).split(' ').filter(Boolean)) {
      expect(
        'alpha beta gamma delta epsilon zeta eta theta'.split(' '),
      ).toContain(word)
    }
    for (const l of r.lines) expect(measure(l, 20)).toBeLessThanOrEqual(100)
  })
})
