import { describe, expect, it } from 'vitest'
import { kitchen, recipeBySlug, recipes } from './kitchen.js'

describe('recipes', () => {
  it('lists the three recipes sorted by title', () => {
    expect(recipes).toHaveLength(3)
    const titles = recipes.map((r) => r.title)
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)))
  })
  it('finds a recipe by slug', () => {
    expect(recipeBySlug('cast-iron-skillet-cornbread')?.servings).toBe(8)
    expect(recipeBySlug('nope')).toBeUndefined()
  })
})

describe('kitchen words', () => {
  it('has the head titles and counts', () => {
    expect(kitchen.title).toBe('Kitchen')
    expect(kitchen.headTitle).toBe('Kitchen · Joey Haas')
    expect(kitchen.recipeHeadTitle('Chili')).toBe('Chili · Kitchen · Joey Haas')
    expect(kitchen.count(3, 3)).toBe('3 recipes')
    expect(kitchen.count(1, 3)).toBe('1 of 3 recipes')
    expect(kitchen.count(1, 1)).toBe('1 recipe')
  })
  it('has the cook-mode phrases', () => {
    expect(kitchen.wakeLockNote).toBe(
      'Your browser couldn’t keep the screen awake.',
    )
    expect(kitchen.progress(2, 4)).toBe('2 of 4 steps done')
    expect(kitchen.step(3)).toBe('Step 3')
    expect(kitchen.timer(22)).toBe('22 min')
    expect(kitchen.startOver).toBe('Start over')
  })
})
