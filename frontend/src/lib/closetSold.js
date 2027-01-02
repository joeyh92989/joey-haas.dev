// @ts-check
import { adminCopy } from '../content/adminCopy.js'

// Mark sold's price (#1343): the typed text going out, the toast's words
// coming back. Text and digits only, so no float rounds a cent.

// What a number field can hold, less exponents.
const NUMBER = /^(-?)(\d*)(?:\.(\d*))?$/

/**
 * The "Sold for" field's text as the price to send: two decimals, above 0, at
 * most 999999.99.
 *
 * @param {string} text The input's value.
 * @param {boolean} badInput The browser holds text it couldn't read, and then
 *   the value is ''. That is refused, never sent as "no price".
 * @returns {{price: string | null} | {error: string}} `price` null when the
 *   field is empty.
 */
export function readPrice(text, badInput) {
  const words = adminCopy.closetSold
  const raw = text.trim()
  if (raw === '' && !badInput) return { price: null }
  const match = NUMBER.exec(raw)
  if (!match || !/\d/.test(raw)) return { error: words.notNumber }
  const [, minus, whole, fraction = ''] = match
  if (minus || !/[1-9]/.test(raw)) return { error: words.zero }
  if (fraction.length > 2) return { error: words.cents }
  const dollars = whole.replace(/^0+/, '') || '0'
  if (dollars.length > 6) return { error: words.tooBig }
  return { price: `${dollars}.${fraction.padEnd(2, '0')}` }
}

/**
 * The cache key of a gone piece's current sale (#1345), which is also the path
 * that reads and writes it.
 *
 * @param {string} id The garment's.
 * @returns {readonly [string]}
 */
export function saleKey(id) {
  return [`/api/closet/garments/${id}/sale`]
}

/** "1234567.80" as "$1,234,567.80". @param {string} price */
export function dollarWords(price) {
  const [whole, cents] = price.split('.')
  return `$${whole.replace(/\B(?=(\d{3})+$)/g, ',')}.${cents}`
}

/**
 * The toast's words after `/sold`. An older API ignores the body, so a price
 * that was sent and is not in the answer was not saved.
 *
 * @param {string} name The garment's name.
 * @param {string | null} sent The price sent, if any.
 * @param {{sold_price?: string | null}} answer
 */
export function soldWords(name, sent, answer) {
  if (answer.sold_price != null)
    return adminCopy.closetSold.sold(name, dollarWords(answer.sold_price))
  if (sent !== null) return adminCopy.closetSold.priceLost
  return adminCopy.closetSold.sold(name)
}
