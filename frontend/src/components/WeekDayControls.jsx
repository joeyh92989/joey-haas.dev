import { useId } from 'react'
import { adminCopy } from '../content/adminCopy.js'
import { cn } from '../lib/utils.js'
import { OCCASION_LABELS } from '../lib/closet.js'
import { answerKindsFor } from '../lib/closetWeekEdit.js'
import { WEEKDAY_LONG } from '../lib/formatDate.js'
import { keepChipWhole } from '../lib/keepChipWhole.js'
import {
  btn,
  chipBtn,
  PRESSED,
  ROW_ANSWER,
  ROW_ANSWER_BTN,
  ROW_BTN,
  WEEK_CHIPS,
  WEEK_CONTROL_LABEL,
  WEEK_CONTROL_ROW,
  WEEK_CONTROLS,
  WEEK_NOTE,
  WEEK_TAP,
} from './closetClasses.js'

const copy = adminCopy.closetWeek
const edit = copy.edit

/**
 * An open, editable day's controls (#563): the occasion chips, Bike, Back to
 * the usual, Pin and Redo this day. Each press is one call the page runs;
 * everything is disabled while the page is busy.
 *
 * @param {object} props
 * @param {object} props.entry One day of `GET /api/closet/week`.
 * @param {boolean} props.busy A write or a loop is running.
 * @param {(occasion: string) => void} props.onOccasion
 * @param {() => void} props.onBike
 * @param {() => void} props.onBackToUsual
 * @param {() => void} props.onPin
 * @param {() => void} props.onRedo
 */
export default function WeekDayControls({
  entry,
  busy,
  onOccasion,
  onBike,
  onBackToUsual,
  onPin,
  onRedo,
}) {
  const hintId = useId()
  const day = WEEKDAY_LONG.format(new Date(entry.day))
  const usual = entry.usual
  const usualWords = `${OCCASION_LABELS[usual.occasion] ?? usual.occasion}${usual.bike ? copy.bikeSuffix : ''}`
  const pinned = entry.state === 'pinned'
  return (
    <div className={`week-controls ${WEEK_CONTROLS}`}>
      <p className={WEEK_CONTROL_LABEL}>
        {entry.override ? edit.occasionChanged(usualWords) : edit.occasionUsual}
      </p>
      {/* Focusable, so a keyboard can scroll it (and reach every chip) while
          a write holds the buttons disabled. */}
      <div
        className={WEEK_CHIPS}
        role="group"
        aria-label={edit.occasionGroup(day)}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a keyboard must be able to scroll this region (axe scrollable-region-focusable)
        tabIndex={0}
        onFocus={keepChipWhole}
      >
        {Object.entries(OCCASION_LABELS).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={cn(chipBtn, PRESSED, WEEK_TAP)}
            aria-pressed={entry.occasion === key}
            disabled={busy}
            onClick={() => entry.occasion !== key && onOccasion(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className={WEEK_CONTROL_ROW}>
        <button
          type="button"
          className={cn(chipBtn, PRESSED, WEEK_TAP)}
          aria-pressed={entry.bike}
          disabled={busy}
          onClick={onBike}
        >
          {edit.bike}
        </button>
        {entry.override && (
          <button
            type="button"
            className={`${btn('ghost', 'sm')} ${WEEK_TAP}`}
            disabled={busy}
            onClick={onBackToUsual}
          >
            {edit.backToUsual(day)}
          </button>
        )}
        <button
          type="button"
          className={`${btn('plain', 'sm')} ${PRESSED} ${WEEK_TAP}`}
          aria-pressed={pinned}
          disabled={busy}
          onClick={onPin}
        >
          {pinned ? edit.unpin : edit.pin}
        </button>
        <button
          type="button"
          className={`${btn('ghost', 'sm')} ${WEEK_TAP}`}
          disabled={busy || pinned}
          aria-describedby={pinned ? hintId : undefined}
          onClick={onRedo}
        >
          {edit.redoDay}
        </button>
        {pinned && (
          <span id={hintId} className={WEEK_NOTE}>
            {edit.redoPinned}
          </span>
        )}
      </div>
    </div>
  )
}

/**
 * A piece's answers on a day: Not this day (Not today on today), Never for
 * the occasion, Too cold, Too warm. Each name ends with the piece's name.
 */
export function WeekAnswers({ tile, entry, today, busy, onAnswer }) {
  return (
    <div
      className={`outfit-row-answers ${ROW_ANSWER}`}
      role="group"
      aria-label={adminCopy.closetToday.answers.groupLabel(tile.name)}
    >
      {answerKindsFor(entry, today).map(({ kind, label }) => (
        <button
          key={kind}
          type="button"
          className={`${chipBtn} ${ROW_ANSWER_BTN}`}
          data-answer={kind}
          aria-label={edit.answerName(label, tile.name)}
          disabled={busy}
          onClick={() => onAnswer(tile, kind)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

/** Plan this day: a not-planned day's one button. */
export function PlanDayButton({ busy, onPlan }) {
  return (
    <button
      type="button"
      className={`${btn('plain', 'sm')} ${ROW_BTN}`}
      disabled={busy}
      onClick={onPlan}
    >
      {edit.planDay}
    </button>
  )
}
