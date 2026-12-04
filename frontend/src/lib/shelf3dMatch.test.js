import { describe, expect, it } from 'vitest'
import { dimColor, isMatched, matchSet } from './shelf3dMatch.js'

describe('matchSet', () => {
  it('is null when nothing is filtered, so everything matches', () => {
    expect(matchSet([{ id: 'a' }], false)).toBeNull()
  })

  it('is the set of visible ids when filtered', () => {
    const set = matchSet([{ id: 'a' }, { id: 'b' }], true)
    expect(set).toEqual(new Set(['a', 'b']))
  })

  it('is an empty set when filtered and nothing is visible', () => {
    expect(matchSet([], true)).toEqual(new Set())
  })
})

describe('isMatched', () => {
  it('matches everything for a null set', () => {
    expect(isMatched(null, 'x')).toBe(true)
  })

  it('matches only members of a set', () => {
    const set = new Set(['a'])
    expect(isMatched(set, 'a')).toBe(true)
    expect(isMatched(set, 'b')).toBe(false)
  })
})

describe('dimColor', () => {
  it('returns the color at 0 and the background at 1', () => {
    expect(dimColor('#ff0000', '#000000', 0)).toBe('#ff0000')
    expect(dimColor('#ff0000', '#00ff00', 1)).toBe('#00ff00')
  })

  it('mixes linearly in sRGB and rounds', () => {
    expect(dimColor('#ffffff', '#000000', 0.5)).toBe('#808080')
    expect(dimColor('#c8a064', '#000000', 0.25)).toBe('#96784b')
  })

  it('accepts #rgb shorthand and case-insensitive hex', () => {
    expect(dimColor('#fff', '#000', 0.5)).toBe('#808080')
    expect(dimColor('#ABC', '#aabbcc', 0.3)).toBe('#aabbcc')
  })
})
