/**
 * The Lists pages' classes (docs/design-system.md → Lists): the index's list
 * cards and the list page's ranked rows. Utilities, so the stylesheet emits
 * only what is written here.
 */

/** The index's column of cards. */
export const LISTS_COLUMN = 'm-0 mt-6 grid list-none gap-4 p-0'

/** One list: text left, a strip of covers right; the strip leads on a phone. */
export const LIST_CARD =
  'flex items-center justify-between gap-6 rounded-md border border-border bg-card p-4 text-card-foreground max-[700px]:flex-col-reverse max-[700px]:items-start max-[700px]:gap-3'

export const LIST_CARD_TITLE =
  'm-0 font-heading text-[1.25rem] leading-snug [overflow-wrap:anywhere]'

/** The title link: underlined like a link in text, with the shelf's accent. */
export const LIST_LINK =
  'text-foreground underline decoration-primary decoration-[1.5px] underline-offset-4 hover:no-underline max-[700px]:inline-flex max-[700px]:min-h-11 max-[700px]:items-center'

export const LIST_CARD_TEXT = 'min-w-0'

export const LIST_DESC = 'm-0 mt-1 text-[0.9375rem] text-muted-foreground'

export const LIST_COUNT =
  'm-0 mt-1 font-mono text-xs text-muted-foreground tabular-nums'

/** Up to five covers, side by side, never wider than their card. */
export const LIST_STRIP = 'flex flex-none gap-px max-[700px]:max-w-full'

export const LIST_STRIP_COVER =
  'block w-[3.1rem] flex-none overflow-hidden rounded-[3px] border border-border max-[700px]:w-[2.6rem]'

/** The ranked rows share one card. */
export const RANKED =
  'm-0 mt-6 list-none rounded-md border border-border bg-card px-4 py-0 text-card-foreground'

export const RANKED_ROW =
  'grid grid-cols-[2.5rem_4.5rem_minmax(0,1fr)_auto] items-center gap-4 border-t border-border py-4 first:border-t-0 max-[700px]:grid-cols-[1.6rem_3.5rem_minmax(0,1fr)] max-[700px]:items-start max-[700px]:gap-3'

/** The plain numeral, mono. */
export const RANK =
  'font-mono text-[1.5rem] leading-none text-muted-foreground tabular-nums max-[700px]:pt-1 max-[700px]:text-[1.125rem]'

export const RANKED_COVER = 'block w-full'

export const RANKED_MAIN = 'min-w-0'

export const RANKED_TITLE =
  'font-heading text-[1.125rem] leading-snug [overflow-wrap:anywhere]'

export const RANKED_META = 'm-0 mt-0.5 text-[0.8125rem] text-muted-foreground'

/** The entry's note, in the page's body voice. */
export const RANKED_NOTE = 'm-0 mt-1.5 text-[0.9375rem] text-foreground'

/** The game's take, when the entry has no note: a quote. */
export const RANKED_TAKE =
  'm-0 mt-1.5 border-l-2 border-primary pl-3 text-[0.9375rem] text-foreground'

export const RANKED_TAKE_LABEL =
  'mr-2 font-mono text-xs not-italic text-muted-foreground'

/** Status and rating, right-aligned; under the text on a phone. */
export const RANKED_END =
  'flex flex-col items-end gap-1 max-[700px]:col-start-3 max-[700px]:items-start max-[700px]:flex-row max-[700px]:gap-3'

export const OTHERS_HEAD =
  'mt-10 mb-0 border-b border-border pb-2 font-heading text-[1.125rem]'
