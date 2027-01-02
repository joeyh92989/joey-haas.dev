import { SOLD_MONEY } from './closetReviewClasses.js'
import { field } from './closetClasses.js'
import { cx } from '../lib/cx.js'

/**
 * The "Sold for" amount: `$` and a number field with the API's limits, which
 * Mark sold and the Sale card share. The caller reads it with `readPrice`,
 * passing `validity.badInput`.
 *
 * @param {object} props The input's own (`id`, `ref`, `value`, handlers), and
 *   `className` for the row that holds the `$` and the field.
 */
export default function PriceField({ className, ...input }) {
  return (
    <span className={cx(SOLD_MONEY, className)}>
      <span aria-hidden="true">$</span>
      <input
        className={`${field} flex-1 tap-phone`}
        type="number"
        inputMode="decimal"
        min="0.01"
        max="999999.99"
        step="0.01"
        autoComplete="off"
        enterKeyHint="done"
        {...input}
      />
    </span>
  )
}
