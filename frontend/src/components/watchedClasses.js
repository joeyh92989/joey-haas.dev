/**
 * The Watched diary's classes (/shelf/watched, #1063): one 45rem column of
 * dated rows under year and month headings, a "Jump to" index beside it from
 * 900px up and above it below. A public module on purpose: `check-entry-chunk`
 * fails a public route that loads an admin class module. Utilities, written
 * out whole; the rows themselves are `DIARY` and `DIARY_ROW` (detailClasses).
 */

const RING = 'focus-ring'

/** The index and the diary: two columns from 900px, one below. The index is
 *  first in the DOM, so the grid places it in the second column. */
export const WATCHED_LAYOUT =
  'grid grid-cols-[minmax(0,45rem)_12rem] items-start gap-12 max-[900px]:grid-cols-[minmax(0,1fr)] max-[900px]:gap-4'

/** The diary column: always the first. */
export const DIARY_COLUMN = 'col-start-1 row-start-1 max-[900px]:row-auto'

/** "N films since …" above the list. */
export const SUMMARY =
  'mt-4 mb-4 font-mono text-xs text-muted-foreground tabular-nums'

/** The months index: sticky on desktop, a row of year chips below 900px. */
export const WATCHED_RAIL =
  'sticky top-4 col-start-2 row-start-1 border-l border-line-card pl-4 max-[900px]:static max-[900px]:col-start-1 max-[900px]:row-auto max-[900px]:border-l-0 max-[900px]:pl-0'
export const RAIL_HEAD =
  'm-0 mb-2 font-mono text-xs font-normal text-muted-foreground max-[900px]:mb-1'
export const RAIL_YEARS =
  'm-0 grid list-none gap-3 p-0 max-[900px]:flex max-[900px]:flex-wrap max-[900px]:gap-2'
export const RAIL_MONTHS = 'm-0 list-none p-0 max-[900px]:hidden'
const RAIL_LINK = `flex items-center justify-between gap-3 no-underline ${RING}`
export const RAIL_YEAR_LINK = `${RAIL_LINK} min-h-6 text-sm font-semibold text-foreground hover:underline hover:decoration-accent hover:underline-offset-4 tap-tablet max-[900px]:rounded-md max-[900px]:border max-[900px]:border-line-card max-[900px]:px-3 max-[900px]:text-[0.8125rem] max-[900px]:font-medium`
export const RAIL_MONTH_LINK = `${RAIL_LINK} min-h-6 text-[0.8125rem] text-muted-foreground hover:text-foreground hover:underline hover:decoration-accent hover:underline-offset-4`
export const RAIL_COUNT =
  'font-mono text-xs font-normal text-muted-foreground tabular-nums'

/** A year's `h2`: the ink rule the prose pages use, the count at the end. */
export const YEAR_HEAD =
  'mt-8 mb-3 flex scroll-mt-4 items-baseline justify-between gap-3 border-b border-foreground pb-2 font-heading text-[1.25rem] leading-tight font-medium outline-none first:mt-0'
/** A month's `h3`, the count at the end. */
export const MONTH_HEAD =
  'mt-4 mb-2 flex scroll-mt-4 items-baseline justify-between gap-3 font-heading text-[1.125rem] leading-tight font-medium outline-none'
export const HEAD_COUNT =
  'font-mono text-xs font-normal text-muted-foreground tabular-nums'

/** A title and its release year: the year is mono and does not wrap. */
export const TITLE = 'font-medium'
export const TITLE_YEAR =
  'ml-2 font-mono text-xs font-normal whitespace-nowrap text-muted-foreground tabular-nums'

/** Narrower date column on a phone (a 400px screen). */
export const ROW_PHONE =
  'max-[420px]:grid-cols-[3.75rem_minmax(0,1fr)_auto] max-[420px]:gap-x-2'
