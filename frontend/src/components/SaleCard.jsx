import { useEffect, useId, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { adminCopy } from '../content/adminCopy.js'
import { ACTION_ERROR, SESSION_ENDED } from '../content/status.js'
import { readQuery } from '../lib/adminQueries.js'
import { apiFetch, errorMessage } from '../lib/api.js'
import { dollarWords, readPrice, saleKey } from '../lib/closetSold.js'
import { dayWords } from '../lib/releaseWords.js'
import { btn } from './closetClasses.js'
import {
  SALE_CARD,
  SALE_FACT,
  SALE_FORM,
  SALE_LABEL,
  SALE_MONEY,
  SALE_PRICE_ROW,
  SALE_ROWS,
  SALE_SAID,
  SALE_TERM,
  SOLD_ACT,
  SOLD_MESSAGE,
} from './closetReviewClasses.js'
import LoadState from './LoadState.jsx'
import PriceField from './PriceField.jsx'
import SectionCard from './SectionCard.jsx'

const words = adminCopy.closetSale
const sold = adminCopy.closetSold

/** What the total counts as paid: the garment's own price, else the store's. */
function paidWords(garment) {
  if (garment.paid != null) return dollarWords(garment.paid)
  if (garment.product_price != null)
    return words.storePrice(dollarWords(garment.product_price))
  return words.notSet
}

/**
 * The "Sold for" field. It shows the saved price until it is typed in, so a
 * newer read moves an untouched field and never a typed one.
 */
function PriceForm({
  garment,
  saved,
  busy,
  inputRef,
  onWrite,
  onSaved,
  onMissing,
}) {
  const id = useId()
  // null: nothing typed since the last save or cancel.
  const [draft, setDraft] = useState(null)
  // The browser holds text it can't read, and then the value is ''.
  const [bad, setBad] = useState(false)
  // The state draws it; the ref stops a second press before the next render.
  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [refused, setRefused] = useState(false)
  // 'saved' or 'cleared', after a save.
  const [said, setSaid] = useState(null)
  // A save that answers after the card has gone writes nothing.
  const liveRef = useRef(true)
  useEffect(() => {
    liveRef.current = true
    return () => {
      liveRef.current = false
    }
  }, [])

  const text = draft ?? saved ?? ''
  const read = readPrice(text, bad)
  const dirty =
    draft !== null && (read.error !== undefined || read.price !== saved)
  const clearing = text.trim() === '' && !bad && saved !== null

  function reset() {
    setDraft(null)
    setBad(false)
    setError(null)
    setRefused(false)
  }

  function cancel() {
    // Text the browser couldn't read stays unless the value is set by hand.
    inputRef.current.value = saved ?? ''
    inputRef.current.focus()
    reset()
  }

  function type(event) {
    setDraft(event.target.value)
    setBad(event.target.validity.badInput)
    setError(null)
    setRefused(false)
    setSaid(null)
  }

  function escape(event) {
    if (event.key !== 'Escape') return
    event.preventDefault()
    if (!savingRef.current && (dirty || error)) cancel()
  }

  async function submit(event) {
    event.preventDefault()
    if (savingRef.current || busy) return
    const input = inputRef.current
    const now = readPrice(input.value, input.validity.badInput)
    // The pressed button is about to be disabled or removed.
    input.focus()
    setSaid(null)
    setRefused(Boolean(now.error))
    if (now.error) {
      setError(now.error)
      return
    }
    if (now.price === saved) {
      reset()
      return
    }
    savingRef.current = true
    setSaving(true)
    setError(null)
    const failed = await send(now.price)
    savingRef.current = false
    if (!liveRef.current) return
    setSaving(false)
    setError(failed)
  }

  /** Resolves to the words of a failed save, which keeps the typed price. */
  async function send(price) {
    try {
      const response = await apiFetch(saleKey(garment.id)[0], {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sold_price: price }),
      })
      // A late answer has nothing left to tell.
      if (!liveRef.current) return null
      if (response.status === 401 || response.status === 403)
        return SESSION_ENDED
      // No current sale: something moved the piece since the card was drawn.
      if (response.status === 404)
        return (await onMissing()) ? null : ACTION_ERROR
      if (!response.ok) return await errorMessage(response)
      const answer = await response.json()
      if (!liveRef.current) return null
      await onWrite(answer)
      setDraft(null)
      setBad(false)
      setSaid(price === null ? 'cleared' : 'saved')
      onSaved()
      return null
    } catch {
      return ACTION_ERROR
    }
  }

  let line = null
  if (!error) {
    if (said) line = words[said]
    else if (clearing) line = words.clearing(dollarWords(saved))
    else if (saved === null && text.trim() === '' && !bad) line = words.none
  }

  return (
    <div className={SALE_PRICE_ROW}>
      <label htmlFor={`${id}-price`} className={SALE_LABEL}>
        {sold.label}
      </label>
      <form
        className={SALE_FORM}
        aria-label={words.form(garment.name)}
        aria-busy={saving}
        noValidate
        onSubmit={submit}
      >
        <PriceField
          ref={inputRef}
          id={`${id}-price`}
          className={SALE_MONEY}
          value={text}
          readOnly={saving}
          aria-invalid={error && refused ? true : undefined}
          aria-describedby={`${id}-error ${id}-said`}
          onInput={type}
          onKeyDown={escape}
        />
        {(saving || dirty || error) && (
          <>
            <button
              type="submit"
              className={`${btn('plain', 'sm')} ${SOLD_ACT}`}
              disabled={busy || saving}
              onKeyDown={escape}
            >
              {saving ? sold.saving : clearing ? words.clear : words.save}
            </button>
            <button
              type="button"
              className={`${btn('ghost', 'sm')} ${SOLD_ACT}`}
              disabled={saving}
              onClick={cancel}
              onKeyDown={escape}
            >
              {sold.cancel}
            </button>
          </>
        )}
        {/* Both always in the page, so a screen reader hears the words arrive. */}
        <p
          id={`${id}-error`}
          className={`admin-error ${SOLD_MESSAGE}`}
          role="alert"
        >
          {error}
        </p>
        <p id={`${id}-said`} className={SALE_SAID} role="status">
          {line}
        </p>
      </form>
    </div>
  )
}

