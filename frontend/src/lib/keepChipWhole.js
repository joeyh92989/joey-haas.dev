// @ts-check
/**
 * Focus handler for a sideways-scrolling row of chips (`WEEK_CHIPS`): when a
 * chip takes focus half out of the row, scroll the row (its `scrollLeft`,
 * never the window) until the chip and its focus ring (2px outline, 2px
 * offset) are whole. Put it on the row; focus events bubble in React.
 *
 * @param {import('react').FocusEvent<HTMLElement>} event
 */
const RING = 6

export function keepChipWhole(event) {
  const row = event.currentTarget
  const chip = event.target
  if (!row || !chip || chip === row || row.scrollWidth <= row.clientWidth) {
    return
  }
  const box = row.getBoundingClientRect()
  const at = chip.getBoundingClientRect()
  if (at.left - RING < box.left) {
    row.scrollLeft += at.left - RING - box.left
  } else if (at.right + RING > box.right) {
    row.scrollLeft += at.right + RING - box.right
  }
}
