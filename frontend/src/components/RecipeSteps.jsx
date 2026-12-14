import { kitchen } from '../content/kitchen.js'
import { minutes } from '../lib/kitchen.js'
import {
  KITCHEN_CHECKBOX,
  KITCHEN_COOK_CONTENT,
  KITCHEN_COOK_ROW,
  KITCHEN_STEP_LIST,
  KITCHEN_STEP_MARKS,
  KITCHEN_STEP_ROW,
  KITCHEN_STEP_STATE,
  KITCHEN_STEP_TEXT,
} from './kitchenClasses.js'

/**
 * A recipe's steps as an `ol`. Each shows its "Step N" label and timer
 * mark; in Cook mode each is a label around a checkbox. The page renders
 * the section's `h2`.
 *
 * @param {object} props
 * @param {{ id: string, text: string, timerMin?: number }[]} props.steps
 * @param {boolean} props.cook
 * @param {Set<string>} props.checked
 * @param {(id: string) => void} props.onToggle
 */
export default function RecipeSteps({ steps, cook, checked, onToggle }) {
  return (
    <ol role="list" className={`kitchen-steps ${KITCHEN_STEP_LIST}`}>
      {steps.map((step, i) => {
        const marks = (
          <span className={KITCHEN_STEP_MARKS}>
            <span>{kitchen.step(i + 1)}</span>
            {step.timerMin != null && (
              <>
                {' '}
                <span>{minutes(step.timerMin)}</span>
              </>
            )}
          </span>
        )
        if (!cook) {
          return (
            <li
              key={step.id}
              className={`kitchen-step ${KITCHEN_STEP_ROW} ${KITCHEN_STEP_STATE.open}`}
            >
              {marks} <p className={KITCHEN_STEP_TEXT}>{step.text}</p>
            </li>
          )
        }
        const done = checked.has(step.id)
        return (
          <li
            key={step.id}
            className={`kitchen-step ${KITCHEN_STEP_ROW}${done ? ` kitchen-step-done ${KITCHEN_STEP_STATE.done}` : ` ${KITCHEN_STEP_STATE.open}`}`}
          >
            <label className={KITCHEN_COOK_ROW}>
              <input
                type="checkbox"
                className={KITCHEN_CHECKBOX}
                checked={done}
                onChange={() => onToggle(step.id)}
              />
              <span className={KITCHEN_COOK_CONTENT}>
                {marks} <span className="block">{step.text}</span>
              </span>
            </label>
          </li>
        )
      })}
    </ol>
  )
}