/**
 * A gone piece's current sale (#1345): the day, what was paid and what it sold
 * for, which can be added, changed or cleared here. A piece with no current
 * sale (gone by hand) has no card. Draw it only for a `gone` garment.
 *
 * @param {object} props
 * @param {object} props.garment A `GarmentOut` row, with its shown name.
 * @param {boolean} props.busy The page is writing something.
 * @param {() => void} props.onSaved A price was written.
 * @param {() => Promise<boolean>} props.onMissing A save found no sale: read
 *   the piece and the sale again. Resolves true when the card is going, false
 *   when it stays, and then the field says the price was not saved.
 */
export default function SaleCard({ garment, busy, onSaved, onMissing }) {
  const queryClient = useQueryClient()
  const key = saleKey(garment.id)
  const sale = useQuery({
    ...readQuery(key),
    // Nothing outlives the card: an Undo or another sale starts from a read.
    gcTime: 0,
    // A 404 is an answer, and a failure has its own Try again.
    retry: false,
  })
  const inputRef = useRef(null)
  // Try again is reading: its words and button stay up meanwhile.
  const [retrying, setRetrying] = useState(false)
  // The field it brings takes focus, once; a ref, as no draw depends on it.
  const wantsFocus = useRef(false)
  const loaded = sale.data !== undefined

  // Try again goes with the words; focus moves on to the field it brought.
  useEffect(() => {
    if (!loaded || !wantsFocus.current) return
    wantsFocus.current = false
    inputRef.current?.focus()
  }, [loaded])

  async function write(answer) {
    // A read sent before the save must not answer over it.
    await queryClient.cancelQueries({ queryKey: key })
    queryClient.setQueryData(key, answer)
  }

  async function retry() {
    // A second press would restart the read.
    if (sale.isFetching) return
    wantsFocus.current = true
    setRetrying(true)
    const result = await sale.refetch()
    // A later read, after a form save, is not this press's.
    if (result.error) wantsFocus.current = false
    setRetrying(false)
    if (result.error?.status === 404)
      document.getElementById('garment-status')?.focus()
  }

  const status = sale.error?.status
  // A lost session is the page's to say.
  if (status === 404 || status === 401 || status === 403) return null
  // A retry of a first read keeps the words up, and its button focused.
  const failed = !loaded && (sale.isError || retrying)
  if (!loaded && !failed) return null

  return (
    <div className={SALE_CARD}>
      <SectionCard title={words.title}>
        {failed ? (
          <LoadState failed onRetry={retry} />
        ) : (
          <div className={SALE_ROWS}>
            <div className={SALE_FACT}>
              <span className={SALE_TERM}>{words.soldOn}</span>
              <span>{dayWords(sale.data.decided_on)}</span>
            </div>
            <div className={SALE_FACT}>
              <span className={SALE_TERM}>{words.paid}</span>
              <span>{paidWords(garment)}</span>
            </div>
            <PriceForm
              garment={garment}
              saved={sale.data.sold_price}
              busy={busy}
              inputRef={inputRef}
              onWrite={write}
              onSaved={onSaved}
              onMissing={onMissing}
            />
          </div>
        )}
      </SectionCard>
    </div>
  )
}
