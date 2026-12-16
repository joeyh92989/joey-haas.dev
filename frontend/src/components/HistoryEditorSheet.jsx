import { useEffect, useId, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { adminCopy } from '../content/adminCopy.js'
import { ADMIN_KEYS, readQuery } from '../lib/adminQueries.js'
import { refreshGarments } from '../lib/closetLaundry.js'
import {
  CATEGORIES,
  OCCASION_LABELS,
  categoryLabel,
  deleteWore,
  loadHistory,
  longDate,
  recordWore,
  shortDate,
  statLine,
} from '../lib/closet.js'
import { WEEKDAY_SHORT, ownerDay } from '../lib/formatDate.js'
import { useLiveRead } from '../lib/useLiveRead.js'
import {
  SWAP_ACTIONS,
  SWAP_BODY,
  SWAP_CANCEL,
  SWAP_CHOICE,
  SWAP_CHOICE_TEXT,
  SWAP_LIST,
  SWAP_SLOTS,
  SWAP_TITLE,
} from './adminHomeClasses.js'
import { btn, chipBtn } from './ui/button-looks.js'
import { GARMENT_NAME_TEXT, GARMENT_STAT } from './ui/garment-text.js'
import { Swatch } from './OutfitSwatches.jsx'
import Sheet from './Sheet.jsx'

const copy = adminCopy.closetHistory.editor

/** How far back a missed day can be added: `WORE_DAYS_BACK` in the backend. */
const DAYS_BACK = 14
/** More than the window can hold, so one read covers every recorded day in it. */
const HISTORY_READ = 30
/** Slots a day can go without: the rest are asked for but not required. */
const OPTIONAL = new Set(['outer', 'mid', 'accessory'])

/** 'YYYY-MM-DD' shifted by whole days, in UTC like the rest of the dates. */
function shift(day, by) {
  const date = new Date(day)
  date.setUTCDate(date.getUTCDate() + by)
  return date.toISOString().slice(0, 10)
}

const chipText = (day) =>
  `${WEEKDAY_SHORT.format(new Date(day))}, ${shortDate(day)}`

const lower = (label) => label.toLowerCase()

/**
 * The editor for a worn day, opened by History's Edit and "Add a missed
 * day": one sheet for the whole outfit, so a change is one `POST /wore`
 * rather than one per swap. Slots and choices follow `SwapSheet`.
 *
 * @param {object} props
 * @param {boolean} props.open Whether the sheet is showing.
 * @param {string|null} props.day The day being edited, 'YYYY-MM-DD'; null
 *   when adding (the sheet offers the unrecorded days).
 * @param {object|null} props.initial The worn day as History lists it
 *   (`{day, occasion, bike, source, garments}`) when editing, else null.
 * @param {() => void} props.onClose Closes the sheet without saving.
 * @param {(result: {day: string, text?: string}) => void} props.onSaved Called
 *   after a save or an undo, so the page reloads and says what happened.
 */
export default function HistoryEditorSheet({
  open,
  day,
  initial,
  onClose,
  onSaved,
}) {
  const titleId = useId()
  return (
    <Sheet
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      className="swap-sheet"
    >
      {open && (
        <EditorBody
          titleId={titleId}
          day={day}
          initial={initial}
          onClose={onClose}
          onSaved={onSaved}
        />
      )}
    </Sheet>
  )
}

function EditorBody({ titleId, day: fixedDay, initial, onClose, onSaved }) {
  const dayId = useId()
  const occasionId = useId()
  const slotId = useId()
  const editing = Boolean(fixedDay)
  const queryClient = useQueryClient()
  const closetRead = useQuery(readQuery(ADMIN_KEYS.closetGarments))
  // Add mode reads which of the window's days are already recorded.
  const recordedRead = useLiveRead(
    editing ? null : () => loadHistory({ limit: HISTORY_READ }),
    [editing],
  )
  const [picked, setPicked] = useState(null)
  const [chosen, setChosen] = useState(() =>
    Object.fromEntries((initial?.garments ?? []).map((g) => [g.slot, g.id])),
  )
  const [slot, setSlot] = useState('top')
  const [occasion, setOccasion] = useState(initial?.occasion ?? 'office')
  const [bike, setBike] = useState(initial?.bike ?? false)
  const [confirming, setConfirming] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState(null)
  const removeRef = useRef(null)

  useEffect(() => {
    if (confirming) removeRef.current?.focus()
  }, [confirming])

  const garments = closetRead.data?.garments ?? null
  const unworn = (() => {
    if (editing || !recordedRead.data) return null
    const worn = new Set(recordedRead.data.days.map((d) => d.day))
    const today = ownerDay()
    // Today stays on the Today page, so the picker starts at yesterday.
    return Array.from({ length: DAYS_BACK }, (_, i) =>
      shift(today, -(i + 1)),
    ).filter((d) => !worn.has(d))
  })()
  const day = editing ? fixedDay : (picked ?? unworn?.[0] ?? null)

  const byId = new Map((garments ?? []).map((g) => [g.id, g]))
  const slotsShown = CATEGORIES.map((c) => c.value)
  const ids = slotsShown.filter((s) => chosen[s]).map((s) => [s, chosen[s]])
  const count = ids.length
  const label = categoryLabel(slot) ?? slot
  const currentId = chosen[slot]
  const current = byId.get(currentId)
  const options = (garments ?? []).filter(
    (g) => g.category === slot && g.id !== currentId,
  )

  function pick(id) {
    setChosen((c) => {
      const next = { ...c }
      if (id) next[slot] = id
      else delete next[slot]
      return next
    })
    setError(null)
  }

  async function save() {
    setWorking(true)
    setError(null)
    try {
      const result = await recordWore({
        day,
        occasion,
        bike,
        source: 'own',
        garments: ids.map(([s, id]) => ({ slot: s, id })),
      })
      if (result.ok) {
        await refreshGarments(queryClient)
        const words = longDate(day)
        const moved = result.moved.length
        onSaved({
          day,
          text:
            (editing ? copy.saved(words) : copy.recorded(words)) +
            (moved ? copy.moved(moved) : ''),
        })
        return
      }
      setError({
        kind: 'save',
        text: result.busy
          ? copy.busy
          : result.status === 422
            ? copy.rejected
            : copy.failed,
      })
    } catch {
      setError({ kind: 'save', text: copy.failed })
    }
    setWorking(false)
  }

  async function undo() {
    setWorking(true)
    setError(null)
    try {
      const result = await deleteWore(day)
      if (result.ok || result.missing) {
        await refreshGarments(queryClient)
        onSaved({ day, text: copy.undone(longDate(day)) })
        return
      }
      // DELETE never answers 409, so every failure reads the same. The
      // confirmation stays open: its danger button is the retry.
      setError({ kind: 'undo', text: copy.undoFailed })
    } catch {
      setError({ kind: 'undo', text: copy.undoFailed })
    }
    setWorking(false)
  }

  const noDays = unworn && unworn.length === 0
  const canSave = Boolean(day) && count > 0 && !working && Boolean(garments)

  return (
    <div className={`sheet-body ${SWAP_BODY}`}>
      <h2 id={titleId} className={SWAP_TITLE}>
        {editing ? copy.editTitle(longDate(day)) : copy.addTitle}
      </h2>
      <p className="muted m-0">{editing ? copy.editLine : copy.addLine}</p>
      {!editing && (
        <div className="grid gap-1.5">
          <span id={dayId} className="muted m-0 text-sm">
            {copy.day}
          </span>
          {!recordedRead.data && !recordedRead.failed && (
            <p className="muted m-0">{copy.loading}</p>
          )}
          {recordedRead.failed && (
            <p className="admin-error" role="alert">
              {copy.daysFailed}
            </p>
          )}
          {noDays && <p className="muted m-0">{copy.noDays}</p>}
          {unworn && unworn.length > 0 && (
            <div className={SWAP_SLOTS} role="group" aria-labelledby={dayId}>
              {unworn.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={chipBtn}
                  aria-pressed={d === day}
                  data-autofocus={d === day ? '' : undefined}
                  onClick={() => setPicked(d)}
                >
                  {chipText(d)}
                </button>
              ))}
            </div>
          )}
          <p className="muted m-0 font-mono text-xs">{copy.dayNote}</p>
        </div>
      )}
      {!editing && (
        <div className="grid gap-1.5">
          <span id={occasionId} className="muted m-0 text-sm">
            {copy.occasion}
          </span>
          <div className={SWAP_SLOTS} role="group" aria-labelledby={occasionId}>
            {Object.entries(OCCASION_LABELS).map(([value, text]) => (
              <button
                key={value}
                type="button"
                className={chipBtn}
                aria-pressed={occasion === value}
                onClick={() => setOccasion(value)}
              >
                {text}
              </button>
            ))}
            <button
              type="button"
              className={chipBtn}
              aria-pressed={bike}
              onClick={() => setBike((b) => !b)}
            >
              {copy.bike}
            </button>
          </div>
        </div>
      )}
      <div className="grid gap-1.5">
        <span id={slotId} className="muted m-0 text-sm">
          {copy.piece}
        </span>
        <div className={SWAP_SLOTS} role="group" aria-labelledby={slotId}>
          {slotsShown.map((s) => {
            const piece = byId.get(chosen[s])
            return (
              <button
                key={s}
                type="button"
                className={chipBtn}
                aria-pressed={s === slot}
                data-autofocus={editing && s === 'top' ? '' : undefined}
                onClick={() => setSlot(s)}
              >
                {piece ? (
                  <Swatch
                    garment={piece}
                    className="inline-block h-4 w-3 shrink-0 overflow-hidden rounded-sm border border-border"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="inline-block h-4 w-3 shrink-0 rounded-sm border border-dashed border-border"
                  />
                )}
                {categoryLabel(s)}
                <span className="sr-only">: {piece ? piece.name : 'none'}</span>
              </button>
            )
          })}
        </div>
      </div>
      {!garments && !closetRead.isError && (
        <p className="muted m-0">{copy.loading}</p>
      )}
      {closetRead.isError && (
        <p className="admin-error" role="alert">
          {copy.loadFailed}
        </p>
      )}
      {garments && (
        <>
          <p className="m-0 flex items-center gap-2.5 text-sm">
            {current ? (
              <>
                <Swatch
                  garment={current}
                  className="inline-block h-5 w-4 shrink-0 overflow-hidden rounded-sm border border-border"
                />
                <span>
                  {copy.chosen(label)} <strong>{current.name}</strong>
                </span>
              </>
            ) : (
              <span className="muted">{copy.noneChosen(label)}</span>
            )}
          </p>
          <ul className={`swap-list ${SWAP_LIST}`}>
            {current && OPTIONAL.has(slot) && (
              <li>
                <button
                  type="button"
                  className={`swap-choice ${SWAP_CHOICE}`}
                  onClick={() => pick(null)}
                >
                  <span
                    aria-hidden="true"
                    className="inline-block h-8 w-6 shrink-0 rounded-sm border border-dashed border-border"
                  />
                  <span className={`swap-choice-text ${SWAP_CHOICE_TEXT}`}>
                    <span className={`garment-name ${GARMENT_NAME_TEXT}`}>
                      {copy.none(lower(label))}
                    </span>
                    <span className={`garment-stat ${GARMENT_STAT}`}>
                      {copy.noneNote(current.name)}
                    </span>
                  </span>
                </button>
              </li>
            )}
            {options.map((g) => (
              <li key={g.id}>
                <button
                  type="button"
                  className={`swap-choice ${SWAP_CHOICE}`}
                  onClick={() => pick(g.id)}
                >
                  <Swatch garment={g} />
                  <span className={`swap-choice-text ${SWAP_CHOICE_TEXT}`}>
                    <span className={`garment-name ${GARMENT_NAME_TEXT}`}>
                      {g.name}
                    </span>
                    <span className={`garment-stat ${GARMENT_STAT}`}>
                      {statLine(g)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {options.length === 0 && !current && (
            <p className="muted m-0">{copy.nothingInSlot}</p>
          )}
        </>
      )}
      {error && (
        <p className="admin-error" role="alert">
          {error.text}
        </p>
      )}
      {count === 0 && (
        <p className="muted m-0 font-mono text-xs">{copy.atLeastOne}</p>
      )}
      {confirming ? (
        <div
          role="group"
          aria-label={copy.undo}
          className="flex flex-wrap items-center gap-2 rounded-md border border-border p-3 text-sm"
        >
          <p className="m-0 basis-full">
            {copy.undoConfirm(
              longDate(day),
              initial?.garments?.length ?? count,
            )}
          </p>
          <button
            ref={removeRef}
            type="button"
            className={btn('danger', 'sm')}
            disabled={working}
            onClick={undo}
          >
            {copy.undo}
          </button>
          <button
            type="button"
            className={btn('plain', 'sm')}
            onClick={() => setConfirming(false)}
          >
            {copy.keep}
          </button>
        </div>
      ) : (
        <div className={`sheet-actions ${SWAP_ACTIONS} flex-wrap gap-2`}>
          {editing && (
            <button
              type="button"
              className={`${btn('danger')} mr-auto`}
              onClick={() => setConfirming(true)}
            >
              {copy.undo}
            </button>
          )}
          <button type="button" className={SWAP_CANCEL} onClick={onClose}>
            {copy.cancel}
          </button>
          <button
            type="button"
            className={btn('primary')}
            disabled={!canSave}
            onClick={save}
          >
            {working
              ? copy.saving
              : error?.kind === 'save'
                ? copy.retry
                : editing
                  ? copy.saveEdit
                  : copy.save}
          </button>
        </div>
      )}
    </div>
  )
}
