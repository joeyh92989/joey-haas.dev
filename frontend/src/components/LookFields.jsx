import { adminCopy } from '../content/adminCopy.js'
import { OCCASION_LABELS } from '../lib/closet.js'
import { MAX_LOOK_NAME } from '../lib/closetLooks.js'
import { LOOK_FORM, chipBtn, field } from './closetClasses.js'
import { SWAP_SLOTS } from './adminHomeClasses.js'
import { useId } from 'react'

const copy = adminCopy.closetLooks.sheet

/**
 * The look's fields, shared by the Save and Edit sheets: a name, an optional
 * occasion (Any clears it) and By bike.
 *
 * @param {object} props
 * @param {{name: string, occasion: string|null, bike: boolean}} props.value
 * @param {(next: {name: string, occasion: string|null, bike: boolean}) => void} props.onChange
 * @param {string|null} [props.nameError] Said under the name, and ties to it.
 * @param {boolean} [props.focusName] Takes focus when the sheet opens.
 */
export default function LookFields({
  value,
  onChange,
  nameError = null,
  focusName = true,
}) {
  const nameId = useId()
  const errorId = useId()
  const occasionId = useId()
  const set = (change) => onChange({ ...value, ...change })
  return (
    <div className={LOOK_FORM}>
      <div className="grid gap-1.5">
        <label className="muted m-0 text-sm" htmlFor={nameId}>
          {copy.name}
        </label>
        <input
          id={nameId}
          name="lookname"
          className={field}
          value={value.name}
          maxLength={MAX_LOOK_NAME}
          autoComplete="off"
          data-autofocus={focusName ? '' : undefined}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? errorId : undefined}
          onChange={(event) => set({ name: event.target.value })}
        />
        {nameError && (
          <p id={errorId} className="admin-error m-0" role="alert">
            {nameError}
          </p>
        )}
      </div>
      <div className="grid gap-1.5">
        <span id={occasionId} className="muted m-0 text-sm">
          {copy.occasion}{' '}
          <span className="font-mono text-xs">{copy.optional}</span>
        </span>
        <div className={SWAP_SLOTS} role="group" aria-labelledby={occasionId}>
          <button
            type="button"
            className={chipBtn}
            aria-pressed={value.occasion === null}
            onClick={() => set({ occasion: null })}
          >
            {copy.any}
          </button>
          {Object.entries(OCCASION_LABELS).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={chipBtn}
              aria-pressed={value.occasion === key}
              onClick={() => set({ occasion: key })}
            >
              {label}
            </button>
          ))}
        </div>
        <div className={SWAP_SLOTS}>
          <button
            type="button"
            className={chipBtn}
            aria-pressed={value.bike}
            onClick={() => set({ bike: !value.bike })}
          >
            {copy.bike}
          </button>
        </div>
      </div>
    </div>
  )
}
