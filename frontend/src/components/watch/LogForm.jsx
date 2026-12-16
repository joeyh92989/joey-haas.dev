import { useEffect, useId, useRef, useState } from 'react'
import { Input } from '../ui/input.jsx'
import { Button } from '../ui/button.jsx'
import { CALM } from '../adminHomeClasses.js'
import { ownerDay } from '../../lib/formatDate.js'
import {
  MODE_OPTIONS,
  NOTE_MAX,
  RATINGS,
  WHERE_OPTIONS,
  saveBlocker,
} from '../../lib/watch.js'
import {
  WATCH_ACTIONS,
  WATCH_CHIP,
  CHIPS,
  CHIP_INPUT,
  CHIP_RATING,
  DATE_FIELD,
  FIELDSET,
  FIELD_PHONE,
  FORM,
  WATCH_HINT,
  WATCH_LABEL,
  LEGEND,
  MINUTES_FIELD,
  MINUTES_ROW,
  MONO,
  RATING_CHIPS,
  REASON_PLAIN,
  WHY,
} from '../watchLogClasses.js'

/** A radio drawn as a chip: the native input stays, invisible, on top. */
function Chip({
  name,
  value,
  checked,
  onChange,
  onClick,
  className,
  children,
}) {
  return (
    <label className={className ? `${WATCH_CHIP} ${className}` : WATCH_CHIP}>
      <input
        className={CHIP_INPUT}
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={onChange}
        onClick={onClick}
      />
      {children}
    </label>
  )
}

/**
 * Step 2, "Log it": how it went, the fields that go with it, one Save. The
 * fields shown follow the mode (watched: date and where; stopped: minutes
 * and where, no date; seen before: rating only). Save stays off, with its
 * reason beside it, until the mode has what it needs.
 *
 * @param {object} props
 * @param {boolean} props.saving
 * @param {boolean} [props.initialPublic]  The film's state when it is known
 *   (a loaded log row). Left out, the form shows Private and always sends
 *   the choice, since the film may be older and public.
 * @param {boolean} [props.hiddenByDisc]  The film is public but its disc is
 *   private, so it stays off the public page; a note says so.
 * @param {string | null} props.error  A refused save, in words.
 * @param {() => void} props.onCancel
 * @param {(form: object) => void} props.onSave
 */
export default function LogForm({
  saving,
  error,
  onCancel,
  onSave,
  initialPublic,
  hiddenByDisc = false,
}) {
  const uid = useId()
  const formRef = useRef(null)
  const today = ownerDay()
  const [form, setForm] = useState({
    mode: 'watched',
    date: today,
    where: 'disc',
    minutes: '',
    rating: null,
    note: '',
    isPublic: initialPublic ?? false,
    initialPublic,
  })
  // The form opens with focus on the chosen outcome, so the keyboard carries
  // on from the film just picked.
  useEffect(() => {
    formRef.current?.querySelector('input:checked')?.focus()
  }, [])
  const set = (patch) => setForm((old) => ({ ...old, ...patch }))
  const blocker = saveBlocker(form)
  const { mode } = form

  function submit(event) {
    event.preventDefault()
    if (!blocker && !saving) onSave(form)
  }

  return (
    <form ref={formRef} className={FORM} onSubmit={submit} noValidate>
      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>How it went</legend>
        <div className={CHIPS}>
          {MODE_OPTIONS.map(([value, label]) => (
            <Chip
              key={value}
              name={`${uid}-mode`}
              value={value}
              checked={mode === value}
              onChange={() => set({ mode: value })}
            >
              {label}
            </Chip>
          ))}
        </div>
      </fieldset>

      {mode === 'watched' && (
        <div>
          <label className={WATCH_LABEL} htmlFor={`${uid}-date`}>
            Date
          </label>
          <Input
            id={`${uid}-date`}
            className={`${DATE_FIELD} ${FIELD_PHONE}`}
            type="date"
            value={form.date}
            max={today}
            onChange={(event) => set({ date: event.target.value })}
          />
        </div>
      )}

      {mode === 'stopped' && (
        <div>
          <label className={WATCH_LABEL} htmlFor={`${uid}-minutes`}>
            Minutes in
          </label>
          <div className={MINUTES_ROW}>
            <Input
              id={`${uid}-minutes`}
              className={`${MINUTES_FIELD} ${FIELD_PHONE}`}
              type="number"
              inputMode="numeric"
              min="1"
              value={form.minutes}
              onChange={(event) => set({ minutes: event.target.value })}
            />
            <span className={MONO}>min</span>
          </div>
        </div>
      )}

      {mode === 'seen_before' && (
        <p className={REASON_PLAIN}>No date is saved. Rating only.</p>
      )}

      {mode !== 'seen_before' && (
        <fieldset className={FIELDSET}>
          <legend className={LEGEND}>Where</legend>
          <div className={CHIPS}>
            {WHERE_OPTIONS.map(([value, label]) => (
              <Chip
                key={value}
                name={`${uid}-where`}
                value={value}
                checked={form.where === value}
                onChange={() => set({ where: value })}
              >
                {label}
              </Chip>
            ))}
          </div>
        </fieldset>
      )}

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
              checked={form.rating === n}
              onChange={() => set({ rating: n })}
              // A second press on the chosen rating clears it.
              onClick={() => form.rating === n && set({ rating: null })}
            >
              {n}
            </Chip>
          ))}
        </div>
      </fieldset>

      <fieldset className={FIELDSET}>
        <legend className={LEGEND}>Who can see it</legend>
        <div className={CHIPS}>
          {[
            [true, 'Public'],
            [false, 'Private'],
          ].map(([value, label]) => (
            <Chip
              key={label}
              name={`${uid}-public`}
              value={label}
              checked={form.isPublic === value}
              onChange={() => set({ isPublic: value })}
            >
              {label}
            </Chip>
          ))}
        </div>
        {hiddenByDisc && (
          <p className={REASON_PLAIN}>
            Public, but it stays hidden while its disc is private.
          </p>
        )}
      </fieldset>

      {mode !== 'seen_before' && (
        <div>
          <label className={WATCH_LABEL} htmlFor={`${uid}-note`}>
            Note <span className={WATCH_HINT}>one line</span>
          </label>
          <Input
            id={`${uid}-note`}
            className={FIELD_PHONE}
            value={form.note}
            maxLength={NOTE_MAX}
            autoComplete="off"
            onChange={(event) => set({ note: event.target.value })}
          />
        </div>
      )}

      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}

      <div className={WATCH_ACTIONS}>
        <Button
          type="submit"
          className={`tap-tablet ${CALM}`}
          disabled={Boolean(blocker) || saving}
        >
          Save
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="tap-tablet"
          onClick={onCancel}
        >
          Cancel
        </Button>
        <span className={WHY} role="status">
          {blocker ?? ''}
        </span>
      </div>
    </form>
  )
}
