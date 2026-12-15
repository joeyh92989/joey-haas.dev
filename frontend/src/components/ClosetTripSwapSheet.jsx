import { useEffect, useId, useRef, useState } from 'react'
import { adminCopy } from '../content/adminCopy.js'
import { pool } from '../lib/closetTrips.js'
import { READ_DEADLINE_MS, withDeadline } from '../lib/waits.js'
import {
  SWAP_ACTIONS,
  SWAP_BODY,
  SWAP_CANCEL,
  SWAP_CHOICE,
  SWAP_CHOICE_TEXT,
  SWAP_LIST,
  SWAP_TITLE,
} from './adminHomeClasses.js'
import { btn } from './closetClasses.js'
import { Swatch } from './OutfitSwatches.jsx'
import Sheet from './Sheet.jsx'
import { GARMENT_NAME_TEXT, GARMENT_STAT } from './ui/garment-text.js'

const copy = adminCopy.closetTrips.detail
const words = copy.sheet

/** The pool for one day and slot, and the pick or the clear that follows. */
function SwapBody({
  titleId,
  tripId,
  target,
  onClose,
  onSwap,
  onSaved,
  onEnded,
  onBusy,
}) {
  const { day, slot, label, piece } = target
  // {pieces} once read, {error} when the read failed.
  const [read, setRead] = useState(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  // The newest onEnded, so a parent render never restarts the pool read.
  const ended = useRef(onEnded)
  useEffect(() => {
    ended.current = onEnded
  })

  useEffect(() => {
    const controller = new AbortController()
    withDeadline((signal) => pool(tripId, day, slot, { signal }), {
      ms: READ_DEADLINE_MS,
      signal: controller.signal,
    })
      .then((pieces) => {
        if (!controller.signal.aborted) setRead({ pieces })
      })
      .catch((failure) => {
        if (controller.signal.aborted) return
        if (failure?.message === 'HTTP 401' || failure?.message === 'HTTP 403')
          ended.current()
        else setRead({ error: true })
      })
    return () => controller.abort()
  }, [tripId, day, slot])

  async function choose(garmentId) {
    if (saving) return
    setSaving(true)
    onBusy(true)
    setMessage('')
    const result = await onSwap(day, slot, garmentId)
    onBusy(false)
    setSaving(false)
    if (result.ok && result.trip) {
      onSaved()
      return
    }
    if (result.status === 401 || result.status === 403) ended.current()
    else setMessage(result.detail ?? copy.swapFailed)
  }

  const others = (read?.pieces ?? []).filter((p) => p.id !== piece?.id)
  return (
    <div className={`sheet-body ${SWAP_BODY}`}>
      <h2 id={titleId} className={SWAP_TITLE}>
        {words.title(label, target.dayLabel)}
      </h2>
      {piece && (
        <p className="muted m-0">{words.current(piece.name ?? copy.aPiece)}</p>
      )}
      {!read && (
        <p className="muted" role="status">
          {words.loading}
        </p>
      )}
      {read?.error && (
        <p className="admin-error" role="alert">
          {words.loadFailed}
        </p>
      )}
      {saving && (
        <p className="muted" role="status">
          {words.saving}
        </p>
      )}
      {message && (
        <p className="admin-error" role="alert">
          {message}
        </p>
      )}
      {read?.pieces && others.length === 0 && (
        <p className="muted">{words.empty}</p>
      )}
      {others.length > 0 && (
        <ul className={SWAP_LIST}>
          {others.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className={SWAP_CHOICE}
                disabled={saving || !p.available}
                onClick={() => choose(p.id)}
              >
                <Swatch garment={p} />
                <span className={SWAP_CHOICE_TEXT}>
                  <span className={GARMENT_NAME_TEXT}>
                    {p.name ?? copy.aPiece}
                  </span>
                  {!p.available && (
                    <span className={GARMENT_STAT}>{copy.notInCloset}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className={`${SWAP_ACTIONS} gap-2`}>
        {piece?.swapped && (
          <button
            type="button"
            className={btn('plain')}
            disabled={saving}
            onClick={() => choose(null)}
          >
            {words.useDefault}
          </button>
        )}
        <button
          type="button"
          className={SWAP_CANCEL}
          disabled={saving}
          onClick={onClose}
        >
          {words.close}
        </button>
      </div>
    </div>
  )
}

/**
 * The swap sheet for one slot of one trip day: the day's pool from
 * `GET /trips/{id}/pool`, a pick or "Use the planned piece" through
 * `PUT /trips/{id}/swaps`, sent by the page's `onSwap` so it queues behind
 * every other write. `onSaved` says the pick landed.
 *
 * @param {object} props
 * @param {string} props.tripId
 * @param {{day: string, dayLabel: string, slot: string, label: string, piece: object|null}|null} props.target
 *   What is being swapped; null keeps the sheet shut.
 * @param {() => void} props.onClose
 * @param {(day: string, slot: string, garmentId: string|null) => Promise<{ok: boolean, status: number, trip?: object, detail?: string}>} props.onSwap
 * @param {() => void} props.onSaved
 * @param {() => void} props.onEnded The session is gone.
 */
export default function ClosetTripSwapSheet({
  tripId,
  target,
  onClose,
  onSwap,
  onSaved,
  onEnded,
}) {
  const titleId = useId()
  // Whether a pick is on its way: the sheet stays shut to closing until it lands.
  const busy = useRef(false)
  return (
    <Sheet
      open={Boolean(target)}
      onClose={onClose}
      labelledBy={titleId}
      canClose={() => !busy.current}
    >
      {target && (
        <SwapBody
          key={`${target.day}/${target.slot}`}
          titleId={titleId}
          tripId={tripId}
          target={target}
          onClose={onClose}
          onSwap={onSwap}
          onSaved={onSaved}
          onEnded={onEnded}
          onBusy={(on) => {
            busy.current = on
          }}
        />
      )}
    </Sheet>
  )
}
