// Class strings for the /kitchen recipe components (#1056). Plain strings,
// no imports: safe in the entry chunk.

/** The ingredients list: no bullets, no indent. */
export const KITCHEN_LIST = 'm-0 list-none p-0'

/** The ingredient groups, spaced apart. */
export const KITCHEN_GROUPS = 'grid gap-6'

/** An ingredient group's `h3`: the serif, a step under the section head. */
export const KITCHEN_GROUP_HEAD = 'm-0 mb-1 font-heading text-lg font-medium'

/** One ingredient row: amount column, then the item (the `/now` ledger row). */
export const KITCHEN_ING_ROW =
  'grid grid-cols-[7rem_1fr] items-baseline gap-x-4 border-b border-line-card py-3'

/** The amount cell: a fixed mono column with tabular figures. */
export const KITCHEN_AMOUNT =
  'font-mono text-sm font-medium text-foreground [font-variant-numeric:tabular-nums]'

/** The item and its prep beside the amount. */
export const KITCHEN_ITEM = 'min-w-0 text-foreground [overflow-wrap:anywhere]'

/** The steps list: no markers (each step prints its own "Step N"). */
export const KITCHEN_STEP_LIST = 'm-0 list-none p-0'

/** One step: a hairline under it, spaced like a ledger row. */
export const KITCHEN_STEP_ROW = 'border-b border-line-card py-3'

/** A step's text colour by state, on the `li`: ink until ticked, then
 *  `--text-2` with a line-through (the body is `--text-2`, so the open state
 *  names its colour). */
export const KITCHEN_STEP_STATE = {
  open: 'text-foreground',
  done: 'text-muted-foreground line-through',
}

/** The "Step N" and timer line above a step's text. */
export const KITCHEN_STEP_MARKS =
  'mb-1 flex flex-wrap gap-x-3 font-mono text-sm font-medium text-muted-foreground'

/** A step's text out of Cook mode. */
export const KITCHEN_STEP_TEXT = 'm-0 leading-relaxed'

/** The Cook mode row: a full-width label, 44px tall at every width. */
export const KITCHEN_COOK_ROW =
  'flex min-h-11 cursor-pointer items-start gap-3 [font-size:var(--fs-18)] leading-relaxed'

/** The Cook mode checkbox: 1.5rem square, drawn in the accent. */
export const KITCHEN_CHECKBOX =
  'mt-1 size-6 shrink-0 cursor-pointer accent-(--accent) focus-ring'

/** The index's recipe list: one card per item, a gap between, reading width. */
export const KITCHEN_INDEX_LIST = 'm-0 mt-4 grid list-none gap-4 p-0'

/** An index card: positions the title link's stretched `::after`. */
export const KITCHEN_CARD =
  'relative has-[a:hover]:border-y-foreground has-[a:hover]:border-r-foreground'

/** An index card's body: title, summary and tags, spaced. */
export const KITCHEN_CARD_BODY = 'grid gap-2 p-4'

/** The card title `h2`: the serif, no page-section margin. */
export const KITCHEN_CARD_TITLE =
  'm-0 font-heading text-xl leading-tight font-medium'

/** The title link: underlined in the accent, `::after` makes the card the target. */
export const KITCHEN_CARD_LINK =
  "outline-none text-foreground underline decoration-primary decoration-[1.5px] underline-offset-4 [overflow-wrap:anywhere] after:absolute after:inset-0 after:content-[''] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-solid focus-visible:after:outline-ring"

/** The card summary: muted, no outer margin. */
export const KITCHEN_CARD_SUMMARY = 'm-0 text-muted-foreground'

/** The controls card: three labelled chip rows, spaced. */
export const KITCHEN_CONTROLS = 'gap-3 p-4'

/** A chip row's chips: wrap on a narrow screen. */
export const KITCHEN_CHIPS = 'flex flex-wrap gap-2'

/** The wake-lock status line under the controls: muted, small gap above. */
export const KITCHEN_STATUS = 'muted mt-2 mb-0'

/** The Cook mode progress line and Start over, side by side. */
export const KITCHEN_PROGRESS_BAR =
  'mb-2 flex flex-wrap items-center justify-between gap-3'

/** The Start over button while there is nothing to clear: it stays focusable. */
export const KITCHEN_DISABLED =
  'aria-disabled:cursor-not-allowed aria-disabled:opacity-55'

/** The page header's room below the title block. */
export const KITCHEN_HEADER = 'mb-6'

/** The header's lede: a gap under the h1, reading width. */
export const KITCHEN_LEDE =
  'm-0 mt-2 max-w-[min(45rem,68ch)] text-muted-foreground'

/** The Cook mode step content: shrinks and breaks a long word. */
export const KITCHEN_COOK_CONTENT = 'min-w-0 flex-1 [overflow-wrap:anywhere]'
