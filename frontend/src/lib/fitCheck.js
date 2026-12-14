// @ts-check
/**
 * The fit check's words: pure formatting of a `FitCheckOut`
 * (backend/closet_fitcheck_schemas.py) into the lines the Match this sheet
 * shows (#844). The server sends machine keys (occasion, band, rule, slot);
 * every one is turned into words here, and a null is dropped, never printed.
 */
import { adminCopy } from '../content/adminCopy.js'
import { INSIGHTS, bandWords, ruleWords } from '../content/closetInsights.js'
import { OCCASION_LABELS, categoryLabel } from './closet.js'

const copy = adminCopy.closetToday
const STEPS = copy.funnel.relaxedSteps

/** The resolver's fallback title, in British spelling. */
const NO_COLOUR_LISTED = 'No colour listed'

/**
 * Fills `{name}` placeholders.
 *
 * @param {string} template
 * @param {Record<string, string|number>} values
 */
export function fill(template, values) {
  return template.replace(/\{(\w+)\}/g, (whole, key) =>
    key in values ? String(values[key]) : whole,
  )
}

/** An occasion key as Today's chips name it. */
export function occasionName(/** @type {string} */ occasion) {
  return (
    /** @type {Record<string, string>} */ (OCCASION_LABELS)[occasion] ??
    occasion
  )
}

/**
 * The price as money ("$68.00"), or null when the price or the currency is
 * missing or the price is not a number.
 *
 * @param {string|null|undefined} price A decimal string.
 * @param {string|null|undefined} currency An ISO 4217 code.
 */
export function priceLine(price, currency) {
  if (price == null || !currency) return null
  const amount = Number(price)
  if (price === '' || !Number.isFinite(amount)) return null
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    }).format(amount)
  } catch {
    // Not a currency code Intl knows.
    return null
  }
}

/**
 * A colour's name: its colour name, else its title; the resolver's British
 * fallback is shown in American spelling.
 *
 * @param {{color_name: string|null, title: string}} colour
 */
export function colourName(colour) {
  const name = colour.color_name || colour.title
  return name === NO_COLOUR_LISTED ? 'No color listed' : name
}

/**
 * Brand, price, category, warmth and formality, null parts dropped; null
 * with no piece.
 *
 * The price is the chosen colour's (the answer carries none of its own).
 *
 * @param {{brand: string|null, currency: string|null,
 *   piece: {category: string, warmth: number|null, formality: number|null}|null,
 *   colours?: {external_id: string, price: string|null}[], colour?: string|null}} answer
 */
export function metaLine(answer) {
  const { piece } = answer
  if (!piece) return null
  const chosen =
    answer.colours?.find((c) => c.external_id === answer.colour) ??
    answer.colours?.[0]
  const parts = [
    answer.brand,
    priceLine(chosen?.price, answer.currency),
    categoryLabel(piece.category) ?? piece.category,
  ]
  const [w, f] = [piece.warmth, piece.formality]
  if (w != null && f != null) parts.push(fill(copy.meta, { w, f }))
  else if (w != null) parts.push(fill(copy.metaWarmth, { w }))
  else if (f != null) parts.push(fill(copy.metaFormality, { f }))
  return parts.filter(Boolean).join(' · ')
}

/**
 * The line saying what weather the piece was judged in. Low equals high
 * today, so it names one temperature.
 *
 * @param {{low: number, high: number}|null} weather
 */
export function judgedOnLine(weather) {
  if (!weather) return null
  return weather.low === weather.high
    ? fill(copy.judgedOnOne, { temp: weather.low })
    : fill(copy.judgedOn, { low: weather.low, high: weather.high })
}

/**
 * The Fits row's title: "Fits 2 occasions", else the server's message.
 *
 * @param {{fits: {outfits: unknown[]}[], message: string|null}} answer
 */
export function fitsTitle(answer) {
  const total = answer.fits.length
  if (total === 0) return answer.message || copy.fitsNone
  const n = answer.fits.filter((fit) => fit.outfits.length > 0).length
  if (n === 0) {
    return fill(total === 1 ? copy.fitsNoOutfits : copy.fitsNoOutfitsPlural, {
      n: total,
    })
  }
  return fill(n === 1 ? copy.fitsTitle : copy.fitsTitlePlural, { n })
}

/**
 * Whether the Fits row earns the ok bar: some occasion has an outfit to wear
 * it in.
 *
 * @param {{fits: {outfits: unknown[]}[]}} answer
 */
