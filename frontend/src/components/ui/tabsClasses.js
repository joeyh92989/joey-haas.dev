/**
 * The underline-tab look (#528), shared so a control that is not a Base UI tab
 * can wear it: `TabsTrigger` and the 3D shelf's Light options (#856).
 */

/** A tab's resting look: text, hover underline, focus ring, and the hidden 3px accent bar. */
export const TAB_LOOK =
  'relative inline-flex cursor-pointer items-center justify-center gap-2 border-0 bg-transparent px-3.5 py-3 font-sans text-sm whitespace-nowrap text-foreground outline-none after:absolute after:inset-x-0 after:bottom-0 after:hidden after:h-[3px] after:bg-primary hover:underline focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-[-2px] focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-55'

/** The active tab: weight 500 and the accent bar (Base UI's `data-active`). */
export const TAB_ACTIVE = 'data-active:font-medium data-active:after:block'

/** The same active look for a checked radio (`aria-checked`). */
export const TAB_CHECKED = 'aria-checked:font-medium aria-checked:after:block'
