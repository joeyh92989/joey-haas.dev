import { OCCASION_LABELS } from '../lib/closet.js'
import { adminCopy } from './adminCopy.js'

/**
 * Words for the Closet insights page (/admin/closet/insights, #840). Admin
 * utility copy: labels, spans and the gap finder's sentences. The rule
 * names are the funnel's own (`adminCopy.closetToday.funnel.rules`), so a
 * gap names a rule as Today's funnel does.
 */

const RULES = adminCopy.closetToday.funnel.rules

/** The slot names a gap sentence starts with. */
const SLOTS = {
  outer: 'Outer layer',
  mid: 'Mid layer',
  top: 'Top',
  bottom: 'Bottom',
  shoes: 'Shoes',
  accessory: 'Accessory',
}

/** "2 pieces" or "1 piece". */
function plural(count, one, many = `${one}s`) {
  return `${count} ${count === 1 ? one : many}`
}

/** A count with its thousands marked: 1200 as "1,200". */
function counted(n) {
  return n.toLocaleString('en-US')
}

/** How many of the sales have both a sale price and a price paid. */
function bothScope(paired, sales) {
  if (paired === sales)
    return sales === 1
      ? 'This sale has both prices'
      : `All ${counted(sales)} sales have both prices`
  return `${counted(paired)} of ${counted(sales)} ${sales === 1 ? 'sale' : 'sales'} ${paired === 1 ? 'has' : 'have'} both prices`
}

/**
 * The morning band the route writes ("under 35", "35-49", "62+") in
 * words: "under 35°F", "35 to 49°F", "62°F and up". Anything else is
 * shown as it came.
 */
export function bandWords(band) {
  const under = /^under (\d+)$/.exec(band)
  if (under) return `under ${under[1]}°F`
  const span = /^(\d+)-(\d+)$/.exec(band)
  if (span) return `${span[1]} to ${span[2]}°F`
  const up = /^(\d+)\+$/.exec(band)
  if (up) return `${up[1]}°F and up`
  return band
}

/**
 * The funnel's words for a rule, for the occasion. The repeat rule's day
 * count is not in the insights body, so it reads without one.
 */
export function ruleWords(rule, occasion) {
  if (rule === 'repeat') return INSIGHTS.gaps.repeatWords
  const found = RULES[rule]
  return found ? found.label(occasionName(occasion)) : rule
}

/** Money the route sends as a string ("12.5", "412.00") as "$12.50". */
export function money(amount) {
  return `$${Number(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

/** An occasion as Today's chips name it ("Office", "WFH"). */
function occasionName(occasion) {
  return OCCASION_LABELS[occasion] ?? occasion
}

/** A key from the distribution lists: "unknown" reads "Not set". */
export function keyWords(key, words = (k) => k) {
  return key === 'unknown' ? INSIGHTS.notSet : words(key)
}

/** The sentence one gap row is. */
export function gapLine(gap) {
  const slot = SLOTS[gap.slot] ?? gap.slot
  return `${slot} for ${occasionName(gap.occasion)}, mornings ${bandWords(gap.band)}`
}

/** Why a slot ran short: the rule that cut the most, and any relaxing. */
export function gapWhy(gap) {
  const why = gap.top_stage
    ? INSIGHTS.gaps.cutMost(
        ruleWords(gap.top_stage.rule, gap.occasion),
        gap.top_stage.removed,
      )
    : INSIGHTS.gaps.noRuleCut
  return gap.relaxed
    ? `${why} ${INSIGHTS.gaps.relaxed(gap.relaxed, gap.count)}`
    : why
}

export const INSIGHTS = {
  title: 'Closet insights',
  description: 'What earns its keep and where the closet is thin.',
  back: 'Review',
  notSet: 'Not set',
  loadFailed: 'The insights couldn’t be read.',
  windows: [
    ['30', '30 days'],
    ['90', '90 days'],
  ],
  rotation: {
    title: 'Rotation',
    span: (days) => `last ${days} days`,
    worn: (worn, active) => `${worn} of ${plural(active, 'piece')} worn`,
    bar: 'Worn',
  },
  unworn: {
    title: 'Unworn value',
    span: 'last 365 days',
    detail: (priced, unpriced) =>
      `${plural(priced, 'priced piece')} not worn${unpriced ? `; ${unpriced} more with no price` : ''}`,
  },
  cost: {
    title: 'Cost per wear',
    span: 'all time',
    best: 'Lowest',
    worst: 'Highest',
    skipped: 'the pieces in between are not listed',
    noneWorn: 'No priced piece has been worn yet.',
    perWear: 'a wear',
    row: (price, wears) => `${money(price)} over ${plural(wears, 'wear')}`,
    unpriced: (n) =>
      `${plural(n, 'worn piece')} ${n === 1 ? 'has' : 'have'} no price`,
    ladder: 'Cost per wear, lowest first',
  },
  worn: {
    mostTitle: 'Most worn',
    leastTitle: 'Least worn',
    span: 'last 365 days',
    most: 'Most worn, wears in 365 days',
    least: 'Least worn, wears in 365 days',
    wears: (n) => plural(n, 'wear'),
  },
  gaps: {
    title: 'Gaps',
    span: 'last 90 days',
    meaning:
      'A gap means few pieces passed the day’s rules for that slot. It does not mean something must be bought.',
    list: 'Slots that ran short',
    repeatWords: 'not worn recently',
    noRuleCut: 'No rule cut pieces: few in the closet for this slot.',
    // `removed` is the average over the plans in the group.
    cutMost: (rule, removed) =>
      `“${rule}” cut the most: about ${plural(removed, 'piece')} a plan.`,
    relaxed: (relaxed, count) => `Relaxed on ${relaxed} of ${count}.`,
    short: (n) => `${n === 1 ? 'plan' : 'plans'} short`,
    none: 'No slot ran short.',
    read: (read, skipped) =>
      `Read ${plural(read, 'plan')}; ${skipped} older ${skipped === 1 ? 'one' : 'ones'} had no funnel`,
  },
  distribution: {
    categoryTitle: 'By category',
    colorTitle: 'By color',
    span: 'active pieces now',
    category: 'Active pieces by category',
    color: 'Active pieces by color',
  },
  recovered: {
    title: 'Recovered',
    span: 'all time',
    ledger: 'Sales and what they recovered',
    sales: 'Sales',
    priced: 'With a price',
    unpriced: 'With no price',
    total: 'Recovered',
    count: counted,
    allUnpriced: (sales) =>
      `${counted(sales)} ${sales === 1 ? 'sale' : 'sales'}, none with a price.`,
    addPrice: 'A price can be added on a sold piece’s page.',
    both: (paired, sales, soldFor, paidFor) =>
      `${bothScope(paired, sales)}: ${money(soldFor)} back on ${money(paidFor)} paid.`,
    soldFor: 'Sold for',
    paid: 'Paid',
  },
  empty: {
    noPrices: 'No piece has a price yet.',
    noPricesAction: { label: 'Open the closet', to: '/admin/closet' },
    noPlans: 'No plans to read yet.',
    noPlansAction: { label: 'Open Today', to: '/admin/closet/today' },
    noPieces: 'No active pieces yet.',
    noPiecesAction: { label: 'Open the closet', to: '/admin/closet' },
  },
}
