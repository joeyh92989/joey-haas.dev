/**
 * The This week page's classes (/shelf/queue, #1071): one 45rem column of
 * rows, each a 56px poster (or its letter), the title and year, Film or Show,
 * and a state pill. A public module on purpose: `check-entry-chunk` fails a
 * public route that loads an admin class module (`watchLogClasses`). Tokens
 * only, written out whole.
 */

/** The list: the diary's 45rem column. */
export const WEEK_LIST = 'm-0 mt-4 grid max-w-[45rem] list-none gap-3 p-0'

/** A row: poster, text, pill. On a phone the pill drops under the text. */
export const WEEK_ROW =
  'grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-line-card pb-3 max-[700px]:grid-cols-[3.5rem_minmax(0,1fr)] max-[700px]:gap-x-3 [&>*]:min-w-0'

/** A 56px poster, or its first letter (decorative: the title names it). */
export const WEEK_POSTER =
  'row-span-2 grid aspect-[2/3] w-14 place-items-center self-start overflow-hidden rounded-xs border border-line-card bg-secondary font-heading text-2xl text-muted-foreground max-[700px]:row-span-3 [&_img]:size-full [&_img]:object-cover'

/** The title (not a heading), its year beside it. */
export const WEEK_TITLE =
  'col-start-2 self-end font-medium text-foreground [overflow-wrap:anywhere]'
export const WEEK_YEAR =
  'ml-2 font-mono text-xs font-normal whitespace-nowrap text-muted-foreground tabular-nums'

/** Film or Show. */
export const WEEK_KIND =
  'col-start-2 m-0 self-start font-mono text-xs text-muted-foreground'

const PILL =
  'col-start-3 row-start-1 row-span-2 inline-flex items-center gap-1 rounded-[99px] px-2 py-1 font-mono text-xs leading-none font-medium whitespace-nowrap text-foreground max-[700px]:col-start-2 max-[700px]:row-auto max-[700px]:mt-1 max-[700px]:justify-self-start'

/** The state pill, by the API's state: the word carries it, the edge and
 *  the dot only echo it. */
export const WEEK_PILL = {
  up_next: `${PILL} border border-(--accent) bg-(--accent-soft)`,
  watched: `${PILL} border border-(--ok) before:size-2 before:rounded-full before:bg-(--ok) before:content-['']`,
  paused: `${PILL} border-[1.5px] border-dashed border-(--run-missing) text-(--text-2)`,
}
