/**
 * The Taste Match page's classes (/shelf/taste, #861): picks and picker on one
 * side, the tag grid and matches on the other. A public module on purpose:
 * `check-entry-chunk` fails a public route that loads an admin class module.
 * Utilities, written out whole.
 */

const RING =
  'focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-(--accent) focus-visible:outline-offset-2'

/** Picks beside the result; a result reached from a link puts the result first. */
export const LAYOUT =
  'mt-2 grid items-start gap-12 [grid-template-columns:minmax(0,21rem)_minmax(0,1fr)] max-[860px]:block'
export const LAYOUT_ARRIVED =
  'mt-2 grid items-start gap-12 [grid-template-columns:minmax(0,1fr)_minmax(0,21rem)] max-[860px]:block'

export const SECTION_HEAD =
  'mt-8 mb-3 flex items-baseline justify-between border-b border-foreground pb-2 font-heading text-[1.25rem]'
export const SECTION_COUNT =
  'font-mono text-xs font-normal tracking-wide text-muted-foreground uppercase'
export const SUB_HEAD = 'mt-5 mb-3 font-heading text-[1.125rem]'

export const STATUS_LINE = 'm-0 mb-3 text-sm text-foreground'
export const HINT = 'm-0 mt-2 text-[0.8125rem] text-muted-foreground'

// ---- Your picks ------------------------------------------------------------

export const SLOTS = 'm-0 grid list-none gap-2 p-0'
export const SLOT =
  'grid min-h-14 grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-3'
export const SLOT_EMPTY =
  'block rounded-md border border-dashed border-(--line-card) px-3 py-4 text-[0.8125rem] text-muted-foreground'
export const GAME_TITLE =
  'block text-sm leading-snug font-medium text-foreground [overflow-wrap:anywhere]'
export const GAME_TAGS =
  'block text-[0.8125rem] leading-snug text-muted-foreground'
export const COVER_SMALL = 'block w-full'

// ---- The picker ------------------------------------------------------------

export const ADD = 'mt-6'
export const FIELD_LABEL = 'mb-1 block text-sm font-medium text-foreground'
export const RESULTS =
  'm-0 mt-2 max-h-84 list-none overflow-y-auto rounded-md border border-(--line-card) p-0'
export const RESULT_ROW = 'border-t border-(--line-card) first:border-t-0'
export const OPTION = `grid min-h-13 w-full cursor-pointer grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-3 border-0 bg-transparent px-3 py-1 text-left hover:bg-(--sunken) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-(--accent) max-[700px]:min-h-14`
export const OPTION_ADD =
  'rounded-md border border-foreground px-2 py-1 text-[0.8125rem] font-medium text-foreground'
export const LINK_BUTTON = `mt-3 cursor-pointer border-0 bg-transparent p-0 text-accent-text underline underline-offset-[0.18em] ${RING} max-[700px]:min-h-11`

// ---- The result ------------------------------------------------------------

export const ARRIVAL =
  'mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border border-border border-l-[3px] border-l-primary bg-(--accent-soft) px-4 py-3 text-sm text-foreground'
export const WAIT = 'm-0 text-base text-foreground'
export const HEADLINE =
  'm-0 font-heading text-[1.75rem] leading-tight font-medium text-foreground'
export const LINE = 'm-0 mt-1 max-w-[60ch]'
export const METER =
  'mt-3 h-2.5 max-w-104 overflow-hidden rounded-sm border border-(--line-card) bg-(--sunken)'
export const METER_FILL = 'block h-full bg-primary'
export const PAIR =
  'grid items-start gap-8 [grid-template-columns:auto_minmax(0,1fr)] max-[1100px]:block'

// ---- The tag grid ----------------------------------------------------------

export const GRID = 'mt-5 max-w-full border-collapse text-[0.8125rem]'
export const GRID_HEAD = 'px-0 pt-0 pb-2 align-bottom'
export const SPINE =
  'mx-auto block h-36 w-8 overflow-hidden rounded-xs border border-border bg-card py-2 text-left text-xs leading-tight font-medium text-ellipsis whitespace-nowrap text-foreground [writing-mode:vertical-rl]'
export const SPINE_TEXT = 'inline-block leading-8'
export const GROUP_HEAD =
  'border-b border-foreground pt-4 pb-1 text-left font-heading text-base font-medium text-foreground'
export const GROUP_WEIGHT =
  'float-right font-mono text-xs font-normal text-muted-foreground'
export const ROW_HEAD =
  'min-w-36 pl-2 text-left font-normal text-muted-foreground [overflow-wrap:anywhere] max-[860px]:w-full max-[860px]:min-w-0 max-[860px]:pl-1'
export const CELL =
  'h-8 min-w-11 p-0 text-center max-[860px]:w-8 max-[860px]:min-w-8'
export const CELL_COUNT =
  'h-8 pr-2 pl-3 max-[860px]:pr-0 max-[860px]:pl-1 text-right font-mono text-xs whitespace-nowrap text-muted-foreground'
export const MARK = 'inline-block size-3 rounded-xs bg-foreground align-middle'
/** A tag every pick has: tinted, with an accent bar on its label. */
export const ROW_ALL =
  '[&>*]:bg-(--accent-soft) [&>th]:font-semibold [&>th]:text-foreground [&>th]:shadow-[inset_3px_0_0_var(--accent)] [&>.count]:text-foreground'
export const ROW_SOME = '[&>th]:text-foreground'
export const ROW_RULE =
  '[&>*]:border-b [&>*]:border-b-[color-mix(in_srgb,var(--line)_45%,transparent)]'
export const KEY = 'mt-3 text-[0.8125rem] text-muted-foreground'

// ---- Matches ---------------------------------------------------------------

export const MATCHES = 'm-0 grid list-none gap-4 p-0'
export const MATCH =
  'grid grid-cols-[3rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1 rounded-md border border-border bg-card p-3'
export const MATCH_TITLE =
  'm-0 leading-snug font-medium text-foreground [overflow-wrap:anywhere]'
export const MATCH_LINK = `underline decoration-1 underline-offset-[0.18em] hover:no-underline ${RING} max-[700px]:inline-flex max-[700px]:min-h-11 max-[700px]:items-center`
export const MATCH_FACTS =
  'block text-[0.8125rem] font-normal text-muted-foreground'
export const MATCH_WHY =
  'col-span-2 mt-1 flex flex-wrap items-baseline gap-2 border-t border-(--line-card) pt-2'
export const MATCH_SHARES = 'text-[0.8125rem] text-muted-foreground'
export const TAGS = 'm-0 flex list-none flex-wrap gap-2 p-0'
export const TAG =
  'rounded-full border border-(--line-card) px-3 py-0.5 text-[0.8125rem] leading-snug whitespace-nowrap text-foreground'

// ---- Actions and the method note -------------------------------------------

export const ACTIONS = 'mt-6 flex flex-wrap items-center gap-3'
export const COPIED = 'text-sm text-(--ok-text)'
export const FALLBACK = 'mt-3 grid max-w-xl gap-1'
export const FALLBACK_FIELD =
  'h-10 w-full min-w-0 rounded-md border border-foreground bg-card px-3 font-mono text-sm text-foreground outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring'
export const METHOD = 'mt-5 max-w-[min(45rem,68ch)] text-sm'
export const METHOD_SUMMARY = `w-fit cursor-pointer font-medium text-foreground ${RING} max-[700px]:py-3`
export const METHOD_P = 'm-0 mt-2'
export const CARD =
  'rounded-md border border-border bg-card p-4 text-card-foreground'
