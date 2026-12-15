// The Film log page (pages/WatchLog.jsx and components/watch/). The look is
// these utilities on tokens only; direction A of
// docs/planning/mockups/2026-12-14-watch-log-page/ (git-ignored) is the target.
// Every utility is written out whole: Tailwind reads source text. A media
// query that is `max-width` inclusive is written `[@media(max-width:Npx)]`.
import { HOME_PANEL, HOME_PANEL_HEAD } from './adminHomeClasses.js'

/** The one reading-width column: both panels, the diary and the credit. */
export const WRAP = 'max-w-[45rem]'

/** The gap between the two step panels. */
// `section + section` in base.css adds 2rem; the grid's gap is the whole space.
export const STEPS = 'grid gap-4 [&>section]:mt-0'

/** A step's header: the title and the "1 of 2" mono count. */
export const STEP_COUNT = 'font-mono text-xs text-muted-foreground'

/** The "Log it" panel before a film is picked: a header and nothing below. */
export const STEP_SHUT = `${HOME_PANEL} [&_h2]:text-muted-foreground`
export const STEP_SHUT_HEAD = HOME_PANEL_HEAD.replace('border-b ', '')

/** A field's label, matching the legend. */
export const WATCH_LABEL = 'mb-2 block text-sm font-medium text-foreground'

/** A label's muted aside ("one line", "1 to 10"). */
export const WATCH_HINT = 'font-normal text-muted-foreground'

/** The search field's 44px, 16px-text phone look, over Input's own. */
export const FIELD_PHONE =
  '[@media(max-width:900px)]:h-11 [@media(max-width:900px)]:text-base!'

/** A muted sentence under a field, a list or in a result slot. */
export const REASON = 'mt-3 text-sm text-muted-foreground'
export const REASON_PLAIN = 'text-sm text-muted-foreground'

/** The result list: one outlined block, rows split by hairlines. */
export const WATCH_RESULTS =
  'mt-3 grid list-none overflow-hidden rounded-md border border-line-card p-0'
export const RESULT_ITEM = 'border-t border-line-card first:border-t-0'
export const RESULT =
  'flex min-h-14 w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-3 py-2 text-left text-sm text-foreground hover:bg-secondary focus-visible:-outline-offset-2 focus-ring tap-tablet aria-[current=true]:bg-secondary aria-[current=true]:shadow-[inset_3px_0_0_var(--accent)]'

/** A film's title in a row, and its year. */
export const FILM_TITLE = 'font-medium [overflow-wrap:anywhere]'
export const YEAR = 'font-mono text-xs whitespace-nowrap text-muted-foreground'
export const GROW = 'min-w-0 flex-1'
export const MONO = 'font-mono text-xs text-muted-foreground'

/** A poster, or a letter where there is none (decorative). */
const POSTER =
  'grid flex-none self-start aspect-[2/3] place-items-center overflow-hidden rounded-xs border border-line-card bg-secondary font-heading text-sm text-muted-foreground [&_img]:size-full [&_img]:object-cover'
export const POSTER_SM = `${POSTER} w-8`
export const POSTER_MD = `${POSTER} w-11`

/** The picked film's one line. */
export const PICKED = 'flex items-center gap-3'

/** The saved status line: an ok square, the sentence, Undo. */
export const SAVED =
  "mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-foreground before:size-2 before:flex-none before:rounded-[2px] before:bg-(--ok) before:content-[''] [&>span]:min-w-[12rem] [&>span]:flex-[1_1_12rem]"

/** The log form. */
export const FORM = 'grid gap-4'
export const FIELDSET = 'm-0 min-w-0 border-0 p-0'
export const LEGEND = 'mb-2 block p-0 text-sm font-medium text-foreground'
export const CHIPS = 'flex flex-wrap gap-2'
export const RATING_CHIPS =
  'grid grid-cols-[repeat(10,minmax(0,2.5rem))] gap-1 [@media(max-width:900px)]:grid-cols-5 [@media(max-width:900px)]:[&>label]:min-w-0'

/** A radio drawn as a chip: the native input fills it, invisible, so it
 *  keeps its keyboard and screen-reader behaviour. The checked chip is
 *  heavier, darker-outlined and carries a 3px accent bar, never colour alone. */
export const WATCH_CHIP =
  "relative inline-flex min-h-8 cursor-pointer items-center justify-center overflow-hidden rounded-md border border-line-card px-3 py-1 text-[0.8125rem] leading-[1.4] text-muted-foreground tap-tablet hover:border-foreground has-checked:border-foreground has-checked:bg-background has-checked:font-medium has-checked:text-foreground has-checked:after:absolute has-checked:after:inset-x-0 has-checked:after:bottom-0 has-checked:after:h-[3px] has-checked:after:bg-primary has-checked:after:content-[''] has-focus-visible:outline-2 has-focus-visible:outline-solid has-focus-visible:outline-offset-2 has-focus-visible:outline-ring"
export const CHIP_RATING = 'px-0 font-mono'
export const CHIP_INPUT = 'absolute inset-0 m-0 cursor-pointer opacity-0'

/** Fields with a set width: a date and the minutes. */
export const DATE_FIELD = 'w-44'
export const MINUTES_ROW = 'flex items-center gap-2'
export const MINUTES_FIELD = 'w-24'

/** Save, Cancel and the reason Save is off. */
export const WATCH_ACTIONS = 'flex flex-wrap items-center gap-x-3 gap-y-2'
export const WHY = 'text-[0.8125rem] text-muted-foreground'

/** The diary. */
export const WATCH_DIARY = 'm-0 list-none p-0'
export const WATCH_DIARY_ROW =
  'flex flex-wrap gap-3 border-t border-line-card px-4 py-3 first:border-t-0'
export const DIARY_NEW = 'bg-(--accent-soft)'
export const DIARY_BODY = 'grid min-w-0 flex-1 gap-1'
export const DIARY_META =
  'm-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground'
export const DIARY_END = 'flex flex-col items-end justify-between gap-2'
export const RATING_FIG = 'font-mono text-sm whitespace-nowrap text-foreground'
export const NOTE = 'm-0 text-sm text-muted-foreground [overflow-wrap:anywhere]'
export const WATCH_LINE = 'm-0'

/** The delete's armed line: the question and its two buttons, wrapping. */
export const CONFIRM_ROW = 'flex flex-wrap items-center gap-x-3 gap-y-2 text-sm'

/** A heading's gap above the diary, and the credit's above the page end. */
export const RECENT = 'mt-8 mb-3'
export const CREDIT = 'mt-8'
