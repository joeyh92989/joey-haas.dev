import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import ConfirmDelete from '../components/ConfirmDelete.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import { btn, closetCard, field } from '../components/closetClasses.js'
import {
  DATA_CHECKBOX,
  FORM_GRID,
  FORM_NOTE,
  LABEL,
} from '../components/adminDataClasses.js'
import { adminCopy } from '../content/adminCopy.js'
import { OCCASION_LABELS } from '../lib/closet.js'
import { buildDays, create, get, remove, update } from '../lib/closetTrips.js'
import { ownerDay, WEEKDAY_DAY } from '../lib/formatDate.js'
import { READ_DEADLINE_MS, withDeadline } from '../lib/waits.js'

const copy = adminCopy.closetTrips.form
const OCCASIONS = Object.keys(OCCASION_LABELS)

const MAX_DAYS = 31
const MAX_NAME = 80
const MIN_F = -60
const MAX_F = 130
const DAY_MS = 24 * 3600 * 1000

const LIST_PATH = '/admin/closet/trips'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The 'YYYY-MM-DD' a number of days after another. */
const shift = (iso, days) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10)

/** Whether a failure of a read was a refused session. */
const refused = (failure) =>
  failure?.message === 'HTTP 401' || failure?.message === 'HTTP 403'

/** The fields of a new trip: today and two days on, 60 to 75 F, the first occasion. */
function seedForm() {
  const start = ownerDay()
  return {
    name: '',
    start,
    end: shift(start, 2),
    laundry: '',
    packLight: false,
    dayOne: {
      occasion: OCCASIONS[0],
      low: 60,
      high: 75,
      wet: false,
      snow: false,
    },
    edited: {},
  }
}

/** A day's editable fields. Storage leaves rain and snow out when false and the
 * API always returns both; Boolean() covers an older API. */
const valuesOf = ({ occasion, low, high, wet, snow }) => ({
  occasion,
  low,
  high,
  wet: Boolean(wet),
  snow: Boolean(snow),
})

/** The form for a loaded trip: every loaded day starts as edited. */
function formOf(trip) {
  const [first] = trip.days
  return {
    name: trip.name,
    start: trip.starts_on,
    end: trip.ends_on,
    laundry: trip.laundry_every == null ? '' : String(trip.laundry_every),
    packLight: Boolean(trip.pack_light),
    dayOne: first ? valuesOf(first) : seedForm().dayOne,
    edited: Object.fromEntries(
      trip.days.map((entry) => [entry.day, valuesOf(entry)]),
    ),
  }
}

/** The day rows the form shows: one per date, edits kept, the rest from day one. */
const daysOf = (form) =>
  buildDays(
    form.start,
    form.end,
    Object.entries(form.edited).map(([day, entry]) => ({ day, ...entry })),
    form.dayOne,
  )

/** A whole number from a field's text, or null. */
function wholeOf(value) {
  const text = String(value).trim()
  return /^-?\d+$/.test(text) ? Number(text) : null
}

/** The first message that stops a save, or null when the form is good. */
function problem(form, days) {
  const name = form.name.trim()
  if (!name) return copy.errors.name
  if (name.length > MAX_NAME) return copy.errors.nameLong
  const from = Date.parse(`${form.start}T00:00:00Z`)
  const to = Date.parse(`${form.end}T00:00:00Z`)
  if (Number.isNaN(from)) return copy.errors.start
  if (Number.isNaN(to)) return copy.errors.end
  if (to < from) return copy.errors.endBefore
  if (Math.round((to - from) / DAY_MS) + 1 > MAX_DAYS)
    return copy.errors.tooLong
  if (form.laundry.trim()) {
    const every = wholeOf(form.laundry)
    if (every === null || every < 1 || every > MAX_DAYS)
      return copy.errors.laundry
  }
  for (const entry of days) {
    const low = wholeOf(entry.low)
    const high = wholeOf(entry.high)
    if (
      low === null ||
      high === null ||
      low < MIN_F ||
      low > MAX_F ||
      high < MIN_F ||
      high > MAX_F
    )
      return copy.errors.degrees
    if (low > high) return copy.errors.lowHigh
  }
  return null
}

/** The field look, 44px tall on a phone. */
const phoneField = `${field} max-[700px]:h-11`

