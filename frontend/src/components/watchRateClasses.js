// The Rate a few page (pages/WatchRate.jsx and components/watch/Rate*.jsx).
// Direction A of docs/planning/mockups/2026-12-17-watching-rate-a-few/
// (git-ignored): a list, the 1-10 scale in every row. Tokens only. Every
// utility is written out whole: Tailwind reads source text.

/** The reading column; the list is the page. */
export const RATE_WRAP = 'max-w-[45rem]'

/** The list and its rows. */
export const RATE_LIST = 'm-0 list-none p-0'
export const RATE_ROW =
  'grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-3 gap-y-2 border-t border-line-card px-4 py-3 first:border-t-0 [@media(max-width:700px)]:px-3'
export const RATE_ROW_DONE = 'bg-(--accent-soft)'
export const RATE_TOP = 'flex flex-wrap items-baseline gap-x-2'
export const RATE_META =
  'mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] text-muted-foreground'
export const RATE_BADGE =
  'inline-flex items-center rounded-sm border border-line-card px-1.5 py-1 font-mono text-xs leading-none text-foreground'
export const RATE_CTL =
  'col-start-2 flex flex-wrap items-center gap-x-3 gap-y-2 [@media(max-width:700px)]:col-start-1 [@media(max-width:700px)]:col-end-[-1]'

/** The scale: ten buttons, one tab stop. */
export const RATE_KEYS =
  'grid grid-cols-[repeat(10,2.25rem)] gap-1 [@media(max-width:700px)]:w-full [@media(max-width:700px)]:grid-cols-5 [@media(max-width:700px)]:gap-1.5'
export const RATE_KEY =
  "relative min-h-8 cursor-pointer overflow-hidden rounded-md border border-line-card bg-transparent p-0 font-mono text-[0.8125rem] leading-[1.4] text-muted-foreground hover:border-foreground hover:text-foreground focus-ring aria-pressed:border-foreground aria-pressed:bg-background aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:after:absolute aria-pressed:after:inset-x-0 aria-pressed:after:bottom-0 aria-pressed:after:h-[3px] aria-pressed:after:bg-primary aria-pressed:after:content-[''] aria-disabled:cursor-default aria-disabled:opacity-60 tap-phone [@media(max-width:700px)]:text-[0.9375rem]"

/** A rated row's figure: "9 of 10". */
export const RATE_FIG = 'font-mono whitespace-nowrap text-foreground'
export const RATE_FIG_N = 'text-2xl leading-none font-medium'
export const RATE_FIG_OF = 'text-xs text-muted-foreground'
export const RATE_SKIP = 'ml-auto [@media(max-width:700px)]:ml-0'
export const RATE_ALERT =
  "m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.8125rem] text-foreground before:size-2 before:flex-none before:rounded-[1px] before:bg-(--warn) before:content-['']"

/** The status line under the filters: always mounted, so a change is announced. */
export const RATE_STATUS =
  "mb-2 flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-foreground [&:not(:empty)]:before:size-2 [&:not(:empty)]:before:flex-none [&:not(:empty)]:before:rounded-[2px] [&:not(:empty)]:before:bg-(--ok) [&:not(:empty)]:before:content-['']"

/** The header's tally and the filter row's gap. */
export const RATE_TALLY = 'font-mono text-sm whitespace-nowrap text-foreground'
export const RATE_TALLY_N = 'text-xl font-medium'
export const RATE_FILTERS = 'mb-2'
export const RATE_MORE = 'mt-4 flex flex-wrap items-center gap-x-4 gap-y-2'
export const RATE_SKEL = 'rounded-[3px] bg-(--skeleton)'
