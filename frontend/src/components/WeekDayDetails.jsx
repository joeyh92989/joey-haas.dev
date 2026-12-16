import { useId, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { adminCopy } from '../content/adminCopy.js'
import { apiFetch } from '../lib/api.js'
import { outfitReason, photosLine } from '../lib/closet.js'
import { refreshGarments } from '../lib/closetLaundry.js'
import { editable } from '../lib/closetWeekEdit.js'
import { WEEKDAY_LONG } from '../lib/formatDate.js'
import {
  missingWorn,
  shownTiles,
  weatherFor,
  woreTarget,
} from '../lib/closetWeek.js'
import { FunnelTable } from './FunnelTable.jsx'
import {
  btn,
  ROW_BTN,
  FUNNEL_FOOT,
  ROW_IN_FOR,
  ROW_UNDO,
  WEEK_REFUSED,
  WEEK_STATUS_LINE,
  TODAY_ACTS,
  TODAY_REASON,
  TODAY_STATUS,
  WEEK_ALT,
  WEEK_ALTS,
  WEEK_HOW,
  WEEK_HOW_NOTE,
  WEEK_NOTE,
  WEEK_SRC,
} from './closetClasses.js'
import OutfitBoard from './OutfitBoard.jsx'
import OutfitRows from './OutfitRows.jsx'
import SaveLookSheet from './SaveLookSheet.jsx'
import SwapSheet from './SwapSheet.jsx'
import WeekDayControls, { WeekAnswers } from './WeekDayControls.jsx'
import WeatherStrip from './WeatherStrip.jsx'

const copy = adminCopy.closetWeek
const funnelCopy = adminCopy.closetToday.funnel
const lookCopy = adminCopy.closetLooks

/** How the day was ranked, in one line (the funnel's lead-in). */
function rankedLine(plan) {
  if (plan.lead?.ranked_by !== 'model') return copy.rulePicksLine
  return photosLine(plan) ?? copy.rankedFromText
}

/**
 * "How these were picked": a disclosure (an `h3` here, since the day is an
 * `h2`) holding the ranked-by line, the funnel table and the steps note.
 * Nothing when the plan has no funnel.
 */
function HowPicked({ plan }) {
  const bodyId = useId()
  const [open, setOpen] = useState(false)
  if (!plan.funnel) return null
  return (
    <div className={WEEK_HOW}>
      <h3 className="m-0">
        <button
          type="button"
          className={btn('ghost', 'sm')}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
        >
          <span aria-hidden="true">{open ? '▾' : '▸'}</span> {copy.howPicked}
        </button>
      </h3>
      <div id={bodyId} hidden={!open} className="grid gap-2">
        {open && (
          <>
            <p className={WEEK_HOW_NOTE}>{rankedLine(plan)}</p>
            <FunnelTable funnel={plan.funnel} occasion={plan.occasion} />
            <p className={FUNNEL_FOOT}>{funnelCopy.stepsNote}</p>
          </>
        )}
      </div>
    </div>
  )
}

/**
 * What the last write did to this day, with Undo while it can be undone. The
 * page's one always-mounted live region announces the same words.
 */
function WeekStatusLine({ day, last, busy, onUndo }) {
  const textId = useId()
  return (
    <p
      className={`week-status ${WEEK_STATUS_LINE} ${last.refused ? WEEK_REFUSED : ''}`}
      tabIndex={-1}
      data-week-status={day}
    >
      <span id={textId}>{last.text}</span>
      {last.undo && (
        <button
          type="button"
          className={`link-button ${ROW_UNDO}`}
          data-week-undo={day}
          aria-describedby={textId}
          disabled={busy}
          onClick={onUndo}
        >
          {adminCopy.closetWeek.edit.undo}
        </button>
      )}
    </p>
  )
}

/**
 * An open day. Read only (past, worn and far-off days, and any page that
 * passes no `edit`): the weather, the outfit's rows without edits, the
 * reason, the alternatives' names and how the pieces were picked. Today's
 * row alone gets Wore this (`POST /api/closet/wore`, no Undo); the page
 * reads the week again after it posts. An editable day also gets its
 * controls, and the status line of the last write sits first in the body,
 * under the day's head.
 *
 * @param {object} props
 * @param {object} props.entry One day of `GET /api/closet/week`.
 * @param {string} props.today The server's today.
 * @param {boolean} [props.done] The wear was recorded (the page keeps it, so
 *   it survives the day being shut).
 * @param {object} [props.week] The week read, for `edit_until`.
 * @param {object} [props.edit] The Week page's write handlers and state
 *   (#563): `busy`, `last`, `changes`, and `onOccasion`, `onBike`,
 *   `onBackToUsual`, `onPin`, `onRedo`, `onSwap`, `onAnswer`, `onUndo`.
 *   Without it every day is read only.
 * @param {() => void} [props.onWored] Called after the wear is recorded.
 * @param {(message: string) => void} [props.onFail] A failed post's line, for
 *   the page's alert.
 */
export default function WeekDayDetails({
  entry,
  today,
  week,
  edit,
  done = false,
  onWored,
  onFail,
}) {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const [swapSlot, setSwapSlot] = useState(null)
  // Save this look (#836): the sheet, and the name of the look it saved.
  const [saveOpen, setSaveOpen] = useState(false)
  const [savedName, setSavedName] = useState(null)
  const plan = entry.plan
  const target = woreTarget(entry, today)
  const isToday = entry.day === today
  const controls = edit ? editable(entry, week) : null
  const busyAll = busy || Boolean(edit?.busy)
  const lastHere = edit?.last?.day === entry.day ? edit.last : null
  const dayName = WEEKDAY_LONG.format(new Date(entry.day))
  // Why an open day cannot be changed (a worn day, or one past the window).
  const notEditable =
    edit && !controls && week?.edit_until ? (
      entry.state === 'worn' ? (
        <p className={WEEK_NOTE}>{copy.edit.notEditableWorn}</p>
      ) : entry.day > week.edit_until ? (
        <p className={WEEK_NOTE}>{copy.edit.notEditableFar}</p>
      ) : null
    ) : null
  const statusLine = lastHere && (
    <WeekStatusLine
      day={entry.day}
      last={lastHere}
      busy={busyAll}
      onUndo={edit.onUndo}
    />
  )

  async function wore() {
    setBusy(true)
    setResult(copy.recording)
    let ok
    try {
      const response = await apiFetch('/api/closet/wore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          occasion: entry.occasion,
          bike: entry.bike,
          source: 'planned',
          garments: target.garments,
        }),
      })
      ok = response.ok
      // A wear moves the piece's counts: the cached closet is read again.
      if (ok) await refreshGarments(queryClient)
    } catch {
      ok = false
    }
    setBusy(false)
    if (ok) {
      setResult(copy.wore)
      onWored?.()
    } else {
      setResult('')
      onFail?.(copy.woreFailed)
    }
  }

  // One always-mounted live region, so the result is heard.
  const status = (
    <p role="status" className={`m-0 ${TODAY_STATUS} ${WEEK_NOTE}`}>
      {result}
      {savedName && result === lookCopy.saved(savedName) && (
        <>
          {' '}
          <Link to="/admin/closet/looks" className="underline">
            {lookCopy.seeLooks}
          </Link>
        </>
      )}
    </p>
  )

  if (!plan) {
    return (
      <>
        {statusLine}
        {notEditable}
        <p className={WEEK_NOTE}>
          {controls ? (
            copy.edit.notPlanned
          ) : isToday ? (
            <Link to="/admin/closet/today" className="underline">
              {copy.planOnToday}
            </Link>
          ) : (
            copy.notPlannedOpen
          )}
        </p>
        {status}
      </>
    )
  }

  const worn = entry.state === 'worn'
  // Save this look: what the row shows (what was worn on a worn day), for a
  // worn day or one from today on.
  const tiles = shownTiles(entry)
  const savable = tiles.length > 0 && (worn || entry.day >= today)
  const alternatives = plan.alternatives ?? []
  return (
    <>
      {statusLine}
      <WeatherStrip weather={weatherFor(entry)} />
      {notEditable}
      {controls?.override && (
        <WeekDayControls
          entry={entry}
          busy={busyAll}
          onOccasion={(occasion) => edit.onOccasion(entry, occasion)}
          onBike={() => edit.onBike(entry)}
          onBackToUsual={() => edit.onBackToUsual(entry)}
          onPin={() => edit.onPin(entry)}
          onRedo={() => edit.onRedo(entry)}
        />
      )}
      {controls ? (
        <OutfitRows
          garments={shownTiles(entry)}
          lockId={plan.lock}
          canLock={false}
          swapLabel={(tile) => copy.edit.swapDay(tile.name, dayName)}
          busy={busyAll}
          actsBeside
          onSwap={setSwapSlot}
          answers={(tile) => (
            <WeekAnswers
              tile={tile}
              entry={entry}
              today={today}
              busy={busyAll}
              onAnswer={(piece, kind) => edit.onAnswer(entry, piece, kind)}
            />
          )}
          inFor={(tile) => {
            const was = edit.changes?.[entry.day]?.[tile.slot]
            return was ? (
              <span className={ROW_IN_FOR}>
                {adminCopy.closetToday.answers.inFor(was)}
              </span>
            ) : null
          }}
        />
      ) : (
        <OutfitRows garments={shownTiles(entry)} lockId={plan.lock} readOnly />
      )}
      {controls && (
        <SwapSheet
          open={swapSlot !== null}
          outfit={plan.lead}
          occasion={entry.occasion}
          bike={entry.bike}
          slot={swapSlot ?? undefined}
          day={entry.day}
          onClose={() => setSwapSlot(null)}
          noModelCall={entry.day !== today}
          onChoose={(tile) => {
            // The slot chip may have moved inside the sheet: the tile knows.
            setSwapSlot(null)
            edit.onSwap(entry, tile.slot, tile)
          }}
        />
      )}
      {missingWorn(entry) > 0 && (
        <p className={WEEK_NOTE}>{copy.wornMissing(missingWorn(entry))}</p>
      )}
      {!worn && (
        <p className={`today-reason ${TODAY_REASON}`}>
          {outfitReason(plan.lead)}
        </p>
      )}
      {!worn && alternatives.length > 0 && (
        <ul className={WEEK_ALTS} aria-label={copy.alternatives}>
          {alternatives.map((outfit, index) => (
            <li
              key={`${index}-${outfit.garments.map((g) => g.id).join('-')}`}
              className={WEEK_ALT}
            >
              <OutfitBoard garments={outfit.garments} />
              <span className={WEEK_SRC}>
                {outfit.garments.map((g) => g.name).join(' · ')}
              </span>
            </li>
          ))}
        </ul>
      )}
      {savable && (
        <div className={`today-acts ${TODAY_ACTS}`}>
          <button
            type="button"
            className={`${btn('ghost', 'sm')} ${ROW_BTN}`}
            disabled={busyAll}
            onClick={() => setSaveOpen(true)}
          >
            {lookCopy.save}
          </button>
        </div>
      )}
      {savable && (
        <SaveLookSheet
          open={saveOpen}
          tiles={tiles}
          entry={entry}
          missing={missingWorn(entry)}
          onClose={() => setSaveOpen(false)}
          onSaved={(look) => {
            setSaveOpen(false)
            setSavedName(look.name)
            setResult(lookCopy.saved(look.name))
          }}
        />
      )}
      {target && (
        <div className={`today-acts ${TODAY_ACTS}`}>
          <button
            type="button"
            className={`${btn('primary')} ${ROW_BTN}`}
            disabled={busyAll || done}
            onClick={wore}
          >
            {copy.woreThis}
          </button>
        </div>
      )}
      <HowPicked plan={plan} />
      {status}
    </>
  )
}
