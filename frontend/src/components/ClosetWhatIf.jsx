import { useEffect, useId, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { adminCopy } from '../content/adminCopy.js'
import { cn } from '../lib/utils.js'
import {
  OCCASION_LABELS,
  outfitReason,
  relaxedLines,
  sharedTopLine,
  shortLines,
} from '../lib/closet.js'
import { keepChipWhole } from '../lib/keepChipWhole.js'
import {
  TEMP_MAX,
  TEMP_MIN,
  dayInRange,
  dayRangeLine,
  dayWeatherLabel,
  headline,
  loadWhatIf,
  notStoredLine,
  sourceLine,
  statusLine,
  tempError,
  usualHint,
  whatIfParams,
  whatIfQuery,
  whatIfSearch,
} from '../lib/closetWhatIf.js'
import { WEEKDAY_LONG } from '../lib/formatDate.js'
import AdminPageHeader from './AdminPageHeader.jsx'
import EmptyState from './EmptyState.jsx'
import { FunnelTable } from './FunnelTable.jsx'
import LoadState from './LoadState.jsx'
import OutfitBoard from './OutfitBoard.jsx'
import OutfitRows from './OutfitRows.jsx'
import WeatherStrip from './WeatherStrip.jsx'
import { Input } from './ui/input.jsx'
import {
  btn,
  chipBtn,
  closetCard,
  FUNNEL_FOOT,
  PRESSED,
  ROW_BTN,
  TODAY_REASON,
  WEEK_ALT,
  WEEK_ALTS,
  WEEK_CHIPS,
  WEEK_CONTROL_LABEL,
  WEEK_CONTROL_ROW,
  WEEK_HOW_NOTE,
  WEEK_NOTE,
  WEEK_PAGE,
  WEEK_TAP,
  WEEK_SRC,
  WHATIF_FIELD,
  WHATIF_FIELDS,
  WHATIF_FORM,
  WHATIF_KEPT,
  WHATIF_VIEW,
} from './closetClasses.js'

const copy = adminCopy.closetWeek.whatIf
const funnelCopy = adminCopy.closetToday.funnel

/** The number fields wait this long after the last keystroke. */
const DEBOUNCE_MS = 400

/** The URL parameters What-if owns; Back to the week drops them. */
const OWN = ['view', 'on', 'occasion', 'bike', 'low', 'high']

/** The picks for one date, as the result card draws them. */
function Result({ body, busy, stale }) {
  const { plan } = body
  const { lead } = plan
  const alternatives = plan.alternatives ?? []
  const altsId = useId()
  // The lines say the what-if's day, not "today", and cover every slot the
  // funnel marks short.
  const when = `on ${WEEKDAY_LONG.format(new Date(body.day))}`
  const lines = [
    ...relaxedLines(plan),
    ...shortLines(plan, { when, layers: true }),
    sharedTopLine(plan, when),
  ].filter(Boolean)
  if (plan.footnote.active === 0) {
    return (
      <EmptyState
        title={copy.emptyTitle}
        action={{ label: copy.emptyAction, to: '/admin/closet/add' }}
      />
    )
  }
  return (
    <section
      className={`${closetCard} whatif-result ${WHATIF_FORM}`}
      aria-label={copy.resultLabel}
      aria-busy={busy}
    >
      <h2 className="m-0 font-display text-[1.125rem] font-medium">
        {headline(body)}
      </h2>
      {busy && <p className={WEEK_NOTE}>{copy.updating}</p>}
      {stale && <p className={WEEK_NOTE}>{copy.staleResult}</p>}
      <WeatherStrip weather={plan.weather} />
      {lead ? (
        <>
          <OutfitRows garments={lead.garments} lockId={null} readOnly />
          <p className={`today-reason ${TODAY_REASON}`}>{outfitReason(lead)}</p>
        </>
      ) : (
        <p className={WEEK_NOTE}>{copy.nothingFits}</p>
      )}
      {lines.map((line) => (
        <p key={line} className={WEEK_NOTE}>
          {line}
        </p>
      ))}
      {alternatives.length > 0 && (
        <p className={WEEK_CONTROL_LABEL} id={altsId}>
          {copy.alternatives}
        </p>
      )}
      {alternatives.length > 0 && (
        <ul className={WEEK_ALTS} aria-labelledby={altsId}>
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
      <p className={WHATIF_KEPT}>{notStoredLine(body)}</p>
      <h2 className="m-0 font-display text-[1.125rem] font-medium">
        {copy.howTitle}
      </h2>
      <p className={WEEK_HOW_NOTE}>
        {copy.counts(plan.footnote.fit, plan.footnote.skipped_recent)}
      </p>
      <FunnelTable funnel={plan.funnel} occasion={body.occasion} />
      <p className={FUNNEL_FOOT}>{funnelCopy.stepsNote}</p>
    </section>
  )
}

/**
 * Closet → Week → What-if (#564): the rule picks for a date, an occasion and
 * a temperature, from `GET /api/closet/whatif`, stored nowhere. The URL is
 * the only state for the inputs (`view=whatif&on=&occasion=&bike=&low=&high=`;
 * edits replace the entry, the ledger's button pushed it); the server fills
 * every default. Local state holds only the typed-but-unsent field text, the
 * last answer and where the request stands. Number fields send after
 * `DEBOUNCE_MS`, and each new request aborts the one before it.
 */
export default function ClosetWhatIf() {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const state = whatIfParams(params)
  // Temperatures in the URL that fail the same check as typed ones (a low
  // above the high) are not sent: the defaults answer, with the alert.
  const rawLow = params.get('low') ?? ''
  const rawHigh = params.get('high') ?? ''
  const urlProblem = tempError(rawLow, rawHigh)
  const query = whatIfQuery(
    urlProblem ? { ...state, low: null, high: null } : state,
  )
  // The last good answer, and how the latest request ended: `{key, kind,
  // text}` with kind 'ok', 'refused' (a 422, `text` its words), 'error' or
  // 'ended'. A request is out while `last.key` is not this render's key.
  const [body, setBody] = useState(null)
  const [last, setLast] = useState(null)
  // The unsent field text: null when the fields show what was sent. `typed`
  // says which fields the owner has typed in (the other may be a prefill).
  const [draft, setDraft] = useState(null)
  // A date typed outside the answer's range: shown, never sent.
  const [dateDraft, setDateDraft] = useState(null)
  // A check that stopped a send.
  const [checked, setChecked] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const timer = useRef(null)
  const dateId = useId()
  const lowId = useId()
  const highId = useId()
  const problemId = useId()
  const requestKey = `${query}#${attempt}`
  const heading = useRef(null)

  // Opening What-if moves focus into the view (the ledger's button is gone).
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    loadWhatIf(query, { signal: controller.signal })
      .then(({ ok, status, body: answer }) => {
        if (controller.signal.aborted) return
        if (status === 401 || status === 403) {
          setLast({ key: requestKey, kind: 'ended' })
        } else if (ok) {
          setBody(answer)
          setLast({ key: requestKey, kind: 'ok' })
        } else if (status === 422 && answer?.detail) {
          setLast({ key: requestKey, kind: 'refused', text: answer.detail })
        } else {
          setLast({ key: requestKey, kind: 'error' })
        }
      })
      .catch((error) => {
        if (error?.name !== 'AbortError')
          setLast({ key: requestKey, kind: 'error' })
      })
    return () => controller.abort()
  }, [query, requestKey])

  useEffect(() => () => clearTimeout(timer.current), [])

  /** Change the view's inputs in place: no new history entry. */
  function update(patch) {
    // A new date, occasion or bike makes the old check and the unsent text
    // stale: the request goes out with what the URL says, so the alert must
    // not describe anything else.
    if ('on' in patch || 'occasion' in patch || 'bike' in patch) {
      clearTimeout(timer.current)
      setChecked(null)
      setDraft(null)
    }
    if ('on' in patch) setDateDraft(null)
    setParams(
      (prev) =>
        whatIfSearch({ ...whatIfParams(prev), ...patch }, prev.get('day')),
      { replace: true, state: location.state },
    )
  }

  // With a problem in the URL the fields show the raw values, and the other
  // stays empty: no forecast prefill, so the form and the answer agree.
  const shown = urlProblem
    ? { low: draft?.low ?? rawLow, high: draft?.high ?? rawHigh }
    : {
        low: draft?.low ?? state.low ?? body?.day_weather.low ?? '',
        high: draft?.high ?? state.high ?? body?.day_weather.high ?? '',
      }

  /**
   * Check the fields and send them. While the other field is only a prefill,
   * a cleared field is mid-edit (`settle` false): nothing is checked until
   * blur or Enter, so no alert flashes.
   */
  function commit(next, settle = true) {
    const other = { low: 'high', high: 'low' }
    const midEdit = ['low', 'high'].some(
      (which) =>
        String(next[which]).trim() === '' &&
        next.typed?.[which] &&
        !next.typed?.[other[which]],
    )
    if (!settle && !state.typed && !urlProblem && midEdit) {
      setChecked(null)
      return
    }
    const text = tempError(next.low, next.high)
    if (text) {
      setChecked(text)
      return
    }
    setChecked(null)
    clearTimeout(timer.current)
    const none =
      String(next.low).trim() === '' && String(next.high).trim() === ''
    update(
      none
        ? { low: null, high: null }
        : { low: Number(next.low), high: Number(next.high) },
    )
    setDraft(null)
  }

  function typeTemp(which, value) {
    const next = {
      low: shown.low,
      high: shown.high,
      typed: { ...draft?.typed, [which]: true },
      [which]: value,
    }
    setDraft(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => commit(next, false), DEBOUNCE_MS)
  }

  /** Blur and Enter send at once, as the debounce would have. */
  function settleTemps(event) {
    if (!draft) return
    // Tabbing to the other temperature field is not leaving the pair.
    if (
      event.type === 'blur' &&
      [lowId, highId].includes(event.relatedTarget?.id)
    ) {
      return
    }
    clearTimeout(timer.current)
    commit(draft)
  }

  function typeDate(value) {
    if (!value) {
      // Clearing the field empties it (and drops a range alert); nothing is sent.
      setDateDraft('')
      return
    }
    if (body && !dayInRange(value, body)) {
      setDateDraft(value)
      return
    }
    update({ on: value })
  }

  const typed = state.typed
  const current = last?.key === requestKey ? last : null
  const phase =
    current?.kind === 'ended'
      ? 'ended'
      : current?.kind === 'error'
        ? 'error'
        : !current
          ? body
            ? 'updating'
            : 'loading'
          : 'ok'
  const dateProblem = dateDraft && body ? dayRangeLine(body) : null
  const problem =
    dateProblem ??
    checked ??
    urlProblem ??
    (current?.kind === 'refused' ? current.text : null)
  const busy = phase === 'updating'
  const invalid = Boolean(problem)
  // The temperatures are marked only for their own problems, not the date's.
  const tempInvalid = invalid && !dateProblem
  const staleMark = Boolean(problem && body)
  const first = phase === 'loading' && !body
  const useLabel = body ? dayWeatherLabel(body) : ''
  const hint = body ? usualHint(body) : null

  return (
    <div className={WHATIF_VIEW}>
      <AdminPageHeader
        title={adminCopy.closetWeek.title}
        description={copy.description}
      >
        <button
          type="button"
          className={`${btn('plain', 'sm')} ${WEEK_TAP}`}
          onClick={() => {
            // The ledger's button pushed this entry: go back to the week as it
            // was. Opened from a link or after a reload there is no entry
            // behind, so push the week.
            if (location.state?.whatIfPushed) {
              navigate(-1)
              return
            }
            setParams((prev) => {
              const next = new URLSearchParams(prev)
              OWN.forEach((name) => next.delete(name))
              return next
            })
          }}
        >
          {copy.back}
        </button>
      </AdminPageHeader>
      <p role="status" className="sr-only">
        {phase === 'ok' && body && !problem ? statusLine(body) : ''}
      </p>
      <div className={WEEK_PAGE}>
        <section
          className={`${closetCard} whatif-form ${WHATIF_FORM}`}
          aria-label={copy.title}
        >
          <h2
            ref={heading}
            tabIndex={-1}
            className="m-0 font-display text-[1.125rem] font-medium outline-none"
          >
            {copy.title}
          </h2>
          <p className={WEEK_NOTE}>{copy.lede}</p>
          <div className={WHATIF_FIELDS}>
            <label className={WHATIF_FIELD} htmlFor={dateId}>
              {copy.dateLabel}
              <Input
                id={dateId}
                type="date"
                className="h-11 w-auto"
                value={dateDraft ?? state.on ?? body?.day ?? ''}
                min={body?.first}
                max={body?.last}
                disabled={first}
                aria-invalid={dateProblem ? true : undefined}
                aria-describedby={dateProblem ? problemId : undefined}
                onChange={(event) => typeDate(event.target.value)}
              />
            </label>
            {[
              ['low', lowId, copy.lowLabel],
              ['high', highId, copy.highLabel],
            ].map(([which, id, label]) => (
              <label key={which} className={WHATIF_FIELD} htmlFor={id}>
                {label}
                <Input
                  id={id}
                  type="number"
                  inputMode="numeric"
                  className="h-11 w-[5.5rem] tabular-nums"
                  min={TEMP_MIN}
                  max={TEMP_MAX}
                  value={shown[which]}
                  disabled={first}
                  aria-invalid={tempInvalid || undefined}
                  aria-describedby={tempInvalid ? problemId : undefined}
                  onChange={(event) => typeTemp(which, event.target.value)}
                  onBlur={settleTemps}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') settleTemps(event)
                  }}
                />
              </label>
            ))}
            {typed && body && (
              <button
                type="button"
                className={`${btn('ghost', 'sm')} h-11`}
                onClick={() => {
                  clearTimeout(timer.current)
                  setDraft(null)
                  setChecked(null)
                  update({ low: null, high: null })
                }}
              >
                {useLabel}
              </button>
            )}
          </div>
          {problem && (
            <p id={problemId} className="admin-error" role="alert">
              {problem}
            </p>
          )}
          {body && (
            <p className={WEEK_NOTE}>
              {draft ? copy.sourceTyped : sourceLine(body)}
            </p>
          )}
          <p className={WEEK_CONTROL_LABEL} id={`${problemId}-occasion`}>
            {copy.occasionLabel}
          </p>
          <div
            className={WEEK_CHIPS}
            role="group"
            aria-labelledby={`${problemId}-occasion`}
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a keyboard must be able to scroll this region (axe scrollable-region-focusable)
            tabIndex={0}
            onFocus={keepChipWhole}
          >
            {Object.entries(OCCASION_LABELS).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={cn(chipBtn, PRESSED, WEEK_TAP)}
                aria-pressed={(state.occasion ?? body?.occasion) === value}
                disabled={first}
                onClick={() => update({ occasion: value })}
              >
                {label}
              </button>
            ))}
          </div>
          <div className={WEEK_CONTROL_ROW}>
            <button
              type="button"
              className={cn(chipBtn, PRESSED, WEEK_TAP)}
              aria-pressed={state.bike ?? body?.bike ?? false}
              disabled={first}
              onClick={() =>
                update({ bike: !(state.bike ?? body?.bike ?? false) })
              }
            >
              {copy.bikeLabel}
            </button>
            {hint && (
              <>
                <span className={WEEK_NOTE}>{hint}</span>
                <button
                  type="button"
                  className={`link-button inline-flex min-h-7 items-center ${ROW_BTN}`}
                  onClick={() => update({ occasion: null, bike: null })}
                >
                  {copy.useUsual}
                </button>
              </>
            )}
          </div>
        </section>
        <LoadState
          loading={phase === 'loading'}
          failed={phase === 'error'}
          ended={phase === 'ended'}
          message={copy.loadFailed}
          onRetry={() => setAttempt((n) => n + 1)}
        />
        {body && phase !== 'error' && phase !== 'ended' && (
          <Result body={body} busy={busy} stale={staleMark} />
        )}
      </div>
    </div>
  )
}
