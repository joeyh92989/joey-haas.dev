// The disc shelf views (pages/WatchDiscs.jsx, components/watch/DiscRow.jsx);
// direction A of docs/planning/mockups/2026-12-17-watching-disc-views/
// (git-ignored) is the target. Tokens only; every utility is written out whole.
import { PHONE_LINK } from './sharedClasses.js'

/** The reading column, as the Film log's. */
export const DISC_WRAP = 'max-w-[45rem]'

/** The header's right-hand count: "24 movie discs". */
export const DISC_TALLY =
  'font-mono text-sm whitespace-nowrap text-foreground [&_b]:text-xl [&_b]:font-medium'

/** The tab strip: three equal columns with the count under the label on a phone. */
export const DISC_TABS =
  '[@media(max-width:700px)]:grid [@media(max-width:700px)]:grid-cols-3 [@media(max-width:700px)]:gap-0'
export const DISC_TAB =
  'items-baseline tap-phone [@media(max-width:700px)]:flex-col [@media(max-width:700px)]:items-start [@media(max-width:700px)]:justify-end [@media(max-width:700px)]:gap-0.5 [@media(max-width:700px)]:px-2 [@media(max-width:700px)]:pt-2 [@media(max-width:700px)]:pb-2.5 [@media(max-width:700px)]:text-left [@media(max-width:700px)]:leading-tight [@media(max-width:700px)]:whitespace-normal'
export const DISC_TAB_COUNT = 'font-mono text-xs text-muted-foreground'

/** The line over a list. */
export const DISC_ABOUT = 'm-0 mb-3 max-w-[40rem] text-sm text-muted-foreground'

/** The list inside its card. */
export const DISC_LIST = 'm-0 list-none p-0'

/** One row: poster, body, and the services at the end (under it on a phone). */
export const DISC_ROW =
  'grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-t border-line-card px-4 py-3 first:border-t-0 [@media(max-width:700px)]:grid-cols-[2.75rem_minmax(0,1fr)] [@media(max-width:700px)]:items-start [@media(max-width:700px)]:p-3'
export const DISC_TOP = 'flex flex-wrap items-baseline gap-x-2 gap-y-0.5'
export const DISC_META = 'mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1'
export const DISC_END =
  'max-w-[16rem] text-right [@media(max-width:700px)]:col-start-2 [@media(max-width:700px)]:-mt-1.5 [@media(max-width:700px)]:max-w-none [@media(max-width:700px)]:text-left'

/** A disc's title link: the row's one tab stop, 44px on a phone. */
export const DISC_TITLE = `font-medium text-foreground underline decoration-primary decoration-1 underline-offset-[3px] [overflow-wrap:anywhere] hover:decoration-2 focus-ring [@media(max-width:700px)]:-my-2.5 ${PHONE_LINK}`

/** The service pills, read only. */
export const DISC_PILLS = 'm-0 inline-flex list-none flex-wrap gap-1.5 p-0'
export const DISC_PILL =
  'rounded-full border border-line-card bg-background px-2.5 py-0.5 text-[0.8125rem] whitespace-nowrap text-foreground'

/** The discs that cannot join the pool. */
export const DISC_SKIPPED = 'mt-3 text-[0.8125rem] text-muted-foreground'
export const DISC_SKIPPED_SUMMARY =
  "inline-flex tap-phone cursor-pointer items-center gap-2 py-1 text-foreground before:size-2 before:flex-none before:rounded-[1px] before:bg-(--warn) before:content-[''] after:ml-1 after:underline after:decoration-primary after:underline-offset-[3px] after:content-['Show'] group-open:after:content-['Hide'] focus-ring"
export const DISC_SKIPPED_LIST = 'm-0 mt-1 grid list-none gap-0.5 p-0 pl-3.5'
export const DISC_SKIPPED_LINK = `text-foreground underline decoration-primary underline-offset-[3px] ${PHONE_LINK}`

/** The credits at the page end. */
export const DISC_CREDITS = 'mt-8'
export const DISC_CREDIT_PLAIN = 'mt-0 text-xs text-muted-foreground'
