// @ts-check
/**
 * Small pure helpers for the /kitchen pages: words for tags, units and
 * times, ingredient grouping and step progress.
 */
import { formatFraction } from './recipeScale.js'

/** @param {string} tag */
export function tagWord(tag) {
  const spaced = tag.replace(/-/g, ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** @type {Record<string, string>} */
const PLURALS = {
  cup: 'cups',
  clove: 'cloves',
  can: 'cans',
  pinch: 'pinches',
}

/**
 * The unit as written beside an amount. Singular for exactly 1, a lone
 * vulgar fraction under 1 and a decimal under 1; a range or no amount is
 * plural.
 *
 * @param {string | null | undefined} unit
 * @param {string | null} amount `scaleIngredient`'s amount string
 * @returns {string}
 */
export function unitWord(unit, amount) {
  if (!unit || unit === 'whole') return ''
  if (unit === 'fl_oz') return 'fl oz'
  const plural = PLURALS[unit]
  if (!plural) return unit
  const singular =
    amount === '1' ||
    (amount !== null && /^[¼-¾⅐-⅞]$/u.test(amount)) ||
    (amount !== null && /^0\.\d+$/.test(amount))
  return singular ? unit : plural
}

/** @param {string} slug */
export function recipePath(slug) {
  return `/kitchen/${slug}/`
}

/**
 * @param {string | undefined} label
 * @param {string} amount
 */
export function yieldWord(label, amount) {
  const word = label ?? 'servings'
  return amount === '1' ? word.replace(/s$/, '') : word
}

/**
 * @param {{ id: string }[]} steps
 * @param {Set<string>} checked
 */
export function doneCount(steps, checked) {
  return steps.filter((s) => checked.has(s.id)).length
}

/**
 * @param {{ tags: string[] }[]} recipes
 * @returns {{ value: string, label: string, count: number }[]}
 */
export function tagCounts(recipes) {
  /** @type {Map<string, number>} */
  const counts = new Map()
  for (const r of recipes)
    for (const t of r.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
  return [...counts]
    .map(([value, count]) => ({ value, label: tagWord(value), count }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

/** @param {number} n */
export function minutes(n) {
  if (n < 60) return `${n} min`
  const m = n % 60
  return `${Math.floor(n / 60)} hr${m ? ` ${m} min` : ''}`
}

/**
 * @template {{ group?: string }} T
 * @param {T[]} ingredients
 * @returns {{ group: string | null, items: T[] }[]}
 */
export function ingredientGroups(ingredients) {
  /** @type {Map<string | null, T[]>} */
  const groups = new Map()
  for (const ing of ingredients) {
    const key = ing.group ?? null
    const items = groups.get(key)
    if (items) items.push(ing)
    else groups.set(key, [ing])
  }
  return [...groups].map(([group, items]) => ({ group, items }))
}

/**
 * @param {number} servings
 * @param {number} factor
 */
export function servingsAt(servings, factor) {
  return formatFraction(servings * factor)
}
