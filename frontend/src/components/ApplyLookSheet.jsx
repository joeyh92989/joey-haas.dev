import { useId, useState } from 'react'
import { adminCopy } from '../content/adminCopy.js'
import { shortDate } from '../lib/closet.js'
import { applyLook, loadApplyDays, occasionWords } from '../lib/closetLooks.js'
import { WEEKDAY_LONG, WEEKDAY_SHORT } from '../lib/formatDate.js'
import { useLiveRead } from '../lib/useLiveRead.js'
import {
  SWAP_ACTIONS,
  SWAP_BODY,
  SWAP_CANCEL,
  SWAP_CHOICE,
  SWAP_CHOICE_TEXT,
  SWAP_LIST,
  SWAP_TITLE,
} from './adminHomeClasses.js'
import {
  LOOK_DAY_DATE,
  LOOK_DAY_OPT,
  WEEK_OCC,
  WEEK_SRC,
  WEEK_STATE,
  btn,
} from './closetClasses.js'
import LookPieces from './LookPieces.jsx'
import Sheet from './Sheet.jsx'

const copy = adminCopy.closetLooks
const sheet = copy.sheet

/** "Wednesday, Dec 16". */
const dayWords = (day) =>
  `${WEEKDAY_LONG.format(new Date(day))}, ${shortDate(day)}`

/**
 * Apply a look to a day: a list of today to the last editable day, with a
 * worn day or a day with no plan off and the reason in words. The route pins
 * the day and replaces its outfit, so the sheet says so before the button.
 *
 * @param {object} props
 * @param {boolean} props.open Whether the sheet is showing.
 * @param {object|null} props.look The look to apply (an available one).
 * @param {() => void} props.onClose Closes the sheet.
 * @param {(result: {day: string, today: boolean, text: string}) => void} props.onApplied
 *   Called after the day took the look, with the line to say.
 */
export default function ApplyLookSheet({ open, look, onClose, onApplied }) {
  const titleId = useId()
  return (
    <Sheet
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      className="swap-sheet"
    >
      {open && look && (
        <ApplyBody
          titleId={titleId}
          look={look}
          onClose={onClose}
          onApplied={onApplied}
        />
      )}
    </Sheet>
  )
}

function ApplyBody({ titleId, look, onClose, onApplied }) {
  const labelId = useId()
  const daysRead = useLiveRead(
    (signal) => loadApplyDays({ signal }),
    ['apply-days'],
  )
  const [picked, setPicked] = useState(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState(null)
  const days = daysRead.data
  const chosen = days?.find((d) => d.day === picked) ?? null

  async function apply() {
    if (!chosen) return
    setWorking(true)
    setError(null)
    const result = await applyLook(chosen.day, look.id)
    if (result.ok) {
      const when = chosen.today ? 'today' : dayWords(chosen.day)
      const moved = result.moved.length
      onApplied({
        day: chosen.day,
        today: chosen.today,
        text:
          copy.applied(look.name, when) +
          (moved ? copy.appliedMoved(moved) : ''),
      })
      return
    }
    if (result.status === 409 && result.detail === 'That outfit was worn')
      setError(sheet.wornNow)
    else if (result.busy) setError(sheet.busy)
    else if (result.lookGone) setError(sheet.gone)
    else if (result.missing) setError(sheet.noPlan)
    else if (result.status === 422) setError(sheet.applyRejected(result.detail))
    else setError(sheet.applyFailed)
    setWorking(false)
  }

  const note = (d) =>
    d.disabled ?? (d.state === 'pinned' ? sheet.pinned : sheet.projected)

  return (
    <div className={`sheet-body ${SWAP_BODY}`}>
      <h2 id={titleId} className={SWAP_TITLE}>
        {sheet.applyTitle(look.name)}
      </h2>
      <LookPieces garments={look.garments} />
      <p id={labelId} className="muted m-0">
        {sheet.applyLine}
      </p>
      {look.garments.some((g) => g.in_wash) && (
        <p className="muted m-0">{sheet.washNote}</p>
      )}
      {!days && !daysRead.failed && (
        <p className="muted m-0">{sheet.loadingDays}</p>
      )}
      {daysRead.failed && !days && (
        <p className="admin-error" role="alert">
          {sheet.daysFailed}
        </p>
      )}
      {days && days.length === 0 && <p className="muted m-0">{sheet.noDays}</p>}
      {days && days.length > 0 && (
        <ul
          className={`swap-list ${SWAP_LIST}`}
          role="group"
          aria-labelledby={labelId}
        >
          {days.map((d) => (
            <li key={d.day}>
              <button
                type="button"
                className={`swap-choice ${SWAP_CHOICE} ${LOOK_DAY_OPT}`}
                aria-pressed={d.day === picked}
                disabled={Boolean(d.disabled)}
                data-autofocus={d.today && !d.disabled ? '' : undefined}
                onClick={() => {
                  setPicked(d.day)
                  setError(null)
                }}
              >
                <span className={LOOK_DAY_DATE}>
                  <b>
                    {d.today
                      ? sheet.today
                      : WEEKDAY_SHORT.format(new Date(d.day))}
                  </b>
                  <span className={WEEK_SRC}>{shortDate(d.day)}</span>
                </span>
                <span className={`swap-choice-text ${SWAP_CHOICE_TEXT}`}>
                  <span className={WEEK_OCC}>{occasionWords(d)}</span>
                  <span className={WEEK_SRC}>{note(d)}</span>
                </span>
                <span className={WEEK_STATE} data-state={d.state}>
                  <span aria-hidden="true">{sheet.stateGlyph[d.state]}</span>
                  {sheet.stateWord[d.state]}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      <div className={`sheet-actions ${SWAP_ACTIONS} flex-wrap gap-2`}>
        <button type="button" className={SWAP_CANCEL} onClick={onClose}>
          {sheet.cancel}
        </button>
        <button
          type="button"
          className={btn('primary')}
          disabled={!chosen || working}
          onClick={apply}
        >
          {working
            ? sheet.applying
            : chosen
              ? sheet.applyTo(
                  chosen.today
                    ? 'today'
                    : WEEKDAY_LONG.format(new Date(chosen.day)),
                )
              : sheet.applyIt}
        </button>
      </div>
    </div>
  )
}
