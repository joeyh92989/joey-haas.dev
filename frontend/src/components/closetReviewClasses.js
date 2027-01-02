import { GARMENT_STAT } from './closetClasses.js'

// The Closet review deck, its banner, the sell sheet and the undo toast
// (#536, slice D5). The class names stay on the elements as hooks; the look
// is these utilities. The base layer zeroes margin and padding on every
// element, so a rule that said `margin: 0` is not repeated.

/** The season-turn and due-back banner. */
export const REVIEW_BANNER =
  'mb-4 rounded-md bg-(--accent-soft) px-4 py-3 [&_p]:mb-2'
export const REVIEW_BANNER_ACTS = 'flex flex-wrap items-center gap-x-3 gap-y-2'

/** The deck: a piece at a time. */
export const REVIEW_DECK = 'mt-6 max-w-[34rem]'
export const REVIEW_PROGRESS =
  'mb-2 font-mono text-[0.75rem] leading-[normal] font-medium text-muted-foreground'
/** The bar's track; the line above it says the same in words. */
export const REVIEW_BAR =
  'mb-4 h-[3px] overflow-hidden rounded-[2px] bg-muted [&_span]:block [&_span]:h-full [&_span]:bg-primary'
export const REVIEW_CARD =
  'grid grid-cols-[8rem_1fr] gap-4 p-4 [align-items:start] max-[640px]:grid-cols-[1fr]'
const THUMB_IMG =
  '[&_img]:block [&_img]:h-full [&_img]:w-full [&_img]:object-cover'
export const REVIEW_THUMB = `block aspect-square w-32 overflow-hidden rounded-md bg-muted max-[640px]:w-28 ${THUMB_IMG}`
export const REVIEW_NAME = 'mb-1 text-[1.125rem] [overflow-wrap:anywhere]'
export const REVIEW_STAT = `${GARMENT_STAT} mb-3`

/** The evidence: a bullet per flag. The bullets are decorative: a data flag
 *  is filled warn, the model's opinion hollow, and the word "Opinion:"
 *  carries the difference. */
export const EVIDENCE = 'grid list-none gap-2'
const EVIDENCE_ITEM =
  "relative pl-4 before:absolute before:top-[0.5em] before:left-0 before:h-2 before:w-2 before:rounded-[50%] before:content-['']"
export const EVIDENCE_FLAG = `${EVIDENCE_ITEM} before:bg-chart-4`
export const EVIDENCE_OPINION = `${EVIDENCE_ITEM} text-muted-foreground before:box-border before:border-[1.5px] before:border-solid before:border-(--text-3) [&_strong]:font-semibold`

/** The four outcomes, equal buttons; the suggested one has a border and the
 *  word "Suggested" (and ", suggested" in its name), but no fill. */
export const OUTCOME_ROW =
  'mt-4 grid grid-cols-[repeat(4,1fr)] gap-2 max-[640px]:grid-cols-[repeat(2,1fr)]'
export const OUTCOME =
  'grid cursor-pointer gap-[0.15rem] rounded-md border border-border bg-card p-2 text-center text-foreground [font:inherit] hover:border-(--text-3) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-primary disabled:cursor-default disabled:opacity-60 data-suggested:border-primary'
export const OUTCOME_LABEL = 'font-semibold'
export const OUTCOME_HINT = 'text-[0.75rem] text-muted-foreground'
/** The word that says the filled outcome is the suggestion, not a choice made. */
export const OUTCOME_SUGGESTED =
  'font-mono text-[0.75rem] font-semibold text-accent-text'

/** Pack away's month. */
export const PACK_MONTH = 'mt-4 flex flex-wrap items-center gap-2'
// A month field's inner parts have 1px of padding top and bottom in the browser
// that Preflight removes (WebKit only); it goes back on those parts (#598).
export const PACK_INPUT =
  'rounded-md border border-border bg-card px-2 py-1 text-foreground [font:inherit] [&::-webkit-datetime-edit]:py-px'
export const REVIEW_SKIP = 'mt-3'

/** Listed for sale, each with Mark sold. */
export const REVIEW_LISTED = 'mt-6 max-w-[34rem] p-4 [&_h2]:mb-2'
export const REVIEW_LISTED_LIST = 'grid list-none gap-2'
export const REVIEW_LISTED_ROW =
  'flex flex-wrap items-center justify-between gap-4 [&>span]:min-w-0 [&>span]:[overflow-wrap:anywhere]'

export const REVIEW_LISTED_ACTS = 'ml-auto flex gap-2'

/** The sell sheet's listing checklist. */
export const SELL_CHECK = 'grid grid-cols-[6rem_1fr] gap-4 [align-items:start]'
export const SELL_THUMB = `block aspect-square w-24 overflow-hidden rounded-md bg-muted ${THUMB_IMG}`
export const SELL_LINES = 'grid gap-1'
export const SELL_LINE = 'grid grid-cols-[6rem_1fr] gap-2'
export const SELL_TERM = `${GARMENT_STAT} pt-[0.15rem] uppercase`
export const SELL_COPIED = 'min-h-[1.4em]'
export const SELL_BODY = 'grid gap-3 p-4'
export const SELL_ACTIONS = 'flex flex-wrap justify-end gap-2'

