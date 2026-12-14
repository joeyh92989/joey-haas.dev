import { describe, expect, it } from 'vitest'
import { validateRecipe } from './recipeSchema'
import { scaleIngredient } from './recipeScale'

const modules = import.meta.glob('../content/recipes/*.json', {
  eager: true,
  import: 'default',
})
const UNITS = [
  'tsp',
  'tbsp',
  'cup',
  'fl_oz',
  'ml',
  'l',
  'oz',
  'lb',
  'g',
  'kg',
  'clove',
  'can',
  'pinch',
  'whole',
]

const good = () => ({
  slug: 'test-dish',
  title: 'Test dish',
  summary: 'A test.',
  servings: 2,
  prepMin: 5,
  cookMin: 10,
  tags: ['test'],
  ingredients: [{ amount: 1, unit: 'cup', item: 'rice' }],
  steps: [{ id: 's1', text: 'Cook.' }],
})

describe('validateRecipe', () => {
  it('accepts a minimal and a full recipe', () => {
    expect(validateRecipe(good())).toEqual([])
    const full = {
      ...good(),
      yieldLabel: 'bowls',
      notes: ['n'],
      ingredients: [
        {
          group: 'Base',
          amount: 1,
          amountMax: 2,
          unit: 'cup',
          gramsPerUnit: 120,
          item: 'flour',
          prep: 'sifted',
          scalable: false,
        },
        { amount: null, unit: null, item: 'salt' },
      ],
      steps: [
        { id: 's1', text: 'Cook.', timerMin: 5 },
        { id: 's2', text: 'Rest.', timerMin: null },
      ],
    }
    expect(validateRecipe(full)).toEqual([])
  })

  /** @type {[string, (r: any) => void][]} */
  const bad = [
    ['non-object root', () => {}],
    ['missing required field', (r) => delete r.summary],
    ['empty title', (r) => (r.title = '')],
    ['unknown root key', (r) => (r.extra = 1)],
    ['bad slug', (r) => (r.slug = 'Bad_Slug')],
    ['slug with double hyphen', (r) => (r.slug = 'a--b')],
    ['zero servings', (r) => (r.servings = 0)],
    ['infinite servings', (r) => (r.servings = Infinity)],
    ['NaN servings', (r) => (r.servings = NaN)],
    ['fractional prepMin', (r) => (r.prepMin = 1.5)],
    ['negative cookMin', (r) => (r.cookMin = -1)],
    ['empty tags', (r) => (r.tags = [])],
    ['non-string tag', (r) => (r.tags = [1])],
    ['empty ingredients', (r) => (r.ingredients = [])],
    ['unknown ingredient key', (r) => (r.ingredients[0].colour = 'red')],
    ['missing item', (r) => delete r.ingredients[0].item],
    ['bad unit', (r) => (r.ingredients[0].unit = 'pint')],
    ['negative amount', (r) => (r.ingredients[0].amount = -1)],
    ['infinite amount', (r) => (r.ingredients[0].amount = Infinity)],
    [
      'amountMax with null amount',
      (r) => Object.assign(r.ingredients[0], { amount: null, amountMax: 2 }),
    ],
    ['amountMax below amount', (r) => (r.ingredients[0].amountMax = 0.5)],
    ['zero gramsPerUnit', (r) => (r.ingredients[0].gramsPerUnit = 0)],
    ['non-boolean scalable', (r) => (r.ingredients[0].scalable = 'no')],
    ['empty steps', (r) => (r.steps = [])],
    ['unknown step key', (r) => (r.steps[0].extra = 1)],
    ['empty step text', (r) => (r.steps[0].text = '')],
    ['fractional timerMin', (r) => (r.steps[0].timerMin = 1.5)],
    ['zero timerMin', (r) => (r.steps[0].timerMin = 0)],
    ['duplicate step ids', (r) => r.steps.push({ id: 's1', text: 'Again.' })],
    ['non-array notes', (r) => (r.notes = 'x')],
  ]
  it.each(bad)('rejects: %s', (name, mutate) => {
    const r = good()
    if (name === 'non-object root') {
      expect(validateRecipe(null).length).toBeGreaterThan(0)
      expect(validateRecipe([]).length).toBeGreaterThan(0)
      return
    }
    mutate(r)
    expect(validateRecipe(r).length).toBeGreaterThan(0)
  })
})

describe('shipped recipes', () => {
  const entries = Object.entries(modules)

  it('has at least three, with unique slugs matching their filenames', () => {
    expect(entries.length).toBeGreaterThanOrEqual(3)
    const slugs = entries.map(([, r]) => r.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    for (const [path, r] of entries) {
      expect(path.split('/').pop()).toBe(`${r.slug}.json`)
    }
  })

  it.each(entries)('%s validates and scales cleanly', (path, recipe) => {
    expect(validateRecipe(recipe)).toEqual([])
    for (const ing of recipe.ingredients) {
      for (const factor of [0.5, 1, 2]) {
        for (const system of ['imperial', 'metric']) {
          const { amount, unit } = scaleIngredient(ing, factor, system)
          if (ing.amount == null) continue
          expect(amount).toBeTruthy()
          expect(amount).not.toBe('0')
          expect(amount).not.toMatch(/NaN|Infinity|undefined/)
          if (unit !== null) expect(UNITS).toContain(unit)
        }
      }
    }
  })
})
