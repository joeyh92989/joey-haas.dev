import { useId, useState } from 'react'
import Sheet from '../Sheet.jsx'
import { Button } from '../ui/button.jsx'
import { Input } from '../ui/input.jsx'
import { CALM } from '../adminHomeClasses.js'
import { ACTION_ERROR } from '../../content/status.js'
import { ownerDay } from '../../lib/formatDate.js'
import { RATINGS } from '../../lib/watch.js'
import { QUEUE_NOTE_MAX, wrapBlocker } from '../../lib/watchQueue.js'
import Chip from './Chip.jsx'
import {
  CHIPS,
  CHIP_RATING,
  DATE_FIELD,
  FIELDSET,
  FIELD_PHONE,
  FORM,
  LEGEND,
  QUEUE_SHEET,
  QUEUE_SHEET_HEAD,
  RATING_CHIPS,
  WATCH_ACTIONS,
  WATCH_HINT,
  WATCH_LABEL,
  WHY,
} from '../watchLogClasses.js'

const TITLE_ID = 'queue-wrap-up-title'

/**
 * The Wrap up sheet for a queue entry: date, a 1 to 10 rating, a one-line
 * note, Save and Cancel. A `Sheet`, so focus is trapped and Escape closes it.
 * A refused save keeps the sheet open with the API's words.
 *
 * @param {object} props
 * @param {{title: string, year: number | null, kind: string} | null} props.entry
 *   The entry being wrapped up, or null while closed.
 * @param {string} props.what What was watched, for the sub-heading.
 * @param {() => void} props.onClose
 * @param {(form: {date: string, rating: number | null, note: string}) => Promise<void>} props.onSave
 *   Rejects with an Error to keep the sheet open.
 */
export default function QueueWrapUp({ entry, what, onClose, onSave }) {
  const [busy, setBusy] = useState(false)
  const open = entry != null
  return (
    <Sheet
      open={open}
      onClose={onClose}
      canClose={() => !busy}
      labelledBy={TITLE_ID}
      initialFocus="[data-autofocus]"
    >
      {open && (
        <WrapForm
          what={what}
          busy={busy}
          onBusy={setBusy}
          onClose={onClose}
          onSave={onSave}
        />
      )}
    </Sheet>
  )
}

/** The form, mounted fresh for each entry it opens on. */
function WrapForm({ what, busy, onBusy, onClose, onSave }) {
  const uid = useId()
  const today = ownerDay()
  const [date, setDate] = useState(today)
  const [rating, setRating] = useState(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState(null)
  const blocker = wrapBlocker({ date })

  async function submit(event) {
    event.preventDefault()
    if (blocker || busy) return
    onBusy(true)
    setError(null)
    try {
      await onSave({ date, rating, note })
    } catch (failure) {
      setError(failure.message || ACTION_ERROR)
    } finally {
      onBusy(false)
    }
  }

  return (
    <div className={QUEUE_SHEET}>
      <div className={QUEUE_SHEET_HEAD}>
        <h2 id={TITLE_ID}>Wrap up</h2>
        <p className="muted">{what}</p>
      </div>
      <form className={FORM} onSubmit={submit} noValidate>
        <div>
          <label className={WATCH_LABEL} htmlFor={`${uid}-date`}>
            Date
          </label>
          <Input
            id={`${uid}-date`}
            data-autofocus
            className={`${DATE_FIELD} ${FIELD_PHONE}`}
            type="date"
            value={date}
            max={today}
            onChange={(event) => setDate(event.target.value)}
          />
        </div>
        <fieldset className={FIELDSET}>
          <legend className={LEGEND}>
            Rating <span className={WATCH_HINT}>1 to 10</span>
          </legend>
          <div className={`${CHIPS} ${RATING_CHIPS}`}>
            {RATINGS.map((n) => (
              <Chip
                key={n}
                name={`${uid}-rating`}
                value={n}
                className={CHIP_RATING}
                checked={rating === n}
                onChange={() => setRating(n)}
                // A second press on the chosen rating clears it.
                onClick={() => rating === n && setRating(null)}
              >
                {n}
              </Chip>
            ))}
          </div>
        </fieldset>
        <div>
          <label className={WATCH_LABEL} htmlFor={`${uid}-note`}>
            Note <span className={WATCH_HINT}>one line</span>
          </label>
          <Input
            id={`${uid}-note`}
            className={FIELD_PHONE}
            value={note}
            maxLength={QUEUE_NOTE_MAX}
            autoComplete="off"
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        {error && (
          <p className="admin-error" role="alert">
            {error}
          </p>
        )}
        <div className={WATCH_ACTIONS}>
          <Button
            type="submit"
            className={`tap-tablet ${CALM}`}
            disabled={Boolean(blocker) || busy}
          >
            Save
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="tap-tablet"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </Button>
          <span className={WHY} role="status">
            {blocker ?? ''}
          </span>
        </div>
      </form>
    </div>
  )
}
