// @ts-check

/**
 * What a resale listing says about a garment, from what the closet already
 * knows. The product record's title and the store price are never written
 * into it.
 */

/** The share of the price paid, or of the store price, that is suggested. */
export const RATE_PERCENT = 35

/** The lowest suggestion, unless the garment cost less than this. */
export const FLOOR_DOLLARS = 5

/**
 * The `GarmentOut` fields a listing reads.
 *
 * @typedef {object} ListingGarment
 * @property {string|null} [name]
 * @property {string|null} [subtype]
 * @property {string|null} [brand]
 * @property {string|null} [color_name] The store's wording.
 * @property {string|null} [primary_color]
 * @property {string|null} [size]
 * @property {string|null} [material]
 * @property {string|null} [pattern]
 * @property {string|null} [notes]
 * @property {string|null} [paid] A decimal string.
 * @property {string|null} [product_price] A decimal string.
 */

/**
 * @typedef {object} ListingFacts
 * @property {string|null} name The garment's own name; no stand-in.
 * @property {string|null} brand
 * @property {string|null} color
 * @property {string|null} size
 * @property {string|null} material
 * @property {string|null} pattern
 * @property {string|null} notes
 */

/**
 * @typedef {'brand'|'color'|'size'|'material'|'notes'} MissingFact
 */

/**
 * `source` is which price the figure came from. `basis` is `rate` when the
 * base is large enough to call the figure 35% of it, else `from`: the floor
 * or the price itself may have decided it.
 *
 * @typedef {{kind: 'price', amount: number, source: 'paid'|'store',
 *   basis: 'rate'|'from'} | {kind: 'ask'}} SuggestedPrice
 */

/**
 * Each fact, or null where the garment has none.
 *
 * @param {ListingGarment} garment
 * @param {string|null} [size] The profile's size for the category; the
 *   garment's own always wins.
 * @returns {ListingFacts}
 */
export function listingFacts(garment, size) {
  return {
    name: garment.name || null,
    brand: garment.brand || null,
    color: garment.color_name || garment.primary_color || null,
    size: garment.size || size || null,
    material: garment.material || null,
    pattern: garment.pattern || null,
    notes: garment.notes || null,
  }
}

/**
 * Whether `text` holds `phrase` as whole words, ignoring case: a colour
 * "Red" is not in "Tailored". A curly apostrophe matches a straight one.
 *
 * @param {string} text
 * @param {string} phrase
 */
function contains(text, phrase) {
  const plain = (/** @type {string} */ value) => value.replaceAll('’', "'")
  const literal = plain(phrase).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(
    `(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}])`,
    'iu',
  ).test(plain(text))
}

/**
 * The title and description to copy. A missing fact is left out of both.
 *
 * @param {ListingGarment} garment
 * @param {string|null} [size] As for `listingFacts`.
 * @returns {{title: string|null, description: string,
 *   missing: MissingFact[]}} `title` is null when the garment has neither a
 *   name nor a subtype.
 */
export function listingDraft(garment, size) {
  const facts = listingFacts(garment, size)

  const noun = facts.name || garment.subtype || null
  const unsaid = (/** @type {string|null} */ phrase) =>
    noun && phrase && !contains(noun, phrase) ? phrase : null
  const title = noun
    ? [
        unsaid(facts.brand),
        noun,
        unsaid(facts.color),
        // A name such as "Chinos Size 32" already states it.
        unsaid(facts.size && `Size ${facts.size}`),
      ]
        .filter(Boolean)
        .join(' ')
    : null

  const pattern =
    facts.pattern?.toLowerCase() === 'solid' ? null : facts.pattern
  const lines = [
    ['Brand', facts.brand],
    ['Color', facts.color],
    ['Size', facts.size],
    ['Material', facts.material],
    ['Pattern', pattern],
  ]
    .filter(([, value]) => value)
    .map(([label, value]) => `${label}: ${value}`)
    .join('\n')
  const condition = facts.notes && `Condition: ${facts.notes}`
  const description = [lines, condition].filter(Boolean).join('\n\n')

  /** @type {MissingFact[]} */
  const named = ['brand', 'color', 'size', 'material', 'notes']
  return { title, description, missing: named.filter((key) => !facts[key]) }
}

/**
 * The suggested asking price in whole dollars: 35% of the price paid, else of
 * the store price, at least $5 and never more than that price.
 *
 * @param {ListingGarment} garment
 * @returns {SuggestedPrice|null} `ask` when neither price is known; null when
 *   the price is under $1, so there is no figure and nothing to ask.
 */
export function suggestedPrice(garment) {
  // `??`, so a recorded zero is not replaced by the store price.
  const base = garment.paid ?? garment.product_price ?? null
  if (base === null) return { kind: 'ask' }

  // Whole cents, so the rate never rounds down on a binary fraction.
  const cents = Math.round(Number(base) * 100)
  if (cents < 100) return null

  const atRate = Math.round((cents * RATE_PERCENT) / 10000)
  const amount = Math.min(
    Math.max(atRate, FLOOR_DOLLARS),
    Math.floor(cents / 100),
  )
  // The smallest base whose 35% reaches the $5 floor, in whole dollars: $15.
  const rateFrom = Math.ceil((FLOOR_DOLLARS * 100) / RATE_PERCENT) * 100
  return {
    kind: 'price',
    amount,
    source: garment.paid != null ? 'paid' : 'store',
    basis: cents >= rateFrom ? 'rate' : 'from',
  }
}
