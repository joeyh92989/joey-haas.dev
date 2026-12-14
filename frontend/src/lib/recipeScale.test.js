import { describe, expect, it } from 'vitest'
import { formatFraction, scaleIngredient } from './recipeScale'

describe('formatFraction', () => {
  it.each([
    [1.5, '1½'],
    [0.375, '⅜'],
    [0.333, '⅓'],
    [2, '2'],
    [0.99, '1'],
    [1.45, '1.5'],
    [0.625, '⅝'],
    [0.75, '¾'],
    [2.67, '2⅔'],
    [0.1, '0.1'],
    [0.04, '⅛'],
    [0.125, '⅛'],
    [2.04, '2'],
  ])('%s -> %s', (value, text) => {
    expect(formatFraction(value)).toBe(text)
  })

  it('never renders a positive value as 0', () => {
    for (let v = 0.001; v < 0.2; v += 0.003)
      expect(formatFraction(v)).not.toBe('0')
  })
})

const s = (ing, f, sys) => scaleIngredient(ing, f, sys)

describe('scaleIngredient', () => {
  it('scales and formats imperial amounts', () => {
    expect(s({ amount: 1, unit: 'cup' }, 2, 'imperial')).toEqual({
      amount: '2',
      unit: 'cup',
    })
    expect(s({ amount: 0.75, unit: 'cup' }, 0.5, 'imperial')).toEqual({
      amount: '⅜',
      unit: 'cup',
    })
  })

  it('null amount passes the unit through', () => {
    expect(s({ amount: null, unit: null }, 2, 'metric')).toEqual({
      amount: null,
      unit: null,
    })
    expect(s({ amount: null, unit: 'pinch' }, 2, 'imperial')).toEqual({
      amount: null,
      unit: 'pinch',
    })
  })

  it('scalable:false ignores the factor', () => {
    expect(
      s({ amount: 2, unit: 'tbsp', scalable: false }, 2, 'imperial'),
    ).toEqual({ amount: '2', unit: 'tbsp' })
  })

  it('countable units never convert, even with gramsPerUnit', () => {
    expect(
      s({ amount: 3, unit: 'clove', gramsPerUnit: 5 }, 2, 'metric'),
    ).toEqual({ amount: '6', unit: 'clove' })
    expect(s({ amount: 1, unit: 'can' }, 0.5, 'metric')).toEqual({
      amount: '½',
      unit: 'can',
    })
  })

  it('normalises imperial units in sequence', () => {
    expect(s({ amount: 2, unit: 'tsp' }, 2, 'imperial')).toEqual({
      amount: '1⅓',
      unit: 'tbsp',
    })
    expect(s({ amount: 2, unit: 'tbsp' }, 2, 'imperial')).toEqual({
      amount: '¼',
      unit: 'cup',
    })
    expect(s({ amount: 0.25, unit: 'cup' }, 0.5, 'imperial')).toEqual({
      amount: '2',
      unit: 'tbsp',
    })
    expect(s({ amount: 1, unit: 'tbsp' }, 0.5, 'imperial')).toEqual({
      amount: '1½',
      unit: 'tsp',
    })
    expect(s({ amount: 10, unit: 'oz' }, 2, 'imperial')).toEqual({
      amount: '1¼',
      unit: 'lb',
    })
    expect(s({ amount: 0.5, unit: 'cup' }, 0.5, 'imperial')).toEqual({
      amount: '¼',
      unit: 'cup',
    })
    expect(s({ amount: 1, unit: 'cup' }, 0.5, 'imperial')).toEqual({
      amount: '½',
      unit: 'cup',
    })
    expect(s({ amount: 0.25, unit: 'tsp' }, 0.5, 'imperial')).toEqual({
      amount: '⅛',
      unit: 'tsp',
    })
  })

  it('thresholds use the low bound; the high bound follows into the same unit', () => {
    expect(s({ amount: 2, amountMax: 4, unit: 'tsp' }, 1, 'imperial')).toEqual({
      amount: '2–4',
      unit: 'tsp',
    })
    expect(s({ amount: 3, amountMax: 4, unit: 'tsp' }, 1, 'imperial')).toEqual({
      amount: '1–1⅓',
      unit: 'tbsp',
    })
  })

  it('renders ranges with an en dash and collapses equal bounds', () => {
    expect(s({ amount: 1, amountMax: 2, unit: 'cup' }, 2, 'imperial')).toEqual({
      amount: '2–4',
      unit: 'cup',
    })
    expect(
      s({ amount: 1, amountMax: 1.01, unit: 'cup' }, 1, 'imperial'),
    ).toEqual({ amount: '1', unit: 'cup' })
  })

  it('converts imperial to metric from the stored unit', () => {
    expect(s({ amount: 1, unit: 'cup' }, 1, 'metric')).toEqual({
      amount: '235',
      unit: 'ml',
    })
    expect(s({ amount: 1, unit: 'tbsp' }, 1, 'metric')).toEqual({
      amount: '15',
      unit: 'ml',
    })
    expect(s({ amount: 1, unit: 'tsp' }, 1, 'metric')).toEqual({
      amount: '5',
      unit: 'ml',
    })
    expect(s({ amount: 2, unit: 'fl_oz' }, 1, 'metric')).toEqual({
      amount: '59',
      unit: 'ml',
    })
    expect(s({ amount: 8, unit: 'oz' }, 1, 'metric')).toEqual({
      amount: '225',
      unit: 'g',
    })
    expect(s({ amount: 1, unit: 'lb' }, 1, 'metric')).toEqual({
      amount: '455',
      unit: 'g',
    })
  })

  it('metric does not inherit imperial normalisation', () => {
    // 2 tsp at 2x is 4 tsp: metric reads 4 x 4.9 ml, not tbsp rounding.
    expect(s({ amount: 2, unit: 'tsp' }, 2, 'metric')).toEqual({
      amount: '20',
      unit: 'ml',
    })
  })

  it('gramsPerUnit gives grams per stored unit', () => {
    expect(
      s({ amount: 1.5, unit: 'cup', gramsPerUnit: 120 }, 1, 'metric'),
    ).toEqual({ amount: '180', unit: 'g' })
    expect(
      s({ amount: 1.5, unit: 'cup', gramsPerUnit: 120 }, 1, 'imperial'),
    ).toEqual({ amount: '1½', unit: 'cup' })
  })

  it('rounds metric: <10 to 0.5, <100 to integer, else to 5', () => {
    expect(s({ amount: 1, unit: 'tsp' }, 0.5, 'metric')).toEqual({
      amount: '2.5',
      unit: 'ml',
    })
    expect(s({ amount: 3, unit: 'tbsp' }, 1, 'metric')).toEqual({
      amount: '44',
      unit: 'ml',
    })
    expect(s({ amount: 1, unit: 'cup' }, 1, 'metric').amount).toBe('235')
  })

  it('promotes to kg and l after rounding, one decimal', () => {
    expect(s({ amount: 3, unit: 'lb' }, 1, 'metric')).toEqual({
      amount: '1.4',
      unit: 'kg',
    })
    expect(s({ amount: 4, unit: 'cup' }, 1, 'metric')).toEqual({
      amount: '945',
      unit: 'ml',
    })
    expect(s({ amount: 5, unit: 'cup' }, 1, 'metric')).toEqual({
      amount: '1.2',
      unit: 'l',
    })
    expect(s({ amount: 500, unit: 'g' }, 2, 'metric')).toEqual({
      amount: '1',
      unit: 'kg',
    })
  })

  it('metric-native units stay metric in imperial', () => {
    expect(s({ amount: 250, unit: 'g' }, 1, 'imperial')).toEqual({
      amount: '250',
      unit: 'g',
    })
    expect(s({ amount: 1, unit: 'kg' }, 0.5, 'imperial')).toEqual({
      amount: '500',
      unit: 'g',
    })
    expect(s({ amount: 1.5, unit: 'l' }, 1, 'imperial')).toEqual({
      amount: '1.5',
      unit: 'l',
    })
  })

  it('metric range follows the unit chosen on the low bound', () => {
    expect(s({ amount: 900, amountMax: 1200, unit: 'g' }, 1, 'metric')).toEqual(
      { amount: '900–1200', unit: 'g' },
    )
    expect(
      s({ amount: 1000, amountMax: 1200, unit: 'g' }, 1, 'metric'),
    ).toEqual({ amount: '1–1.2', unit: 'kg' })
  })

  it('a tiny metric amount never renders 0', () => {
    expect(s({ amount: 0.01, unit: 'tsp' }, 0.5, 'metric').amount).toBe('0.5')
  })

  it('unitless amounts scale with fractions', () => {
    expect(s({ amount: 1.5, unit: null }, 2, 'metric')).toEqual({
      amount: '3',
      unit: null,
    })
  })
  it('uses gramsPerUnit for a quarter cup at half scale (15 g)', () => {
    expect(
      s({ amount: 0.25, unit: 'cup', gramsPerUnit: 120 }, 0.5, 'metric'),
    ).toEqual({ amount: '15', unit: 'g' })
  })

  it('3 tsp doubled is 29 ml, not 30', () => {
    expect(s({ amount: 3, unit: 'tsp' }, 2, 'metric')).toEqual({
      amount: '29',
      unit: 'ml',
    })
  })

  it('imperial rolls over at the tsp/tbsp/cup boundaries', () => {
    expect(s({ amount: 6, unit: 'tsp' }, 2, 'imperial')).toEqual({
      amount: '¼',
      unit: 'cup',
    })
    expect(s({ amount: 0.0625, unit: 'cup' }, 0.5, 'imperial')).toEqual({
      amount: '1½',
      unit: 'tsp',
    })
  })

  it('998 g rounds up to 1 kg', () => {
    expect(s({ amount: 998, unit: 'g' }, 1, 'metric')).toEqual({
      amount: '1',
      unit: 'kg',
    })
  })
})
