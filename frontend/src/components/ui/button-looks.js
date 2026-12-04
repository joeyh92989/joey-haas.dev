import { buttonVariants } from './button-variants.js'

// The button and chip looks the Closet pages use, and the public sheets
// (wrap-up, swap, recommendation card) too. Plain strings over
// button-variants.js with no Base UI or `cn`. They live here, not in
// closetClasses.js, so a public route chunk can take them without loading
// the admin class module (#729). closetClasses.js re-exports them.

// #276: 44px tall on a phone. The legacy `.chip` and `.btn.sm` carried this in
// one media rule; a utility has to say it itself.
export const TAP = 'max-[700px]:min-h-11'

const VARIANTS = {
  primary: 'default',
  plain: 'outline',
  ghost: 'ghost',
  danger: 'destructive',
}

/**
 * A button or a link that looks like one.
 *
 * @param {'primary'|'plain'|'ghost'|'danger'} [kind]
 * @param {'default'|'sm'|'xs'} [size]
 * @returns {string} Class names.
 */
export function btn(kind = 'plain', size = 'default') {
  const look = buttonVariants({ variant: VARIANTS[kind], size })
  return size === 'sm' || size === 'default' ? `${look} ${TAP}` : look
}

/** A choice that can be pressed: the filter chip's look. */
export const chipBtn = `${buttonVariants({ variant: 'chip', size: 'chip' })} ${TAP}`