export function fitsOk(answer) {
  return answer.fits.some((fit) => fit.outfits.length > 0)
}

/**
 * "Pairs with 14 bottoms, 1 pair of shoes, no coats. Relaxed: formality
 * widened." or null with no slots.
 *
 * @param {{slot: string, count: number, relaxed: string[]}[]} pairs
 */
export function pairsLine(pairs) {
  if (pairs.length === 0) return null
  const names = /** @type {Record<string, string[]>} */ (copy.fitSlotNames)
  const list = pairs.map((pair) => {
    const [one, many] = names[pair.slot] ?? [pair.slot, pair.slot]
    if (pair.count === 0) return fill(copy.pairsNone, { name: many })
    return `${pair.count} ${pair.count === 1 ? one : many}`
  })
  const relaxed = [
    ...new Set(
      pairs.flatMap((pair) =>
        pair.relaxed.map(
          (step) =>
            /** @type {Record<string, {label: string}>} */ (STEPS)[step]
              ?.label ?? step,
        ),
      ),
    ),
  ]
  const line = fill(copy.pairsLine, { list: list.join(', ') }) + '.'
  return relaxed.length
    ? `${line} ${fill(copy.pairsRelaxed, { steps: relaxed.join(', ') })}`
    : line
}

/**
 * The Overlap row's title.
 *
 * @param {{key: object|null, count: number}} overlap
 */
export function overlapTitle(overlap) {
  if (!overlap.key) return copy.overlapNoKey
  if (overlap.count === 0) return copy.overlapNone
  if (overlap.count === 1) return copy.overlapSome
  return fill(copy.overlapWarn, { n: overlap.count })
}

/**
 * The key the pieces are alike on: "navy top, formality 3"; empty with no key.
 *
 * @param {{key: {category: string, primary_color: string, formality: number}|null}} overlap
 */
export function overlapSummary(overlap) {
  const { key } = overlap
  if (!key) return ''
  const category = (categoryLabel(key.category) ?? key.category).toLowerCase()
  return fill(copy.overlapSummary, {
    color: key.primary_color,
    category,
    f: key.formality,
  })
}

/**
 * The Gap row's title.
 *
 * @param {{fills: boolean, matches: unknown[]}} gap
 */
export function gapTitle(gap) {
  if (gap.fills) return copy.gapFills
  return gap.matches.length > 0 ? copy.gapNoFill : copy.gapNone
}

/** The Gap row's body sentence. @param {{fills: boolean, matches: unknown[]}} gap */
export function gapBody(gap) {
  if (gap.fills) return copy.gapFillsBody
  return gap.matches.length > 0 ? copy.gapNoFillBody : copy.gapNoneBody
}

/**
 * One gap match: "Office, mornings 35 to 49°F: short on 3 days".
 *
 * @param {{occasion: string, band: string, count: number}} match
 */
export function gapMatchLine(match) {
  return fill(copy.gapMatch, {
    occasion: occasionName(match.occasion),
    band: bandWords(match.band),
    n: match.count,
  })
}

/** How many plans the gap was read from. @param {number} plans */
export function gapRead(plans) {
  if (plans === 0) return copy.gapReadNone
  return plans === 1 ? copy.gapReadOne : fill(copy.gapRead, { n: plans })
}

/**
 * The rule that cut the most, worded as the Insights page words it; null
 * with none.
 *
 * @param {{rule: string, removed: number}|null} stage
 * @param {string} occasion
 */
export function topStageLine(stage, occasion) {
  if (!stage) return null
  return INSIGHTS.gaps.cutMost(ruleWords(stage.rule, occasion), stage.removed)
}

/**
 * What a screen reader hears after a read: the title, then each block's
 * answer, a hidden block left out.
 *
 * @param {{title: string|null, message: string|null, fits: {outfits: unknown[]}[], overlap: {key: object|null, count: number}|null,
 *   gap: {fills: boolean, matches: unknown[]}|null}} answer
 */
export function readSummary(answer) {
  const parts = [fitsTitle(answer)]
  if (answer.overlap) parts.push(overlapTitle(answer.overlap))
  if (answer.gap) parts.push(gapTitle(answer.gap))
  const lower = (/** @type {string} */ text) =>
    text.charAt(0).toLowerCase() + text.slice(1)
  if (!answer.title) return parts.map((p, i) => (i ? lower(p) : p)).join(', ')
  return fill(copy.readSummary, {
    title: answer.title,
    answers: parts.map(lower).join(', '),
  })
}
