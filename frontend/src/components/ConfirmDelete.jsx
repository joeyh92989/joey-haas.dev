import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CONFIRM_DETAIL } from './adminFormClasses.js'
import { btn } from './ui/button-looks.js'

/**
 * A Delete button that asks in place before it deletes: pressing it swaps
 * in "Delete for good" / "Keep it" (the pattern in GarmentForm). No browser
 * dialog, so it works the same on touch and in tests. While the delete is
 * in flight both buttons are disabled, so a double-click sends one request.
 *
 * @param {object} props
 * @param {() => (void | Promise<void>)} props.onConfirm  Runs only from "Delete for good".
 * @param {string} [props.subject]  What is being deleted; names the button for screen readers.
 * @param {string} [props.className]  Class for the Delete button.
 * @param {string} [props.label]  The first button's words; Delete by default.
 *   Redo reuses this component with its own words.
 * @param {string} [props.name]  The first button's accessible name when it
 *   differs from `label` plus `subject` (the bulk bar's "Delete 5").
 * @param {string} [props.confirmLabel]  The confirming button's words.
 * @param {string} [props.keepLabel]  The keeping button's words; "Keep it"
 *   by default. Escape on either armed button also keeps.
 * @param {string} [props.intro]  A first line shown once armed (Redo says
 *   where the row goes).
 * @param {string|null} [props.detail]  The line shown once armed: the row's
 *   name and what goes with it (docs/design-system.md, One of each).
 * @param {boolean} [props.ready]  False holds the confirming button off
 *   while `detail` is still being read, or could not be.
 * @param {boolean} [props.pressed]  Sets `aria-pressed` on the first button
 *   (a toggle that asks before it turns off).
 * @param {boolean} [props.disabled]  Disables the first button (the page is busy
 *   or there is nothing to act on).
 * @param {() => void} [props.onArm]  Called when the first button is
 *   pressed, so the page can fetch `detail`.
 * @param {HTMLElement|null} [props.into]  An element to draw the armed
 *   detail and buttons into (Redo the week's box under the header). The first
 *   button then stays where it is, off while armed; without it the armed
 *   buttons take its place.
 * @param {string} [props.armedLabel]  The box's group name when `into` is set.
 * @param {{confirm?: string, keep?: string, box?: string}} [props.armedClassName]  Classes
 *   for the two buttons shown once armed (`box` wraps them when `into` is set), in place of the legacy `.btn danger`
 *   and `.btn ghost` look (the shelf lists draw them from the Button look).
 */
export default function ConfirmDelete({
  onConfirm,
  subject,
  className,
  label = 'Delete',
  name,
  confirmLabel = 'Delete for good',
  keepLabel = 'Keep it',
  intro,
  detail,
  ready = true,
  disabled = false,
  pressed,
  onArm,
  armedClassName,
  into = null,
  armedLabel,
}) {
  const detailId = useId()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const deleteRef = useRef(null)
  const keepRef = useRef(null)
  const refocus = useRef(false)

  // Move focus with the swap so it never falls onto the page body.
  useEffect(() => {
    if (confirming) keepRef.current?.focus()
    else if (refocus.current) {
      refocus.current = false
      deleteRef.current?.focus()
    }
  }, [confirming])

  function close() {
    refocus.current = true
    setConfirming(false)
  }

  function escapeKeeps(event) {
    if (event.key === 'Escape' && !busy) {
      event.stopPropagation()
      close()
    }
  }

  async function confirm() {
    if (busy) return
    setBusy(true)
    try {
      await onConfirm()
    } catch (error) {
      // The caller reports its own errors; log this one so a caller that
      // throws is visible, then bring the button back.
      console.error(error)
    }
    // A successful delete usually unmounts this; if it did not, ask again.
    setBusy(false)
    close()
  }

  const armed = (
    <>
      {(intro || detail) && (
        <span
          className={`confirm-detail ${CONFIRM_DETAIL}`}
          id={detailId}
          role="status"
        >
          {intro} {detail}
        </span>
      )}
      <button
        type="button"
        className={armedClassName?.confirm ?? btn('danger', 'sm')}
        aria-label={
          subject
            ? confirmLabel === 'Delete for good'
              ? `Delete ${subject} for good`
              : `${confirmLabel}, ${subject}`
            : undefined
        }
        aria-describedby={detail ? detailId : undefined}
        onKeyDown={escapeKeeps}
        disabled={busy || !ready}
        aria-busy={busy}
        onClick={confirm}
      >
        {confirmLabel}
      </button>
      <button
        type="button"
        ref={keepRef}
        className={armedClassName?.keep ?? btn('ghost', 'sm')}
        aria-label={subject ? `Keep ${subject}` : undefined}
        disabled={busy}
        onKeyDown={escapeKeeps}
        onClick={close}
      >
        {keepLabel}
      </button>
    </>
  )
  if (confirming && !into) return armed
  const first = (
    <button
      type="button"
      ref={deleteRef}
      className={className}
      disabled={disabled || (confirming && Boolean(into))}
      aria-label={name ?? (subject ? `${label} ${subject}` : undefined)}
      aria-expanded={into ? confirming : undefined}
      aria-pressed={pressed}
      onClick={() => {
        setConfirming(true)
        onArm?.()
      }}
    >
      {label}
    </button>
  )
  if (!confirming || !into) return first
  return (
    <>
      {first}
      {createPortal(
        <div
          className={armedClassName?.box}
          data-confirm-box
          role="group"
          aria-label={armedLabel}
        >
          {armed}
        </div>,
        into,
      )}
    </>
  )
}
