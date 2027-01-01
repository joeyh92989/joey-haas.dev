import { Fragment, useState } from 'react'
import {
  CATEGORIES,
  HAND_STATUSES,
  originalImageUrl,
  monthName,
} from '../lib/closet.js'
import {
  btn,
  chipBtn,
  field,
  textarea,
  CHECKED_CHIP,
  GARMENT_STAT,
} from './closetClasses.js'
import {
  GARMENT_CHOICES,
  GARMENT_LABEL,
  GARMENT_COLOR,
  GARMENT_FIELD_LABEL,
  GARMENT_FORM,
  GARMENT_FORM_ACTS,
  GARMENT_FORM_PHOTO,
  GARMENT_STEPPER,
} from './intakeFormClasses.js'

const TEXT = [
  ['subtype', 'Type', 'oxford shirt, chinos, chelsea boot'],
  ['brand', 'Brand'],
  ['color_name', 'Store color', 'the store’s name for it'],
  ['size', 'Size', 'M, 32 / 30'],
  ['pattern', 'Pattern', 'solid, stripe, check'],
  ['material', 'Material', 'cotton, merino, denim'],
]

// The API's limits (`GarmentFields`); the rest of the text fields take 60.
const MAX_LENGTH = { brand: 80, color_name: 80, size: 40 }

// The graphic select's options and the stored true, false or null.
const GRAPHIC_VALUE = new Map([
  [true, 'yes'],
  [false, 'no'],
])
const GRAPHIC_FROM = new Map([
  ['yes', true],
  ['no', false],
])

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)

/** The form's state from a `GarmentOut`: text as strings, the rest as is. */
export function formFrom(garment) {
  const text = (value) => value ?? ''
  return {
    name: text(garment.name),
    category: garment.category,
    subtype: text(garment.subtype),
    brand: text(garment.brand),
    color_name: text(garment.color_name),
    size: text(garment.size),
    primary_color: text(garment.primary_color),
    primary_hex: garment.primary_hex,
    secondary_color: text(garment.secondary_color),
    secondary_hex: garment.secondary_hex,
    pattern: text(garment.pattern),
    material: text(garment.material),
    warmth: garment.warmth,
    formality: garment.formality,
    // true, false or null (not set): a save that never touched it keeps null.
    graphic: garment.graphic ?? null,
    seasons: [...(garment.seasons ?? [])],
    notes: text(garment.notes),
    acquired_on: text(garment.acquired_on),
    // What was paid, as the API's decimal string; '' is not recorded.
    paid: text(garment.paid),
    // An untagged garment becomes active on its first save.
    status: garment.status === 'untagged' ? 'active' : garment.status,
    back_on: garment.back_on ? garment.back_on.slice(0, 7) : '',
  }
}

/**
 * The PATCH body: every field, blanks as null. `status` is sent only when it
 * differs from the one the form was filled with (an untagged piece's is
 * `active`), so a page left open while the piece was sold elsewhere can't
 * undo the sale. `back_on`, as its month's 1st, goes with a sent status or a
 * changed month.
 */
export function bodyFrom(form, garment) {
  const blank = (value) => (value === '' ? null : value)
  const { status, back_on, ...fields } = form
  const packed = status === 'packed'
  const drawn = formFrom(garment)
  const moved = status !== drawn.status
  const newMonth = packed && back_on !== drawn.back_on
  return {
    ...fields,
    name: blank(form.name.trim()),
    subtype: blank(form.subtype.trim()),
    brand: blank(form.brand.trim()),
    color_name: blank(form.color_name.trim()),
    size: blank(form.size.trim()),
    primary_color: blank(form.primary_color.trim()),
    secondary_color: blank(form.secondary_color.trim()),
    pattern: blank(form.pattern.trim()),
    material: blank(form.material.trim()),
    notes: blank(form.notes.trim()),
    acquired_on: blank(form.acquired_on),
    paid: blank(form.paid.trim()),
    ...(moved && { status }),
    ...((moved || newMonth) && {
      back_on: packed && back_on ? `${back_on}-01` : null,
    }),
  }
}

