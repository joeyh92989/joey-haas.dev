import { useEffect, useId, useRef, useState } from 'react'
import { adminCopy } from '../content/adminCopy.js'
import { listingDraft, suggestedPrice } from '../lib/listing.js'
import Sheet from './Sheet.jsx'
import { btn } from './closetClasses.js'
import { Part, Photo, Price, Tray } from './ListingDraftParts.jsx'
import {
  EVIDENCE,
  EVIDENCE_FLAG,
  LISTING_BODY,
  LISTING_CHECKS,
  LISTING_DESCRIPTION,
  LISTING_HEAD,
  LISTING_MAIN,
  LISTING_SCROLL,
  LISTING_SHEET,
  LISTING_TITLE,
} from './closetReviewClasses.js'

const copy = adminCopy.closetListing

/**
 * Draft listing: the title, price and description for a resale listing, as a
 * buyer would see them. Title and description can be edited in place, and one
 * tray copies the three in turn. Nothing is stored: closing drops the edits
 * and the ticks.
 *
 * @param {object} props
 * @param {object|null} props.garment A saved `GarmentOut`; the sheet is open
 *   while it is set.
 * @param {string|null} [props.size] The profile's size for the category; the
 *   garment's own wins.
 * @param {'ready'|'loading'|'failed'} [props.sizes] Where the read of the
 *   profile's sizes stands. It matters only to a garment with no size.
 * @param {string} [props.paidHref] Where "Add what you paid" links to.
 * @param {() => void} [props.onAddPaid] What it does, without `paidHref`.
 * @param {import('react').RefObject<HTMLElement>} [props.returnFocus] As
 *   for `Sheet`.
 * @param {() => void} props.onClose
 */
export default function ListingDraftSheet({
  garment,
  returnFocus,
  onClose,
  ...rest
}) {
  const titleId = useId()
  return (
    <Sheet
      open={Boolean(garment)}
      onClose={onClose}
      labelledBy={titleId}
      returnFocus={returnFocus}
      className={`listing-sheet ${LISTING_SHEET}`}
    >
      {garment && (
        <DraftBody
          titleId={titleId}
          garment={garment}
          onClose={onClose}
          {...rest}
        />
      )}
    </Sheet>
  )
}

/** What to look at before posting: what is missing, and the owner's note. */
function checksFor({ title, description, missing }, sizes, text) {
  const blank = (value) => !value.trim()
  return [
    title === null && copy.noName,
    // A part the owner emptied; one with nothing to say is named below.
    title !== null && blank(text.title) && copy.noTitle,
    description && blank(text.description) && copy.noDescription,
    ...missing.map((fact) =>
      fact === 'size' && sizes === 'failed'
        ? copy.sizesFailed
        : copy.missing[fact],
    ),
    !missing.includes('notes') && !blank(text.description) && copy.ownNote,
  ].filter(Boolean)
}

