// Class strings for the /kitchen recipe components (#1056). Plain strings,
// no imports: safe in the entry chunk.

/** The ingredients list: no bullets, no indent. */
export const KITCHEN_LIST = 'm-0 list-none p-0'

/** An ingredient group's `h3`: the serif, a step under the section head. */
export const KITCHEN_GROUP_HEAD =
  'mt-6 mb-1 font-heading text-lg font-medium first:mt-0'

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

/** A checked step: the words in `--text-2` with a line-through, on the `li`. */
export const KITCHEN_STEP_DONE = 'text-muted-foreground line-through'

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