/** A 1–5 scale as − and + around its value; "—" until one is chosen. */
function Stepper({ label, value, onChange }) {
  const id = `garment-${label.toLowerCase()}`
  return (
    <div
      className={`garment-stepper ${GARMENT_STEPPER}`}
      role="group"
      aria-labelledby={id}
    >
      <span id={id} className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
        {label}
      </span>
      <button
        type="button"
        className={btn('plain', 'sm')}
        aria-label={`Less ${label.toLowerCase()}`}
        disabled={value !== null && value <= 1}
        onClick={() => onChange(value === null ? 1 : value - 1)}
      >
        −
      </button>
      <output aria-live="polite" className={`garment-mono ${GARMENT_STAT}`}>
        {value ?? '—'}
      </output>
      <button
        type="button"
        className={btn('plain', 'sm')}
        aria-label={`More ${label.toLowerCase()}`}
        disabled={value !== null && value >= 5}
        onClick={() => onChange(value === null ? 3 : value + 1)}
      >
        +
      </button>
    </div>
  )
}

/** A named color with its swatch: the hex stays null until it is changed. */
function Color({ label, name, hex, onName, onHex }) {
  const slug = label.toLowerCase()
  return (
    <div className={`garment-color ${GARMENT_COLOR}`}>
      <label className={GARMENT_LABEL}>
        <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
          {label} color
        </span>
        <input
          className={field}
          type="text"
          value={name}
          maxLength={40}
          onChange={(e) => onName(e.target.value)}
        />
      </label>
      <label className={`garment-swatch ${GARMENT_LABEL}`}>
        <span className="visually-hidden">{label} swatch</span>
        <input
          type="color"
          value={hex ?? '#808080'}
          data-unset={hex === null}
          onChange={(e) => onHex(e.target.value)}
        />
      </label>
      {hex !== null && (
        <button
          type="button"
          className={btn('ghost', 'sm')}
          aria-label={`Clear the ${slug} swatch`}
          onClick={() => onHex(null)}
        >
          Clear
        </button>
      )}
    </div>
  )
}

/**
 * The garment's edit form: everything the tagger fills, by hand. Saving an
 * untagged garment makes it active (the form sends no status it did not
 * change, and the route does the rest). Delete asks once more before it removes the garment and its
 * photo. When the garment's status or `back_on` changes outside the form
 * (marked sold, or that undone), the form takes the new value and keeps its
 * other unsaved edits.
 *
 * @param {object} props
 * @param {object} props.garment A `GarmentOut` row.
 * @param {(body: object) => Promise<void>} props.onSave
 * @param {() => Promise<void>} props.onDelete
 * @param {boolean} props.busy
 */