/** The Draft listing sheet (#1341): the head and the copy tray stay put and
 *  the middle scrolls. `open:` keeps a closed dialog hidden. */
export const LISTING_SHEET =
  'open:flex max-w-[52rem] flex-col overflow-hidden max-[34rem]:h-[calc(100dvh-1rem)]'
export const LISTING_HEAD =
  'flex items-center justify-between gap-4 border-b border-line-card py-2 pr-2 pl-4 [&_h2]:text-[1.125rem]'
export const LISTING_SCROLL = 'min-h-0 flex-1 overflow-auto'
export const LISTING_BODY =
  'grid grid-cols-[minmax(0,17rem)_minmax(0,1fr)] gap-5 p-4 [align-items:start] max-[640px]:grid-cols-[minmax(0,1fr)] max-[640px]:gap-4'
export const LISTING_PHOTO = `block aspect-[4/5] w-full overflow-hidden rounded-md border border-border max-[640px]:w-24 ${THUMB_IMG}`
export const LISTING_MAIN = 'grid min-w-0 gap-4'
/** A part of the listing with its Edit, or its label, Done and field. */
export const LISTING_PART =
  'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 [align-items:start]'
export const LISTING_LABEL = 'self-center text-sm font-medium'
export const LISTING_FIELD = 'col-span-full field-sizing-content'
const LISTING_TEXT = 'whitespace-pre-wrap [overflow-wrap:anywhere]'
export const LISTING_TITLE = `${LISTING_TEXT} font-serif text-xl font-medium`
export const LISTING_DESCRIPTION = LISTING_TEXT
export const LISTING_PRICE = 'flex flex-wrap items-baseline gap-x-3 gap-y-1'
export const LISTING_FIGURE = 'font-mono text-2xl font-medium'
/** The number alone: a hand selection leaves the "$" behind. */
export const LISTING_AMOUNT = 'select-all'
export const LISTING_CHECKS =
  'grid gap-2 border-t border-line-card pt-3 text-sm [&_h3]:font-sans [&_h3]:text-sm [&_h3]:font-medium'
export const LISTING_TRAY = 'grid gap-2 border-t border-border px-4 py-3'
export const LISTING_STATUS = 'min-h-[1.5em] text-sm'
export const LISTING_COPIES = 'grid grid-flow-col auto-cols-fr gap-2'
/** Over a small button's look: a long word wraps rather than widening. */
export const LISTING_COPY = 'h-auto! min-h-9 min-w-0 px-1! whitespace-normal!'

/** What Mark sold opens in place (#1343): the label, then the field and the
 *  two buttons on one line, then the message. */
export const SOLD_FORM =
  'grid max-w-[26rem] flex-[1_1_100%] grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1 rounded-md border border-line-card bg-background px-3 pt-2 pb-3 max-[700px]:max-w-none max-[700px]:px-2 max-[700px]:pb-2.5'
export const SOLD_LABEL = 'col-span-full text-[0.8125rem]'
export const SOLD_MONEY = 'flex min-w-24 items-center gap-2'
export const SOLD_ACT = 'max-[700px]:px-2.5'
/** Words under the field, without the page alert's box or its sticking; empty,
 *  it takes no room. */
export const SOLD_MESSAGE =
  'static col-span-full m-0 border-0 bg-transparent p-0 text-sm text-destructive [overflow-wrap:anywhere] empty:sr-only'
/** A gone piece's Sale card (#1345), as wide as the form under it. */
export const SALE_CARD = 'mb-4 max-w-[36rem]'
export const SALE_ROWS = 'grid gap-3 text-sm'
/** A fact: its name beside it at every width. */
export const SALE_FACT = 'grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3'
export const SALE_TERM = 'text-[0.8125rem] text-(--text-2)'
/** "Sold for": the name beside the field, above it at 700px and below. */
export const SALE_PRICE_ROW =
  'grid grid-cols-[6rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1 max-[700px]:grid-cols-[minmax(0,1fr)]'
export const SALE_LABEL = `${SALE_TERM} min-[701px]:leading-10`
export const SALE_FORM =
  'grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1'
export const SALE_MONEY = 'max-w-48 min-w-24 max-[700px]:max-w-none'
/** The line under the field that is not a refusal; empty, it takes no room. */
export const SALE_SAID = 'col-span-full m-0 text-sm empty:sr-only'
/** Review's toast after a sale, just above Listed for sale. */
export const REVIEW_SALE = 'mt-6 max-w-[34rem]'

/** The undo toast after an outcome. */
export const CLOSET_TOAST =
  'mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border border-border bg-card px-4 py-2 [&_strong]:font-semibold [&>[role=status]]:min-w-0 [&>[role=status]]:[overflow-wrap:anywhere]'
export const CLOSET_TOAST_ACTS = 'flex gap-2'
