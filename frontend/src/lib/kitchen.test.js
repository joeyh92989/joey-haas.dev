import { describe, expect, it } from 'vitest'
import {
  doneCount,
  ingredientGroups,
  minutes,
  recipePath,
  servingsAt,
  tagCounts,
  tagWord,
  unitWord,
  yieldWord,
} from './kitchen.js'
import { recipes } from '../content/recipes.js'

describe('tagWord', () => {
  it('spaces hyphens and capitalises the first letter', () => {
    expect(tagWord('sheet-pan')).toBe('Sheet pan')
    expect(tagWord('vegan')).toBe('Vegan')
  })
})

describe('unitWord', () => {
  it('is singular for 1, a lone fraction under 1 and a decimal under 1', () => {
    expect(unitWord('cup', '1')).toBe('cup')
    expect(unitWord('cup', '½')).toBe('cup')
    expect(unitWord('cup', '0.5')).toBe('cup')
    expect(unitWord('pinch', '1')).toBe('pinch')
  })
  it('is plural for other amounts, ranges and a null amount', () => {
    expect(unitWord('cup', '1½')).toBe('cups')
    expect(unitWord('cup', '2')).toBe('cups')
    expect(unitWord('clove', '1–2')).toBe('cloves')
    expect(unitWord('can', null)).toBe('cans')
    expect(unitWord('pinch', '2')).toBe('pinches')
  })
  it('leaves measures unchanged and names fl oz', () => {
    for (const u of ['tsp', 'tbsp', 'oz', 'lb', 'g', 'kg', 'ml', 'l'])
      expect(unitWord(u, '2')).toBe(u)
    expect(unitWord('fl_oz', '2')).toBe('fl oz')
  })
  it('is empty for whole and null', () => {
    expect(unitWord('whole', '2')).toBe('')
    expect(unitWord(null, '2')).toBe('')
  })
})

describe('recipePath', () => {
  it('builds the page path', () => {
    expect(recipePath('a-b')).toBe('/kitchen/a-b/')
  })
})

describe('yieldWord', () => {
  it('drops the plural for one', () => {
    expect(yieldWord('bowls', '1')).toBe('bowl')
  })
  it('defaults to servings', () => {
    expect(yieldWord(undefined, '4')).toBe('servings')
    expect(yieldWord(undefined, '1')).toBe('serving')
  })
})

describe('doneCount', () => {
  it('counts only ticks that are steps of the recipe', () => {
    const steps = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(doneCount(steps, new Set(['a', 'c', 'stale']))).toBe(2)
    expect(doneCount(steps, new Set())).toBe(0)
  })
})

describe('tagCounts', () => {
  it('lists every tag by label with its count', () => {
    const counts = tagCounts(recipes)
    expect(counts.map((t) => t.label)).toEqual(
      [...counts.map((t) => t.label)].sort(),
    )
    expect(counts.find((t) => t.value === 'weeknight')).toEqual({
      value: 'weeknight',
      label: 'Weeknight',
      count: 2,
    })
    expect(counts.find((t) => t.value === 'sheet-pan')).toEqual({
      value: 'sheet-pan',
      label: 'Sheet pan',
      count: 1,
    })
    expect(counts).toHaveLength(7)
  })
})

describe('minutes', () => {
  it('formats minutes and hours', () => {
    expect(minutes(0)).toBe('0 min')
    expect(minutes(10)).toBe('10 min')
    expect(minutes(60)).toBe('1 hr')
    expect(minutes(75)).toBe('1 hr 15 min')
  })
})

describe('ingredientGroups', () => {
  it('groups in order of first use, joining non-consecutive entries', () => {
    const a = { group: 'Dry', item: 'a' }
    const b = { group: 'Wet', item: 'b' }
    const c = { group: 'Dry', item: 'c' }
    const d = { item: 'd' }
    const e = { group: '', item: 'e' }
    expect(ingredientGroups([a, b, c, d, e])).toEqual([
      { group: 'Dry', items: [a, c] },
      { group: 'Wet', items: [b] },
      { group: null, items: [d, e] },
    ])
  })
})

describe('servingsAt', () => {
  it('scales the servings', () => {
    expect(servingsAt(4, 0.5)).toBe('2')
    expect(servingsAt(3, 0.5)).toBe('1½')
    expect(servingsAt(8, 2)).toBe('16')
  })
})
