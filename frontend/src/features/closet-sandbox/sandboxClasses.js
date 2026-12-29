// The public closet sandbox (/shelf/closet), as utilities. Plain strings with
// no imports but the shared chip look. A breakpoint is written as a media
// query so it includes the width itself, as useMediaQuery does.
import { CHIP_TAP } from '../../components/chipClasses.js'

export const SANDBOX_HEADER = '[&_h1]:mb-2'

export const SANDBOX_LEDE =
  'text-(--text-2) text-[1.125rem] mb-6 max-w-[min(45rem,68ch)] [@media(max-width:520px)]:text-[1rem] [@media(max-width:520px)]:mb-4'

export const SANDBOX_GRID =
  'grid [align-items:start] gap-6 grid-cols-[17.5rem_minmax(0,1fr)] [@media(max-width:900px)]:gap-4 [@media(max-width:900px)]:grid-cols-[minmax(0,1fr)]'

export const SANDBOX_SIDE =
  'grid gap-4 sticky top-4 [@media(max-width:900px)]:static'

export const SANDBOX_FINE = 'text-(--text-2) text-[0.8125rem]'

export const SANDBOX_MONO = 'text-(--text-2) font-mono text-[0.75rem]'

// The controls, in the sidebar and docked.
export const SANDBOX_DOCKED =
  'day-docked fixed inset-x-0 bottom-0 z-20 max-h-[80vh] overflow-y-auto rounded-none border-x-0 border-b-0 px-4 pt-2 pb-[calc(var(--space-2)+env(safe-area-inset-bottom))]'

/** Hidden in the dock. It follows the card's class, so a measurement that
 *  takes the card's docked look away brings the label back too. */
export const SANDBOX_DOCK_HIDDEN = '[.day-docked_&]:sr-only'

export const SANDBOX_DOCKBAR = 'flex items-center justify-between gap-3'

export const SANDBOX_HEADING =
  'text-[1.125rem] [@media(max-width:900px)]:sr-only'

export const SANDBOX_TEMPS =
  'grid gap-3 [@media(max-width:900px)]:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))]'

export const SANDBOX_LABEL =
  'block text-(--text) text-[0.8125rem] font-medium mb-1'

export const SANDBOX_STEPPER = 'inline-flex items-center gap-1'

export const SANDBOX_STEP =
  'size-11 flex-none cursor-pointer rounded-md border border-foreground bg-transparent text-(--text) text-[1.125rem] leading-none focus-ring [&:enabled:hover]:bg-background disabled:cursor-default disabled:border-dashed disabled:border-line-card disabled:opacity-60'

export const SANDBOX_VALUE =
  'min-w-17 text-center text-(--text) font-mono text-[1.125rem] font-medium [@media(max-width:520px)]:min-w-14 [@media(max-width:520px)]:text-[1rem]'

export const SANDBOX_CHIPS = 'flex flex-wrap gap-1'

/** A chip on a card: pressed, it takes the page's ground. */
export const SANDBOX_CHIP = `${CHIP_TAP} aria-pressed:bg-background`

/** Added to the chip for a radio drawn as one: its states come from the label. */
export const SANDBOX_RADIO = `${CHIP_TAP} has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-solid has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-ring data-[checked=true]:border-foreground data-[checked=true]:bg-background data-[checked=true]:font-medium data-[checked=true]:text-foreground data-[checked=true]:after:block [&_input]:absolute [&_input]:inset-0 [&_input]:m-0 [&_input]:cursor-pointer [&_input]:opacity-0`

// The result: the outfit large, the other two choices beside it.
export const SANDBOX_RESULT =
  'gap-0 px-4 py-4 text-[1rem] [@media(max-width:520px)]:px-3 [@media(max-width:520px)]:py-3'

export const SANDBOX_RESULT_TITLE =
  'text-[1.25rem] mb-3 [@media(max-width:520px)]:text-[1.125rem]'

export const SANDBOX_RESULT_GRID =
  'grid [align-items:start] gap-x-6 gap-y-4 grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] [@media(max-width:1100px)]:grid-cols-[minmax(0,1fr)]'

export const SANDBOX_FIT =
  'grid gap-3 [grid-template-columns:repeat(var(--n),minmax(0,1fr))] [@media(max-width:520px)]:gap-2'

export const SANDBOX_FIT_ITEM =
  'min-w-0 text-(--text) text-[0.875rem] font-semibold leading-[1.3] [overflow-wrap:anywhere] [@media(max-width:520px)]:text-[0.75rem]'

export const SANDBOX_FIT_SLOT =
  'block text-(--text-2) font-mono text-[0.75rem] font-normal [@media(max-width:520px)]:hidden'

export const SANDBOX_ALT =
  'border-t border-line-card pt-2 pb-3 first:border-t-0 first:pt-0'

export const SANDBOX_ALT_TITLE = 'font-sans text-[0.875rem] font-semibold'

export const SANDBOX_ALT_TEXT =
  'text-(--text-2) text-[0.8125rem] leading-[1.45]'

export const SANDBOX_MINIS = 'flex gap-1 my-1 [@media(max-width:520px)]:hidden'

