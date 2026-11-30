import { useId, useState } from 'react'
import { Link } from 'react-router'
import { adminCopy } from '../content/adminCopy.js'
import { apiFetch } from '../lib/api.js'
import { outfitReason, photosLine } from '../lib/closet.js'
import {
  missingWorn,
  shownTiles,
  weatherFor,
  woreTarget,
} from '../lib/closetWeek.js'
import { FunnelTable } from './FunnelTable.jsx'
import {
  btn,
  FUNNEL_FOOT,
  TODAY_ACTS,
  TODAY_REASON,
  TODAY_STATUS,
  TODAY_WORN,
  WEEK_ALT,
  WEEK_ALTS,
  WEEK_HOW,
  WEEK_HOW_NOTE,
  WEEK_NOTE,
  WEEK_SRC,
} from './closetClasses.js'
import OutfitBoard from './OutfitBoard.jsx'
import OutfitRows from './OutfitRows.jsx'
import WeatherStrip from './WeatherStrip.jsx'

const copy = adminCopy.closetWeek
const funnelCopy = adminCopy.closetToday.funnel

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
 * An open day, read only: the weather, the outfit's rows without edits, the
 * reason, the alternatives' names and how the pieces were picked. Today's
 * row alone gets Wore this (`POST /api/closet/wore`, no Undo); the page
 * reads the week again after it posts.
 *
 * @param {object} props
 * @param {object} props.entry One day of `GET /api/closet/week`.
 * @param {string} props.today The server's today.
 * @param {() => void} [props.onWored] Called after the wear is recorded.
 * @param {(message: string) => void} [props.onFail] A failed post's line, for
 *   the page's alert.
 */
export default function WeekDayDetails({ entry, today, onWored, onFail }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  // Recorded: the button stays off, whether or not the week reads again.
  const [done, setDone] = useState(false)
  const plan = entry.plan
  const target = woreTarget(entry, today)
  const isToday = entry.day === today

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
    } catch {
      ok = false
    }
    setBusy(false)
    if (ok) {
      setResult(copy.wore)
      setDone(true)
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
    </p>
  )

  if (!plan) {
    return (
      <>
        <p className={WEEK_NOTE}>
          {isToday ? (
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
  const alternatives = plan.alternatives ?? []
  return (
    <>
      <WeatherStrip weather={weatherFor(entry)} />
      <OutfitRows garments={shownTiles(entry)} lockId={plan.lock} readOnly />
      {missingWorn(entry) > 0 && (
        <p className={WEEK_NOTE}>{copy.wornMissing(missingWorn(entry))}</p>
      )}
      {worn ? (
        <p className={`today-worn ${TODAY_WORN}`}>
          {copy.wornLine} <span aria-hidden="true">{copy.wornTick}</span>
        </p>
      ) : (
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
      <HowPicked plan={plan} />
      {target && (
        <div className={`today-acts ${TODAY_ACTS}`}>
          <button
            type="button"
            className={btn('primary')}
            disabled={busy || done}
            onClick={wore}
          >
            {copy.woreThis}
          </button>
        </div>
      )}
      {status}
    </>
  )
}
