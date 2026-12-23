import { useId, useRef } from 'react'
import { CLOSET_SANDBOX as copy } from '../../content/closetSandbox.js'
import {
  SANDBOX_LABEL,
  SANDBOX_STEP,
  SANDBOX_STEPPER,
  SANDBOX_VALUE,
} from './sandboxClasses.js'

/**
 * One temperature, a step colder or warmer at a time.
 *
 * @param {object} props
 * @param {string} props.label
 * @param {number} props.value
 * @param {number} props.step - Degrees per press, for the buttons' names.
 * @param {(by: -1 | 1) => boolean} props.can - Whether that way has a step left.
 * @param {(by: -1 | 1) => void} props.onStep
 */
export default function TempStepper({ label, value, step, can, onStep }) {
  const id = useId()
  const colder = useRef(null)
  const warmer = useRef(null)
  const press = (by) => {
    // The last step that way disables the button pressed: hand focus to the
    // other one first, so it is not dropped on the page.
    const next = value + by * step
    onStep(by)
    if (!can(by, next)) (by < 0 ? warmer : colder).current.focus()
  }
  const button = (by, ref, name, sign) => (
    <button
      ref={ref}
      type="button"
      className={SANDBOX_STEP}
      aria-label={name}
      disabled={!can(by)}
      onClick={() => press(by)}
    >
      {sign}
    </button>
  )
  return (
    <div role="group" aria-labelledby={id}>
      <span className={SANDBOX_LABEL} id={id}>
        {label}
      </span>
      <span className={SANDBOX_STEPPER}>
        {button(-1, colder, copy.controls.colder(label, step), '\u2212')}
        <span className={SANDBOX_VALUE}>{copy.controls.reading(value)}</span>
        {button(1, warmer, copy.controls.warmer(label, step), '+')}
      </span>
    </div>
  )
}
