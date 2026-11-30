import { adminCopy } from '../content/adminCopy.js'
import {
  MODEL_DAYS_PER_PRESS,
  planBanner,
  redoTargets,
} from '../lib/closetWeekEdit.js'
import { WEEKDAY_LONG } from '../lib/formatDate.js'
import {
  btn,
  closetCard,
  WEEK_BANNER,
  WEEK_CONFIRM,
  WEEK_CONFIRM_BOX,
  WEEK_NOTE,
} from './closetClasses.js'
import ConfirmDelete from './ConfirmDelete.jsx'

const copy = adminCopy.closetWeek
const edit = copy.edit
const dayName = (iso) => WEEKDAY_LONG.format(new Date(iso))

/**
 * Redo the week, in the header's right slot: the inline confirm (the
 * `ConfirmDelete` pattern) counts the days it would redo, how many of them
 * the model ranked and the pinned days it keeps. Focus lands on Keep this
 * plan; Escape and Keep this plan give it back to Redo the week.
 *
 * @param {object} props
 * @param {object} props.week The week read.
 * @param {boolean} props.busy A write or a loop is running.
 * @param {() => (void|Promise<void>)} props.onRedo Runs from "Redo N days".
 * @param {HTMLElement|null} [props.into] Where the armed box is drawn (the
 *   page's slot between the header and the ledger); inline when none.
 */
export function RedoWeek({ week, busy, onRedo, into = null }) {
  const targets = redoTargets(week)
  const kept = targets.pinned.map(dayName)
  const detail =
    edit.redoCount(targets.count, targets.ranked) +
    (kept.length
      ? edit.redoPinnedKept(copy.listAnd(kept), kept.length > 1)
      : '') +
    edit.redoStays
  return (
    <div role="group" aria-label={edit.redoGroup} className={WEEK_CONFIRM}>
      <ConfirmDelete
        label={edit.redoWeek}
        confirmLabel={edit.redoConfirm(targets.count)}
        keepLabel={edit.keepPlan}
        detail={detail}
        className={btn('plain', 'sm')}
        armedClassName={{
          confirm: btn('primary', 'sm'),
          keep: btn('ghost', 'sm'),
          box: WEEK_CONFIRM_BOX,
        }}
        into={into}
        armedLabel={edit.redoGroup}
        disabled={busy || targets.count === 0}
        onConfirm={onRedo}
      />
      {!busy && targets.count === 0 && (
        <span className={WEEK_NOTE}>{edit.redoNone}</span>
      )}
    </div>
  )
}

/**
 * The Plan my week banner: the days with no plan and the out-of-date ones,
 * from today to the week's last editable day, and the one plain button.
 * Nothing when every day is planned and current.
 *
 * @param {object} props
 * @param {object} props.week The week read.
 * @param {boolean} props.busy
 * @param {() => void} props.onPlan
 */
export function PlanBanner({ week, busy, onPlan }) {
  const { missing, stale } = planBanner(week)
  if (!missing.length && !stale.length) return null
  const lines = []
  if (missing.length) lines.push(edit.missingDays(missing.length))
  if (stale.length) {
    lines.push(
      stale.length === 1
        ? edit.staleDay(dayName(stale[0]))
        : edit.staleDays(copy.listAnd(stale.map(dayName))),
    )
  }
  return (
    <section
      className={`week-banner ${closetCard} ${WEEK_BANNER}`}
      aria-label={edit.planWeek}
    >
      <p className="m-0">{lines.join(' ')}</p>
      <div className={WEEK_CONFIRM}>
        <button
          type="button"
          className={btn('plain', 'sm')}
          disabled={busy}
          onClick={onPlan}
        >
          {edit.planWeek}
        </button>
        <span className={WEEK_NOTE}>
          {edit.planHelp(
            Math.min(Math.max(week.plan_budget ?? 0, 0), MODEL_DAYS_PER_PRESS),
          )}
        </span>
      </div>
    </section>
  )
}