// Garment art: a light ground in both themes, so navy and black read in dark
// and white reads by its outline.
export const SANDBOX_TILE =
  'relative flex flex-none items-center justify-center overflow-hidden rounded-[4px] bg-(--cutout-chip) [&_svg]:size-[86%]'

export const SANDBOX_TILE_RING =
  '[[data-theme=light]_&]:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--line)_35%,transparent)]'

export const SANDBOX_FIT_TILE = 'aspect-square w-full mb-2'

export const SANDBOX_MINI_TILE = 'size-9'

// The wardrobe, slot by slot.
export const SANDBOX_SLOT =
  'mt-0 border-t border-border py-4 first:border-t-0 [@media(max-width:520px)]:py-3'

export const SANDBOX_SLOT_HEAD = 'flex flex-wrap items-baseline gap-x-3'

export const SANDBOX_SLOT_TITLE = 'text-[1.125rem]'

export const SANDBOX_LOOSE =
  'border-l-[3px] border-l-(--badge) pl-3 mt-2 text-(--text-2) text-[0.875rem] [&_b]:text-(--text) [&_b]:font-semibold'

export const SANDBOX_PIECES =
  'grid gap-2 mt-3 grid-cols-[repeat(auto-fill,minmax(16.5rem,1fr))] [@media(max-width:520px)]:gap-1 [@media(max-width:520px)]:mt-2 [@media(max-width:520px)]:grid-cols-[minmax(0,1fr)]'

export const SANDBOX_PIECE =
  'relative flex gap-3 rounded-md border [@media(max-width:520px)]:items-center [@media(max-width:520px)]:gap-2'

export const SANDBOX_PIECE_STATUS = {
  picked:
    'border-foreground bg-card py-2 pr-2 pl-3 [@media(max-width:520px)]:py-1 shadow-[inset_4px_0_0_var(--accent),0_0_0_1px_var(--text)]',
  ranked: 'border-border bg-card p-2 [@media(max-width:520px)]:py-1',
  out: 'border-border border-dashed bg-transparent p-2 [@media(max-width:520px)]:py-1 [&_svg]:[fill-opacity:0.4] [&_svg_g]:opacity-40',
}

export const SANDBOX_PIECE_TILE =
  'size-18 self-start [@media(max-width:520px)]:size-11 [@media(max-width:520px)]:self-center'

/** The line through a ruled-out drawing. */
export const SANDBOX_STRUCK =
  "after:absolute after:inset-0 after:content-[''] after:bg-[linear-gradient(to_top_right,transparent_calc(50%-1px),var(--highlight-ink)_calc(50%-1px),var(--highlight-ink)_calc(50%+1px),transparent_calc(50%+1px))] after:opacity-55"

export const SANDBOX_PIECE_BODY = 'min-w-0 [@media(max-width:520px)]:flex-1'

export const SANDBOX_PIECE_TOP =
  'contents [@media(max-width:520px)]:flex [@media(max-width:520px)]:flex-wrap [@media(max-width:520px)]:items-center [@media(max-width:520px)]:justify-between [@media(max-width:520px)]:gap-x-2'

export const SANDBOX_PIECE_NAME =
  'text-(--text) text-[0.875rem] font-semibold leading-[1.3]'

export const SANDBOX_PIECE_META = `${SANDBOX_MONO} leading-[1.4] [@media(max-width:520px)]:hidden`

export const SANDBOX_PIECE_STATE =
  'flex flex-wrap gap-1 my-1 [@media(max-width:520px)]:my-0'

export const SANDBOX_PIECE_WHY =
  'text-(--text-2) text-[0.8125rem] leading-[1.4] [@media(max-width:520px)]:text-[0.75rem]'

export const SANDBOX_SCORE =
  'text-(--text) font-mono text-[0.75rem] whitespace-nowrap'

// State marks: a word first, the border style second, colour last.
export const SANDBOX_MARK =
  'inline-flex items-center gap-1 rounded-[999px] border px-2 text-[0.75rem] font-medium leading-[1.4] whitespace-nowrap'

export const SANDBOX_MARKS = {
  picked: 'border-(--accent) bg-(--accent) text-(--accent-ink)',
  ranked: 'border-current text-(--text)',
  out: 'border-current border-dashed text-(--text-2)',
  unneeded: 'border-current border-dotted text-(--text-2)',
  loosened: 'border-(--badge) text-(--badge)',
}

/** A layer the day does not need: one quiet line, not a card each. */
export const SANDBOX_IDLE =
  'flex flex-wrap gap-x-4 gap-y-2 mt-2 [@media(max-width:520px)]:gap-x-3 [@media(max-width:520px)]:gap-y-1'

export const SANDBOX_IDLE_ITEM =
  'flex items-center gap-2 text-(--text-2) text-[0.875rem] [@media(max-width:520px)]:text-[0.8125rem]'

// The hatch lies under the drawing, so it never crosses the outline.
export const SANDBOX_IDLE_TILE =
  "size-9 [&_svg]:relative [&_svg]:[fill-opacity:0.4] [&_svg_g]:opacity-40 before:absolute before:inset-0 before:content-[''] before:bg-[repeating-linear-gradient(135deg,var(--highlight-ink)_0_2px,transparent_2px_7px)] before:opacity-35"
