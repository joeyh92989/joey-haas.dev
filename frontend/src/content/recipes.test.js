import { describe, expect, it } from 'vitest'
import { recipeBySlug, recipes } from './recipes.js'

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