export default function GarmentForm({ garment, onSave, onDelete, busy }) {
  const [form, setForm] = useState(() => formFrom(garment))
  const [confirming, setConfirming] = useState(false)
  // Adjusted during render: a save sends what differs from the garment, so a
  // stale status or month here would overwrite the one set outside the form.
  const [seen, setSeen] = useState(garment)
  if (garment.status !== seen.status || garment.back_on !== seen.back_on) {
    const { status, back_on } = formFrom(garment)
    const moved = garment.status !== seen.status
    setSeen(garment)
    setForm((current) => ({
      ...current,
      ...(moved && { status }),
      back_on,
    }))
  }
  const set = (key) => (value) =>
    setForm((current) => ({ ...current, [key]: value }))
  const src = originalImageUrl(garment)

  function toggleMonth(month) {
    setForm((current) => ({
      ...current,
      seasons: current.seasons.includes(month)
        ? current.seasons.filter((m) => m !== month)
        : [...current.seasons, month].sort((a, b) => a - b),
    }))
  }

  function submit(event) {
    event.preventDefault()
    onSave(bodyFrom(form, garment))
  }

  return (
    <form className={`garment-form ${GARMENT_FORM}`} onSubmit={submit}>
      {src && (
        <img
          className={`garment-form-photo ${GARMENT_FORM_PHOTO}`}
          src={src}
          alt={garment.name ?? 'The garment'}
        />
      )}

      <label className={GARMENT_LABEL}>
        <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
          Name
        </span>
        <input
          className={field}
          type="text"
          value={form.name}
          maxLength={120}
          onChange={(e) => set('name')(e.target.value)}
        />
      </label>

      <fieldset className={`garment-segments ${GARMENT_CHOICES}`}>
        <legend className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
          Slot
        </legend>
        {CATEGORIES.map((c) => (
          <label key={c.value} className={`${chipBtn} ${CHECKED_CHIP}`}>
            <input
              type="radio"
              name="category"
              className="visually-hidden"
              checked={form.category === c.value}
              onChange={() => set('category')(c.value)}
            />
            {c.label}
          </label>
        ))}
      </fieldset>

      {TEXT.map(([key, label, hint]) => (
        <Fragment key={key}>
          <label className={GARMENT_LABEL}>
            <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
              {label}
            </span>
            <input
              className={field}
              type="text"
              value={form[key]}
              placeholder={hint}
              maxLength={MAX_LENGTH[key] ?? 60}
              onChange={(e) => set(key)(e.target.value)}
            />
          </label>
          {key === 'pattern' && (
            <label className={GARMENT_LABEL}>
              <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
                Graphic print
              </span>
              <select
                className={field}
                value={GRAPHIC_VALUE.get(form.graphic) ?? ''}
                onChange={(e) =>
                  set('graphic')(GRAPHIC_FROM.get(e.target.value) ?? null)
                }
              >
                <option value="">Not set</option>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </select>
            </label>
          )}
        </Fragment>
      ))}

      <Color
        label="Primary"
        name={form.primary_color}
        hex={form.primary_hex}
        onName={set('primary_color')}
        onHex={set('primary_hex')}
      />
      <Color
        label="Secondary"
        name={form.secondary_color}
        hex={form.secondary_hex}
        onName={set('secondary_color')}
        onHex={set('secondary_hex')}
      />

      <Stepper label="Warmth" value={form.warmth} onChange={set('warmth')} />
      <Stepper
        label="Formality"
        value={form.formality}
        onChange={set('formality')}
      />

      <fieldset className={`garment-months ${GARMENT_CHOICES}`}>
        <legend className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
          Season
        </legend>
        {MONTHS.map((month) => (
          <button
            key={month}
            type="button"
            className={chipBtn}
            aria-pressed={form.seasons.includes(month)}
            onClick={() => toggleMonth(month)}
          >
            {monthName(month)}
          </button>
        ))}
      </fieldset>

      <label className={GARMENT_LABEL}>
        <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
          Notes
        </span>
        <textarea
          className={textarea}
          rows={3}
          value={form.notes}
          maxLength={2000}
          onChange={(e) => set('notes')(e.target.value)}
        />
      </label>

      <label className={GARMENT_LABEL}>
        <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
          Acquired
        </span>
        <input
          className={field}
          type="date"
          value={form.acquired_on}
          onChange={(e) => set('acquired_on')(e.target.value)}
        />
      </label>

      <div className={GARMENT_LABEL}>
        <label className={GARMENT_LABEL}>
          <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
            Price paid
          </span>
          <span className="flex items-center gap-2">
            <span aria-hidden="true">$</span>
            <input
              // The Draft listing sheet sends focus here (#1341).
              id="price-paid"
              className={`${field} flex-1`}
              type="number"
              inputMode="decimal"
              min="0"
              max="999999.99"
              step="0.01"
              value={form.paid}
              placeholder={garment.product_price ?? ''}
              aria-describedby="garment-paid-help"
              onChange={(e) => set('paid')(e.target.value)}
            />
          </span>
        </label>
        <span id="garment-paid-help" className="text-sm">
          The product price is used when this is blank.
        </span>
      </div>

      <label className={GARMENT_LABEL}>
        <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
          Status
        </span>
        <select
          // The garment page sends focus here when a sale's controls go.
          id="garment-status"
          className={field}
          value={form.status}
          onChange={(e) => set('status')(e.target.value)}
        >
          {HAND_STATUSES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </label>

      {form.status === 'packed' && (
        <label className={GARMENT_LABEL}>
          <span className={`garment-field-label ${GARMENT_FIELD_LABEL}`}>
            Back in
          </span>
          <input
            className={field}
            type="month"
            pattern="\d{4}-\d{2}"
            placeholder="2027-05"
            value={form.back_on}
            onChange={(e) => set('back_on')(e.target.value)}
          />
        </label>
      )}

      <div className={`garment-form-acts ${GARMENT_FORM_ACTS}`}>
        <button type="submit" className={btn('primary')} disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        {confirming ? (
          <>
            <button
              type="button"
              className={btn('danger')}
              disabled={busy}
              onClick={onDelete}
            >
              Delete for good
            </button>
            <button
              type="button"
              className={btn('ghost')}
              onClick={() => setConfirming(false)}
            >
              Keep it
            </button>
          </>
        ) : (
          <button
            type="button"
            className={btn('ghost')}
            onClick={() => setConfirming(true)}
          >
            Delete
          </button>
        )}
      </div>
    </form>
  )
}