function DraftBody({
  titleId,
  garment,
  size = null,
  sizes = 'ready',
  paidHref,
  onAddPaid,
  onClose,
}) {
  const root = useRef(null)
  const [edits, setEdits] = useState({})
  const [editing, setEditing] = useState(null)
  // The text each part last put on the clipboard.
  const [copied, setCopied] = useState({})
  // The last copy's outcome: `{part}`, `{refused: true}` or null.
  const [outcome, setOutcome] = useState(null)
  // Bumped by every copy and edit: a write that lands after a later one
  // leaves the status line and the focus alone.
  const turn = useRef(0)
  const closeButton = useRef(null)
  // Where focus, or the selection, goes once this render lands.
  const [after, setAfter] = useState(null)

  useEffect(() => {
    if (!after) return
    const el =
      root.current.querySelector(after.target) ??
      (after.fallback && root.current.querySelector(after.fallback))
    if (!el) return
    if (!after.select) {
      el.focus()
      return
    }
    el.scrollIntoView?.({ block: 'nearest' })
    const range = document.createRange()
    range.selectNodeContents(el)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
  }, [after])

  const waiting = sizes === 'loading' && !garment.size
  const waited = useRef(waiting)
  // Close held focus only for want of anything else: once the draft is in,
  // the first Copy takes it, so Enter does not close the sheet.
  useEffect(() => {
    if (
      waited.current &&
      !waiting &&
      document.activeElement === closeButton.current
    )
      root.current.querySelector('[data-autofocus]')?.focus()
    waited.current = waiting
  }, [waiting])

  const draft = listingDraft(garment, size)
  const price = suggestedPrice(garment)
  const text = {
    title: edits.title ?? draft.title,
    description: edits.description ?? draft.description,
    price: price?.kind === 'price' ? String(price.amount) : null,
  }
  const parts = ['title', 'description', 'price'].filter((part) =>
    text[part]?.trim(),
  )
  // Ticked while the clipboard got the text now shown.
  const ticked = Object.fromEntries(
    parts.map((part) => [part, copied[part] === text[part]]),
  )
  const next = parts.find((part) => !ticked[part])
  const checks = checksFor(draft, sizes, text)
  let message = ''
  if (outcome?.refused) message = copy.refused
  else if (outcome && ticked[outcome.part])
    message = `${copy.copied(copy[outcome.part])} ${next ? copy.next(copy[next]) : copy.allCopied}`

  function focusOn(name) {
    setAfter({ target: `[data-focus="${name}"]` })
  }

  function change(part, value) {
    setEdits((was) => ({ ...was, [part]: value }))
  }

  async function copyPart(part) {
    const value = text[part]
    const mine = ++turn.current
    setEditing(null)
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      if (mine !== turn.current) return
      setOutcome({ refused: true })
      setAfter({ target: `[data-part="${part}"]`, select: true })
      return
    }
    setCopied((was) => ({ ...was, [part]: value }))
    if (mine !== turn.current) return
    setOutcome({ part })
    // The next one still to copy, as the render that follows marks it.
    setAfter({
      target: '[data-autofocus]',
      fallback: `[data-focus="copy-${part}"]`,
    })
  }

  function partProps(part) {
    return {
      part,
      value: text[part],
      editing: editing === part,
      onChange: (value) => change(part, value),
      onEdit: () => {
        turn.current += 1
        setEditing(part)
        setOutcome(null)
        focusOn(`field-${part}`)
      },
      onDone: () => {
        setEditing(null)
        focusOn(`edit-${part}`)
      },
    }
  }

  return (
    <div ref={root} className="contents">
      <div className={LISTING_HEAD}>
        <h2 id={titleId}>{copy.heading}</h2>
        <button
          ref={closeButton}
          type="button"
          className={btn('ghost', 'sm')}
          data-autofocus={waiting || parts.length === 0 || undefined}
          onClick={onClose}
        >
          {copy.close}
        </button>
      </div>
      <div className={LISTING_SCROLL}>
        {waiting ? (
          <p className="muted p-4" role="status">
            {copy.loadingSizes}
          </p>
        ) : (
          <div className={LISTING_BODY}>
            <Photo garment={garment} />
            <div className={LISTING_MAIN}>
              {draft.title !== null && (
                <Part className={LISTING_TITLE} {...partProps('title')} />
              )}
              <Price price={price} paidHref={paidHref} onAddPaid={onAddPaid} />
              <Part
                className={LISTING_DESCRIPTION}
                {...partProps('description')}
              />
              {checks.length > 0 && (
                <div className={LISTING_CHECKS}>
                  <h3>{copy.check}</h3>
                  <ul className={EVIDENCE}>
                    {checks.map((line) => (
                      <li key={line} className={EVIDENCE_FLAG}>
                        {line}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      {!waiting && (
        <Tray
          parts={parts}
          copied={ticked}
          message={message}
          onCopy={copyPart}
        />
      )}
    </div>
  )
}
