// @ts-check
/**
 * Hand-written validator for the recipe JSON format (spike #911, D1). Kept
 * dependency-free: it runs in one test over the files in
 * `src/content/recipes/`, which is not worth a JSON-schema library.
 */

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const UNITS = [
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
const ROOT_KEYS = [
  'slug',
  'title',
  'summary',
  'servings',
  'yieldLabel',
  'prepMin',
  'cookMin',
  'tags',
  'ingredients',
  'steps',
  'notes',
]
const REQUIRED = [
  'slug',
  'title',
  'summary',
  'servings',
  'prepMin',
  'cookMin',
  'tags',
  'ingredients',
  'steps',
]
const INGREDIENT_KEYS = [
  'group',
  'amount',
  'amountMax',
  'unit',
  'gramsPerUnit',
  'item',
  'prep',
  'scalable',
]
const STEP_KEYS = ['id', 'text', 'timerMin']

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
/** @param {unknown} v @returns {v is number} */
const isPositive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0
/** @param {unknown} v @returns {v is string} */
const isNonEmptyString = (v) => typeof v === 'string' && v.length > 0

/**
 * @param {Record<string, unknown>} obj
 * @param {string[]} allowed
 * @param {string} where
 * @param {string[]} errors
 */
function rejectUnknown(obj, allowed, where, errors) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) errors.push(`${where}: unknown key "${key}"`)
  }
}

/**
 * @param {unknown} ing
 * @param {string} where
 * @param {string[]} errors
 */
function checkIngredient(ing, where, errors) {
  if (!isObject(ing)) {
    errors.push(`${where}: must be an object`)
    return
  }
  rejectUnknown(ing, INGREDIENT_KEYS, where, errors)
  if (!isNonEmptyString(ing.item))
    errors.push(`${where}.item: required non-empty string`)
  for (const key of ['group', 'prep']) {
    if (key in ing && typeof ing[key] !== 'string')
      errors.push(`${where}.${key}: must be a string`)
  }
  for (const key of ['amount', 'amountMax', 'gramsPerUnit']) {
    if (key in ing && ing[key] != null && !isPositive(ing[key])) {
      errors.push(`${where}.${key}: must be a finite number > 0 or null`)
    }
  }
  if (ing.amountMax != null) {
    if (ing.amount == null)
      errors.push(`${where}.amountMax: requires a non-null amount`)
    else if (
      isPositive(ing.amount) &&
      isPositive(ing.amountMax) &&
      ing.amountMax < ing.amount
    ) {
      errors.push(`${where}.amountMax: must be >= amount`)
    }
  }
  if (
    'unit' in ing &&
    ing.unit != null &&
    !UNITS.includes(/** @type {string} */ (ing.unit))
  ) {
    errors.push(`${where}.unit: must be null or one of ${UNITS.join(', ')}`)
  }
  if ('scalable' in ing && typeof ing.scalable !== 'boolean')
    errors.push(`${where}.scalable: must be a boolean`)
}

/**
 * @param {unknown} step
 * @param {string} where
 * @param {string[]} errors
 * @param {Set<string>} seen
 */
function checkStep(step, where, errors, seen) {
  if (!isObject(step)) {
    errors.push(`${where}: must be an object`)
    return
  }
  rejectUnknown(step, STEP_KEYS, where, errors)
  if (!isNonEmptyString(step.id))
    errors.push(`${where}.id: required non-empty string`)
  else if (seen.has(step.id)) errors.push(`${where}.id: duplicate "${step.id}"`)
  else seen.add(step.id)
  if (!isNonEmptyString(step.text))
    errors.push(`${where}.text: required non-empty string`)
  if ('timerMin' in step && step.timerMin != null) {
    if (
      !Number.isInteger(step.timerMin) ||
      /** @type {number} */ (step.timerMin) < 1
    ) {
      errors.push(`${where}.timerMin: must be an integer >= 1 or null`)
    }
  }
}

/**
 * Check a parsed recipe against the format. Empty array means valid.
 *
 * @param {unknown} recipe
 * @returns {string[]}
 */
export function validateRecipe(recipe) {
  /** @type {string[]} */
  const errors = []
  if (!isObject(recipe)) return ['recipe: must be an object']
  rejectUnknown(recipe, ROOT_KEYS, 'recipe', errors)
  for (const key of REQUIRED) {
    if (!(key in recipe)) errors.push(`recipe.${key}: required`)
  }
  if (
    'slug' in recipe &&
    !(typeof recipe.slug === 'string' && SLUG.test(recipe.slug))
  ) {
    errors.push('recipe.slug: must be lowercase words joined by single hyphens')
  }
  for (const key of ['title', 'summary']) {
    if (key in recipe && !isNonEmptyString(recipe[key]))
      errors.push(`recipe.${key}: must be a non-empty string`)
  }
  if ('yieldLabel' in recipe && typeof recipe.yieldLabel !== 'string')
    errors.push('recipe.yieldLabel: must be a string')
  if ('servings' in recipe && !isPositive(recipe.servings))
    errors.push('recipe.servings: must be a finite number > 0')
  for (const key of ['prepMin', 'cookMin']) {
    if (
      key in recipe &&
      !(
        Number.isInteger(recipe[key]) &&
        /** @type {number} */ (recipe[key]) >= 0
      )
    ) {
      errors.push(`recipe.${key}: must be an integer >= 0`)
    }
  }
  if ('tags' in recipe) {
    const tags = recipe.tags
    if (
      !Array.isArray(tags) ||
      tags.length < 1 ||
      !tags.every((t) => typeof t === 'string')
    ) {
      errors.push('recipe.tags: must be a non-empty array of strings')
    }
  }
  if ('notes' in recipe) {
    const notes = recipe.notes
    if (!Array.isArray(notes) || !notes.every((t) => typeof t === 'string')) {
      errors.push('recipe.notes: must be an array of strings')
    }
  }
  if ('ingredients' in recipe) {
    if (!Array.isArray(recipe.ingredients) || recipe.ingredients.length < 1) {
      errors.push('recipe.ingredients: must be a non-empty array')
    } else {
      recipe.ingredients.forEach((ing, i) =>
        checkIngredient(ing, `ingredients[${i}]`, errors),
      )
    }
  }
  if ('steps' in recipe) {
    if (!Array.isArray(recipe.steps) || recipe.steps.length < 1) {
      errors.push('recipe.steps: must be a non-empty array')
    } else {
      const seen = new Set()
      recipe.steps.forEach((step, i) =>
        checkStep(step, `steps[${i}]`, errors, seen),
      )
    }
  }
  return errors
}
