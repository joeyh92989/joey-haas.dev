import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import ClosetWhatIf from '../components/ClosetWhatIf.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import {
  WEEK_FOOTNOTE,
  WEEK_LOOP_LINE,
  WEEK_LEDGER,
  WEEK_NOTE,
  WEEK_PAGE,
  WEEK_REFUSED,
  ROW_BTN,
  btn,
} from '../components/closetClasses.js'
import { PlanDayButton } from '../components/WeekDayControls.jsx'
import { PlanBanner, RedoWeek } from '../components/WeekActions.jsx'
import WeekDayDetails from '../components/WeekDayDetails.jsx'
import WeekDayRow from '../components/WeekDayRow.jsx'
import WeekPieces from '../components/WeekPieces.jsx'
import { adminCopy } from '../content/adminCopy.js'
import { useWeekLedger } from '../features/closet/admin/useWeekLedger.js'
import { honestyLines, weekPieces, weekTitle } from '../lib/closetWeek.js'
import { editable } from '../lib/closetWeekEdit.js'
import { whatIfSearch, whatIfStartDay } from '../lib/closetWhatIf.js'

const copy = adminCopy.closetWeek
const edit = copy.edit

/**
 * The Week page's two views (#564): the ledger, and What-if (`?view=whatif`).
 * Coming back from What-if (the Back button or the browser's) puts focus on
 * the ledger's What-if button.
 */
export default function AdminClosetWeek() {
  const [params] = useSearchParams()
  const whatIf = params.get('view') === 'whatif'
  // Derived while rendering: the view just changed from What-if to the ledger.
  const [seen, setSeen] = useState(whatIf)
  const [returned, setReturned] = useState(false)
  if (seen !== whatIf) {
    setSeen(whatIf)
    setReturned(seen && !whatIf)
  }
  return whatIf ? <ClosetWhatIf /> : <WeekLedger focusWhatIf={returned} />
}

/** Closet → Week (#562): the ledger. State and handlers are in `useWeekLedger`. */
function WeekLedger({ focusWhatIf = false }) {
  const {
    week,
    status,
    open,
    setOpen,
    note,
    setNote,
    alert,
    setAlert,
    setAttempt,
    setParams,
    dayParam,
    reloadAfterWrite,
    buttons,
    panelId,
    wored,
    setWored,
    busy,
    announce,
    reloadable,
    loopLine,
    asking,
    loopRef,
    confirmSlot,
    setConfirmSlot,
    editing,
    extraNotes,
    reload,
    tomorrow,
    onRun,
    onPlanWeek,
    onRedoWeek,
    days,
    away,
    empty,
    canPlan,
    range,
  } = useWeekLedger({ focusWhatIf })

  return (
    <>
      <AdminPageHeader
        title={week ? weekTitle(week) : copy.title}
        description={range}
      >
        {week && (
          <>
            {away && (
              <button
                type="button"
                className={btn('plain', 'sm')}
                disabled={busy}
                onClick={() => {
                  setNote(null)
                  setAlert(null)
                  setParams({})
                }}
              >
                {copy.backToWeek}
              </button>
            )}
            {!empty && (
              <button
                type="button"
                className={btn('plain', 'sm')}
                disabled={busy}
                onClick={tomorrow}
              >
                {copy.tomorrow}
              </button>
            )}
            <button
              type="button"
              className={btn('plain', 'sm')}
              data-week-whatif
              disabled={busy}
              onClick={() =>
                setParams(
                  whatIfSearch(
                    { on: whatIfStartDay(open ?? week.today, week.today) },
                    dayParam,
                  ),
                  {
                    state: { whatIfPushed: true },
                  },
                )
              }
            >
              {copy.whatIf.button}
            </button>
            <Link to="/admin/closet/trips/new" className={btn('plain', 'sm')}>
              {adminCopy.closetTrips.plan}
            </Link>
            {!empty && week.edit_until && (
              <RedoWeek
                week={week}
                busy={busy}
                // The confirm closes at once; the loop runs behind it.
                into={confirmSlot}
                onRedo={() => {
                  onRedoWeek()
                }}
              />
            )}
          </>
        )}
      </AdminPageHeader>
      <div ref={setConfirmSlot} className="empty:hidden" />
      <LoadState
        loading={status === 'loading'}
        failed={status === 'error'}
        ended={status === 'ended'}
        onRetry={() => setAttempt((n) => n + 1)}
      />
      {note && <p className={WEEK_NOTE}>{note}</p>}
      <p role="status" className="sr-only">
        {announce}
      </p>
      {alert && (
        <p className="admin-error" role="alert">
          {alert}{' '}
          {reloadable && (
            <button
              type="button"
              className={`link-button inline-flex items-center ${ROW_BTN}`}
              onClick={reloadAfterWrite}
            >
              {edit.reload}
            </button>
          )}
        </p>
      )}
      {(loopLine || asking) && (
        <p
          ref={loopRef}
          tabIndex={-1}
          data-week-loop
          className={`${WEEK_LOOP_LINE} ${loopLine?.refused ? WEEK_REFUSED : ''}`}
        >
          {asking ? `${edit.asking} ` : ''}
          {loopLine?.text}
        </p>
      )}
      {week && empty && (
        <EmptyState
          title={copy.emptyTitle}
          line={canPlan ? edit.emptyLine : copy.emptyLine}
          action={
            canPlan
              ? { label: edit.planWeek, onClick: onPlanWeek }
              : { label: copy.emptyAction, to: '/admin/closet/today' }
          }
        />
      )}
      {week && !empty && (
        <div className={WEEK_PAGE}>
          {week.edit_until && (
            <PlanBanner week={week} busy={busy} onPlan={onPlanWeek} />
          )}
          <ol className={`week-ledger ${WEEK_LEDGER}`}>
            {days.map((entry) => (
              <WeekDayRow
                key={entry.day}
                entry={entry}
                today={week.today}
                open={open === entry.day}
                panelId={`${panelId}-${entry.day}`}
                buttonRef={(el) => {
                  buttons.current[entry.day] = el
                }}
                extraNotes={extraNotes(entry)}
                actions={
                  editable(entry, week)?.plan && (
                    <PlanDayButton
                      busy={busy}
                      onPlan={() => onRun(entry, 'plan')}
                    />
                  )
                }
                onToggle={() => setOpen(open === entry.day ? null : entry.day)}
              >
                <WeekDayDetails
                  entry={entry}
                  today={week.today}
                  week={week}
                  edit={editing}
                  done={Boolean(wored[entry.day])}
                  onWored={() => {
                    setWored((was) => ({ ...was, [entry.day]: true }))
                    reload()
                  }}
                  onFail={setAlert}
                />
              </WeekDayRow>
            ))}
          </ol>
          <WeekPieces
            pieces={weekPieces(days, week.today)}
            today={week.today}
          />
          <footer className={WEEK_FOOTNOTE}>
            {honestyLines(days, week.today).map((line) => (
              <p key={line}>{line}</p>
            ))}
          </footer>
        </div>
      )}
    </>
  )
}