/** One day: its date, occasion, temperature range, rain and snow. */
function DayRow({ entry, first, onChange }) {
  const label = WEEKDAY_DAY.format(new Date(entry.day))
  const at = `trip-day-${entry.day}`
  return (
    <li className={`grid gap-2 p-3 ${closetCard}`}>
      <p className="m-0 font-medium">{copy.dayLabel(label)}</p>
      <div className="grid grid-cols-1 gap-2 min-[560px]:grid-cols-[1.4fr_1fr_1fr_auto]">
        <div className="grid gap-1">
          <label htmlFor={`${at}-occasion`} className={LABEL}>
            {copy.dayFields.occasion}
          </label>
          <select
            id={`${at}-occasion`}
            className={phoneField}
            aria-label={copy.occasion(label)}
            value={entry.occasion}
            onChange={(event) =>
              onChange(first, entry, 'occasion', event.target.value)
            }
          >
            {OCCASIONS.map((key) => (
              <option key={key} value={key}>
                {OCCASION_LABELS[key]}
              </option>
            ))}
          </select>
        </div>
        {['low', 'high'].map((key) => (
          <div key={key} className="grid gap-1">
            <label htmlFor={`${at}-${key}`} className={LABEL}>
              {copy.dayFields[key]}
            </label>
            <input
              id={`${at}-${key}`}
              className={phoneField}
              type="number"
              step="1"
              aria-label={copy[key](label)}
              value={entry[key]}
              onChange={(event) =>
                onChange(first, entry, key, event.target.value)
              }
            />
          </div>
        ))}
        <div
          className="grid content-start gap-1"
          role="group"
          aria-labelledby={`${at}-weather`}
        >
          <span id={`${at}-weather`} className={LABEL}>
            {copy.dayFields.weather}
          </span>
          <div className="flex min-h-10 items-center gap-5 max-[700px]:min-h-11">
            {['wet', 'snow'].map((key) => (
              <label
                key={key}
                className="inline-flex min-h-10 cursor-pointer items-center gap-2 text-[0.875rem] max-[700px]:min-h-11"
              >
                <input
                  type="checkbox"
                  className={DATA_CHECKBOX}
                  aria-label={copy[key](label)}
                  checked={entry[key]}
                  onChange={(event) =>
                    onChange(first, entry, key, event.target.checked)
                  }
                />
                {copy.weatherWords[key]}
              </label>
            ))}
          </div>
        </div>
      </div>
    </li>
  )
}

/**
 * The trip form, at /admin/closet/trips/new and /admin/closet/trips/:id/edit.
 * Editing the first day flows into every day not changed by hand; a loaded
 * trip starts with every day changed, so only newly added dates copy day one.
 */
