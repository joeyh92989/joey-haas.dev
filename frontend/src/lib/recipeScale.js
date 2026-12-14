// @ts-check
/**
 * Recipe scaling and unit conversion for /kitchen. Pure functions: an
 * ingredient as stored, a factor and a unit system in; display strings out.
 *
 * @typedef {'tsp' | 'tbsp' | 'cup' | 'fl_oz' | 'ml' | 'l' | 'oz' | 'lb' | 'g' | 'kg' | 'clove' | 'can' | 'pinch' | 'whole'} RecipeUnit
 * @typedef {object} RecipeIngredient
 * @property {number | null} [amount]
 * @property {number | null} [amountMax]
 * @property {RecipeUnit | null} [unit]
 * @property {number | null} [gramsPerUnit] grams per one stored unit
 * @property {boolean} [scalable]
 */

/** @type {[number, string][]} */
const FRACTIONS = [
  [0, ''],
  [1 / 8, '⅛'],
  [1 / 4, '¼'],
  [1 / 3, '⅓'],
  [3 / 8, '⅜'],
  [1 / 2, '½'],
  [5 / 8, '⅝'],
  [2 / 3, '⅔'],
  [3 / 4, '¾'],
  [7 / 8, '⅞'],
  [1, ''],
]
const FRACTION_TOLERANCE = 0.02

const COUNTABLE = new Set(['clove', 'whole', 'pinch', 'can'])
const METRIC_NATIVE = new Set(['g', 'kg', 'ml', 'l'])
const GRAMS = { oz: 28.35, lb: 453.6 }
const MILLILITRES = { cup: 236.6, tbsp: 14.8, tsp: 4.9, fl_oz: 29.6 }

/** One decimal, a trailing `.0` stripped. @param {number} n */
function oneDecimal(n) {
  return (Math.round(n * 10) / 10).toFixed(1).replace(/\.0$/, '')
}

/**
 * A quantity as a cook writes it: kitchen fractions when one is within
 * 0.02, else one decimal. A positive value never renders as "0".
 *
 * @param {number} value
 * @returns {string}
 */
export function formatFraction(value) {
  const whole = Math.floor(value)
  const frac = value - whole
  let best = FRACTIONS[0]
  for (const candidate of FRACTIONS) {
    if (Math.abs(candidate[0] - frac) < Math.abs(best[0] - frac))
      best = candidate
  }
  if (Math.abs(best[0] - frac) <= FRACTION_TOLERANCE) {
    if (best[0] === 1) return String(whole + 1)
    if (best[0] === 0) return whole > 0 ? String(whole) : value > 0 ? '⅛' : '0'
    return `${whole > 0 ? whole : ''}${best[1]}`
  }
  const decimal = oneDecimal(value)
  return decimal === '0' && value > 0 ? '⅛' : decimal
}

/** @param {number} n */
function roundMetric(n) {
  let r
  if (n < 10) r = Math.round(n * 2) / 2
  else if (n < 100) r = Math.round(n)
  else r = Math.round(n / 5) * 5
  return r > 0 || n <= 0 ? r : 0.5
}

/** @param {string} lo @param {string | null} hi */
function range(lo, hi) {
  return hi === null || hi === lo ? lo : `${lo}–${hi}`
}

/**
 * @param {number} amount
 * @param {number | null} max
 * @param {string} unit
 * @param {(n: number) => string} fmt
 */
function out(amount, max, unit, fmt) {
  return { amount: range(fmt(amount), max === null ? null : fmt(max)), unit }
}

/**
 * Scale one ingredient and express it in a unit system.
 *
 * @param {RecipeIngredient & { unit?: RecipeUnit | null }} ing
 * @param {0.5 | 1 | 2} factor
 * @param {'imperial' | 'metric'} system
 * @returns {{ amount: string | null, unit: string | null }}
 */
export function scaleIngredient(ing, factor, system) {
  const unit = ing.unit ?? null
  if (ing.amount == null) return { amount: null, unit }
  const effective = ing.scalable === false ? 1 : factor
  let amount = ing.amount * effective
  let max = ing.amountMax == null ? null : ing.amountMax * effective

  if (unit === null || COUNTABLE.has(unit)) {
    return out(amount, max, /** @type {string} */ (unit), formatFraction)
  }

  // Metric target: metric-native units, any system; imperial units in metric.
  if (METRIC_NATIVE.has(unit) || system === 'metric') {
    /** @type {number} */
    let perUnit
    /** @type {string} */
    let base
    if (unit === 'kg') [perUnit, base] = [1000, 'g']
    else if (unit === 'l') [perUnit, base] = [1000, 'ml']
    else if (unit === 'g' || unit === 'ml') [perUnit, base] = [1, unit]
    else if (ing.gramsPerUnit) [perUnit, base] = [ing.gramsPerUnit, 'g']
    else if (unit === 'oz' || unit === 'lb')
      [perUnit, base] = [GRAMS[unit], 'g']
    else [perUnit, base] = [MILLILITRES[unit], 'ml']
    amount = roundMetric(amount * perUnit)
    max = max === null ? null : roundMetric(max * perUnit)
    if (amount >= 1000) {
      amount /= 1000
      if (max !== null) max /= 1000
      base = base === 'g' ? 'kg' : 'l'
    }
    return out(amount, max, base, oneDecimal)
  }

  // Imperial: normalise on the low bound until stable; the high bound follows.
  /** @type {string} */
  let u = unit
  const step = (/** @type {string} */ to, /** @type {number} */ k) => {
    u = to
    amount *= k
    if (max !== null) max *= k
  }
  for (let guard = 0; guard < 8; guard++) {
    if (u === 'tsp' && amount >= 3) step('tbsp', 1 / 3)
    else if (u === 'tbsp' && amount >= 4) step('cup', 1 / 16)
    else if (u === 'cup' && amount < 0.25) step('tbsp', 16)
    else if (u === 'tbsp' && amount < 1) step('tsp', 3)
    else if (u === 'oz' && amount >= 16) step('lb', 1 / 16)
    else break
  }
  return out(amount, max, u, formatFraction)
}
