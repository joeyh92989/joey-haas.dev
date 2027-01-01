import { useEffect, useId, useRef, useState } from 'react'
import { adminCopy } from '../content/adminCopy.js'
import { readPrice } from '../lib/closetSold.js'
import { btn, field } from './closetClasses.js'
import {
  SOLD_ACT,
  SOLD_FORM,
  SOLD_LABEL,
  SOLD_MESSAGE,
  SOLD_MONEY,
} from './closetReviewClasses.js'

/**
 * What Mark sold opens in place (#1343), on Review and on a listed piece's
 * page: an optional price, Mark sold and Cancel. Enter confirms, Escape
 * cancels, and nothing responds twice while saving.
 *
 * @param {object} props
 * @param {string} props.name The garment's name, for the form's.
 * @param {boolean} props.busy The page is writing something.
 * @param {(price: string | null) => Promise<string | null>} props.onSubmit
 *   Resolves to the words of a failed save, which keeps the typed price.
 * @param {() => void} props.onCancel
 * @param {string} [props.className]
 */
export default function MarkSoldForm({
  name,
  busy,
  onSubmit,
  onCancel,
  className = '',
}) {
  const words = adminCopy.closetSold
  const id = useId()
  const inputRef = useRef(null)
  // The state draws it; the ref stops a second press before the next render.
  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  // Whether the words refuse the amount, as opposed to a save that failed.
  const [refused, setRefused] = useState(false)

  useEffect(() => {
    inputRef.current.focus()
  }, [])

  async function submit(event) {
    event.preventDefault()
    if (savingRef.current || busy) return
    const input = inputRef.current
    const read = readPrice(input.value, input.validity.badInput)
    // The pressed button is about to be disabled, which would drop focus.
    input.focus()
    setRefused(Boolean(read.error))
    if (read.error) {
      setError(read.error)
      return
    }
    savingRef.current = true
    setSaving(true)
    setError(null)
    const failed = await onSubmit(read.price)
    savingRef.current = false
    setSaving(false)
    setError(failed)
  }

  function escape(event) {
    if (event.key !== 'Escape') return
    event.preventDefault()
    // While anything is writing, the Mark sold that takes focus back is off.
    if (!savingRef.current && !busy) onCancel()
  }

  return (
    <form
      className={`${SOLD_FORM} ${className}`}
      aria-label={words.form(name)}
      aria-busy={saving}
      noValidate
      onSubmit={submit}
    >
      <label htmlFor={`${id}-price`} className={SOLD_LABEL}>
        {words.label}{' '}
        <span className="text-muted-foreground">{words.optional}</span>
      </label>
      <span className={SOLD_MONEY}>
        <span aria-hidden="true">$</span>
        <input
          ref={inputRef}
          id={`${id}-price`}
          className={`${field} flex-1 tap-phone`}
          type="number"
          inputMode="decimal"
          min="0.01"
          max="999999.99"
          step="0.01"
          autoComplete="off"
          enterKeyHint="done"
          readOnly={saving}
          aria-invalid={error && refused ? true : undefined}
          aria-describedby={`${id}-message`}
          onInput={() => setError(null)}
          onKeyDown={escape}
        />
      </span>
      <button
        type="submit"
        className={`${btn('plain', 'sm')} ${SOLD_ACT}`}
        disabled={busy || saving}
        onKeyDown={escape}
      >
        {saving ? words.saving : adminCopy.closetReview.markSold}
      </button>
      <button
        type="button"
        className={`${btn('ghost', 'sm')} ${SOLD_ACT}`}
        disabled={busy || saving}
        onClick={onCancel}
        onKeyDown={escape}
      >
        {words.cancel}
      </button>
      {/* Always in the page, so a screen reader hears the words arrive. */}
      <p
        id={`${id}-message`}
        className={`admin-error ${SOLD_MESSAGE}`}
        role="alert"
      >
        {error}
      </p>
    </form>
  )
}