export default function AdminClosetTripForm() {
  const { id } = useParams()
  const navigate = useNavigate()
  const editing = Boolean(id)
  const valid = !editing || UUID.test(id)
  const [form, setForm] = useState(editing ? null : seedForm)
  const [loadedName, setLoadedName] = useState('')
  const [phase, setPhase] = useState(
    !editing ? 'ready' : valid ? 'loading' : 'missing',
  )
  const [attempt, setAttempt] = useState(0)
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [ended, setEnded] = useState(false)

  useEffect(() => {
    if (!editing || !valid) return undefined
    const controller = new AbortController()
    withDeadline((signal) => get(id, { signal }), {
      ms: READ_DEADLINE_MS,
      signal: controller.signal,
    })
      .then((trip) => {
        if (controller.signal.aborted) return
        setForm(formOf(trip))
        setLoadedName(trip.name)
        setPhase('ready')
      })
      .catch((failure) => {
        if (controller.signal.aborted) return
        if (failure?.message === 'HTTP 404' || failure?.message === 'HTTP 422')
          setPhase('missing')
        else {
          setEnded(refused(failure))
          setPhase('failed')
        }
      })
    return () => controller.abort()
  }, [editing, valid, id, attempt])

  const title = editing ? copy.editTitle : adminCopy.closetTrips.formTitle
  const back = editing ? `${LIST_PATH}/${id}` : LIST_PATH

  if (phase === 'missing') {
    return (
      <section className="grid gap-4">
        <AdminPageHeader title={title} />
        <EmptyState
          title={copy.noSuchTrip}
          line={copy.noSuchLine}
          action={{ label: copy.backToTrips, to: LIST_PATH }}
        />
      </section>
    )
  }
  if (!form) {
    return (
      <section className="grid gap-4">
        <AdminPageHeader title={title} />
        <LoadState
          loading={phase === 'loading'}
          failed={phase === 'failed'}
          ended={ended}
          message={copy.loadFailed}
          onRetry={() => {
            setPhase('loading')
            setAttempt((n) => n + 1)
          }}
        />
      </section>
    )
  }

  const days = daysOf(form)
  const set = (patch) => {
    setMessage('')
    setForm((current) => ({ ...current, ...patch }))
  }

  /** Day one sets the default for every day not changed by hand. */
  function changeDay(first, entry, key, value) {
    setMessage('')
    setForm((current) => {
      const next = { ...entry, [key]: value }
      const { day, ...values } = next
      if (first)
        return {
          ...current,
          dayOne: values,
          edited: current.edited[day]
            ? { ...current.edited, [day]: values }
            : current.edited,
        }
      return { ...current, edited: { ...current.edited, [day]: values } }
    })
  }

  async function save(event) {
    event.preventDefault()
    if (saving) return
    const stop = problem(form, days)
    if (stop) {
      setMessage(stop)
      return
    }
    const fields = {
      name: form.name.trim(),
      starts_on: form.start,
      ends_on: form.end,
      laundry_every: form.laundry.trim() ? wholeOf(form.laundry) : null,
      pack_light: form.packLight,
      days: days.map((entry) => ({
        ...entry,
        low: wholeOf(entry.low),
        high: wholeOf(entry.high),
      })),
    }
    setSaving(true)
    setMessage('')
    const result = await (editing ? update(id, fields) : create(fields))
    setSaving(false)
    if (result.ok) {
      navigate(`${LIST_PATH}/${result.trip?.id ?? id}`)
    } else if (result.status === 401 || result.status === 403) {
      setEnded(true)
    } else {
      setMessage(result.detail ?? copy.saveFailed)
    }
  }

  async function discard() {
    const result = await remove(id)
    if (result.ok || result.status === 404) navigate(LIST_PATH)
    else if (result.status === 401 || result.status === 403) setEnded(true)
    else setMessage(copy.deleteFailed)
  }

  return (
    <section className="grid gap-4">
      <AdminPageHeader title={title} />
      <form
        className={`grid max-w-[45rem] gap-4 ${closetCard} p-4`}
        onSubmit={save}
        noValidate
      >
        <div className={FORM_GRID}>
          <label htmlFor="trip-name" className={LABEL}>
            {copy.name}
          </label>
          <input
            id="trip-name"
            className={phoneField}
            value={form.name}
            maxLength={MAX_NAME}
            autoComplete="off"
            onChange={(event) => set({ name: event.target.value })}
          />
          <label htmlFor="trip-start" className={LABEL}>
            {copy.starts}
          </label>
          <input
            id="trip-start"
            className={phoneField}
            type="date"
            value={form.start}
            onChange={(event) => set({ start: event.target.value })}
          />
          <label htmlFor="trip-end" className={LABEL}>
            {copy.ends}
          </label>
          <input
            id="trip-end"
            className={phoneField}
            type="date"
            value={form.end}
            onChange={(event) => set({ end: event.target.value })}
          />
          <label htmlFor="trip-laundry" className={LABEL}>
            {copy.laundry}
          </label>
          <input
            id="trip-laundry"
            className={phoneField}
            type="number"
            inputMode="numeric"
            min="1"
            max={MAX_DAYS}
            value={form.laundry}
            onChange={(event) => set({ laundry: event.target.value })}
          />
          <p className={FORM_NOTE}>{copy.laundryNote}</p>
          <label htmlFor="trip-pack-light" className={LABEL}>
            {copy.packLight}
          </label>
          <input
            id="trip-pack-light"
            className={DATA_CHECKBOX}
            type="checkbox"
            checked={form.packLight}
            aria-describedby="trip-pack-light-note"
            onChange={(event) => set({ packLight: event.target.checked })}
          />
          <p id="trip-pack-light-note" className={FORM_NOTE}>
            {copy.packLightNote}
          </p>
        </div>

        <h2 className="m-0 font-display text-lg font-medium">
          {copy.daysHeading}
        </h2>
        <p className={`${FORM_NOTE} m-0`}>{copy.dayOneNote}</p>
        <ol
          className="m-0 grid list-none gap-2 p-0"
          aria-label={copy.daysHeading}
        >
          {days.map((entry, index) => (
            <DayRow
              key={entry.day}
              entry={entry}
              first={index === 0}
              onChange={changeDay}
            />
          ))}
        </ol>

        {message && (
          <p className="admin-error" role="alert">
            {message}
          </p>
        )}
        <LoadState ended={ended} />
        <div
          className="flex flex-wrap items-center gap-2"
          data-testid="trip-form-actions"
        >
          <button type="submit" className={btn('primary')} disabled={saving}>
            {saving ? copy.saving : editing ? copy.save : copy.create}
          </button>
          <Link to={back} className={btn('ghost')}>
            {copy.cancel}
          </Link>
          {editing && (
            <ConfirmDelete
              label={copy.delete}
              className={btn('danger')}
              detail={copy.deleteDetail(loadedName)}
              onConfirm={discard}
            />
          )}
        </div>
      </form>
    </section>
  )
}
