import { useEffect, useId, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ADMIN_KEYS, onSessionEnded, readQuery } from '../lib/adminQueries.js'
import { Link } from 'react-router'
import { adminCopy } from '../content/adminCopy.js'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import ClosetFitCheck from '../components/ClosetFitCheck.jsx'
import FilterChips from '../components/FilterChips.jsx'
import OutfitBoard from '../components/OutfitBoard.jsx'
import WeatherStrip from '../components/WeatherStrip.jsx'
import OutfitRows from '../components/OutfitRows.jsx'
import { Swatch } from '../components/OutfitSwatches.jsx'
import FunnelPanel from '../components/FunnelTable.jsx'
import NeverRules from '../components/NeverRules.jsx'
import SaveLookSheet from '../components/SaveLookSheet.jsx'
import Sheet from '../components/Sheet.jsx'
import SwapSheet from '../components/SwapSheet.jsx'
import {
  ACTION_ERROR,
  LOAD_ERROR,
  PLANNING_TIMEOUT,
  SESSION_ENDED,
  STILL_PLANNING,
  WAKING_OR_PLANNING,
} from '../content/status.js'
import { apiFetch, errorMessage } from '../lib/api.js'
import { laundryRefusal, refreshGarments } from '../lib/closetLaundry.js'
import { knownTiles } from '../lib/closetLooks.js'
import { movedSuffix } from '../lib/closetWeekEdit.js'
import { useElapsed } from '../lib/useElapsed.js'
import {
  SLOW_LOAD_AFTER_S,
  STILL_PLANNING_AFTER_S,
  WaitTimeout,
  withDeadline,
} from '../lib/waits.js'
import {
  answerKinds,
  describeChange,
  feedbackBody,
  newPiece,
  undoText,
} from '../lib/closetFeedback.js'
import {
  NOT_THIS_REASONS,
  OCCASION_LABELS,
  PHOTO_ACCEPT,
  categoryLabel,
  footnoteLine,
  photosLine,
  relaxedLines,
  sharedTopLine,
  shortLines,
  longDate,
  outfitReason,
  oversizePhoto,
  plannedWords,
  runPlanQueue,
  sameOutfit,
  swapTile,
  woreGarments,
} from '../lib/closet.js'
import EmptyState from '../components/EmptyState.jsx'
import {
  btn,
  chipBtn,
  closetCard,
  FILE_PICK,
  GARMENT_GRID,
  GARMENT_NAME,
  GARMENT_PHOTO,
  GARMENT_SLOT,
  GARMENT_TILE,
  PRESSED,
  ROW_ANSWER,
  ROW_ANSWER_BTN,
  ROW_IN_FOR,
  ROW_STATUS_LINE,
  ROW_UNDO,
  TODAY,
  TODAY_ACTS,
  TODAY_ALT,
  TODAY_ALT_NAMES,
  TODAY_ALT_REASON,
  TODAY_ALTS,
  TODAY_CARD,
  TODAY_FOOTNOTE,
  TODAY_KICKER,
  TODAY_PICK,
  TODAY_REASON,
  TODAY_SHEET_BODY,
  TODAY_STATUS,
  TODAY_WORN,
} from '../components/closetClasses.js'

/**
 * How the outfit on screen was chosen, for `POST /api/closet/wore`. A photo
 * match wins whatever happened after it, then a swapped piece, then an
 * alternative worn instead. Build around and From the closet plans stay
 * `planned`: the spec records those as the planner's pick, with the lock
 * on the plan, not as a source of their own.
 */
function sourceOf(plan, lead) {
  if (plan?.match) return 'own'
  if (lead.swapped) return 'swapped'
  if (lead.alt) return 'alternative'
  return 'planned'
}
const JSON_HEADERS = { 'Content-Type': 'application/json' }

/** The chips' query for `GET /api/closet/today`. */
function todayPath(choice) {
  if (!choice) return '/api/closet/today'
  const query = new URLSearchParams({
    occasion: choice.occasion,
    bike: String(choice.bike),
  })
  return `/api/closet/today?${query}`
}

/** Match this…: a garment from the closet, or a photo of one. */
function MatchSheet({ open, onClose, onGarment, onPhoto }) {
  const titleId = useId()
  return (
    <Sheet open={open} onClose={onClose} labelledBy={titleId}>
      {open && (
        <MatchBody
          titleId={titleId}
          onClose={onClose}
          onGarment={onGarment}
          onPhoto={onPhoto}
        />
      )}
    </Sheet>
  )
}

function MatchBody({ titleId, onClose, onGarment, onPhoto }) {
  const [mode, setMode] = useState(null)
  const [pickError, setError] = useState(null)
  const queryClient = useQueryClient()
  // A lost session purges the cache; the picker must not read into it again.
  const [ended, setEnded] = useState(false)
  useEffect(
    () => onSessionEnded(queryClient, () => setEnded(true)),
    [queryClient],
  )
  const read = useQuery({
    ...readQuery(ADMIN_KEYS.closetGarments),
    enabled: mode === 'closet' && !ended,
  })
  const garments = read.data
    ? read.data.garments.filter((g) => g.status === 'active' && g.category)
    : null
  const failed = (read.isError && read.data === undefined) || ended
  const error = pickError ?? (failed ? LOAD_ERROR : null)

  function switchMode(next) {
    setError(null)
    setMode(next)
  }

  function pickPhoto(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const oversize = oversizePhoto([file])
    if (oversize) {
      setError(oversize)
      return
    }
    onPhoto(file)
  }

  return (
    <div className={`today-sheet-body ${TODAY_SHEET_BODY}`}>
      <h2 id={titleId}>{adminCopy.closetToday.matchThis}</h2>
      <div className={`today-sheet-modes ${TODAY_ACTS}`}>
        <button
          type="button"
          className={`${btn()} ${PRESSED}`}
          aria-pressed={mode === 'closet'}
          data-autofocus
          onClick={() => switchMode('closet')}
        >
          {adminCopy.closetToday.fromCloset}
        </button>
        <label className={`${btn()} ${FILE_PICK}`}>
          {adminCopy.closetToday.fromPhoto}
          <input
            type="file"
            className="visually-hidden"
            accept={PHOTO_ACCEPT}
            capture="environment"
            onChange={pickPhoto}
          />
        </label>
        <button
          type="button"
          className={`${btn()} ${PRESSED}`}
          aria-pressed={mode === 'link'}
          onClick={() => switchMode('link')}
        >
          {adminCopy.closetToday.fromLink}
        </button>
      </div>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {mode === 'closet' && !garments && !error && (
        <p className="muted" role="status">
          {adminCopy.closetToday.loading}
        </p>
      )}
      {mode === 'closet' && garments?.length === 0 && (
        <EmptyState title={adminCopy.closetNoPieces} />
      )}
      {mode === 'link' && <ClosetFitCheck />}
      {mode === 'closet' && garments?.length > 0 && (
        <ul className={`garment-grid today-picker ${GARMENT_GRID}`}>
          {garments.map((garment) => (
            <li key={garment.id}>
              <button
                type="button"
                className={`garment-tile today-pick ${GARMENT_TILE} ${TODAY_PICK}`}
                onClick={() => onGarment(garment)}
              >
                <span className={`garment-photo ${GARMENT_PHOTO}`}>
                  <Swatch garment={garment} className="today-tile-swatch" />
                  <span className={`garment-slot ${GARMENT_SLOT}`}>
                    {categoryLabel(garment.category)}
                  </span>
                </span>
                <span className={`garment-name ${GARMENT_NAME}`}>
                  {garment.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className={`today-sheet-acts ${TODAY_ACTS}`}>
        <button type="button" className={btn('ghost')} onClick={onClose}>
          {adminCopy.closetToday.cancel}
        </button>
      </div>
    </div>
  )
}

/** Whether the piece is in the hamper now; a failed read says no. */
async function inHamperNow(id) {
  try {
    const response = await apiFetch(`/api/closet/garments/${id}`)
    if (!response.ok) return false
    return Boolean((await response.json()).in_hamper)
  } catch {
    return false
  }
}

/** The answers with Needs wash right after Not today, the first (#831). */
function withWash(kinds) {
  const wash = { kind: 'needs_wash', label: adminCopy.closetLaundry.needsWash }
  return [kinds[0], wash, ...kinds.slice(1)]
}

/** A piece's five answers: one press each, 44px tall on a phone. */
function AnswerButtons({ tile, occasion, busy, onAnswer }) {
  return (
    <div
      className={`outfit-row-answers ${ROW_ANSWER}`}
      role="group"
      aria-label={adminCopy.closetToday.answers.groupLabel(tile.name)}
    >
      {withWash(answerKinds(occasion)).map(({ kind, label }) => (
        <button
          key={kind}
          type="button"
          className={`${chipBtn} ${ROW_ANSWER_BTN}`}
          data-answer={kind}
          aria-label={`${label}, ${tile.name}`}
          disabled={busy}
          onClick={() => onAnswer(tile, kind)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

/** What the last answer did, with Undo while the row can still be deleted. */
function AnswerStatus({ last, busy, onUndo }) {
  const copy = adminCopy.closetToday.answers
  const textId = useId()
  // The card's own status region announces the text; this line is the sight
  // of it, and Undo is described by it.
  return (
    <p
      className={`outfit-row-answer-status ${ROW_STATUS_LINE}`}
      tabIndex={-1}
      data-answer-status
    >
      <span id={textId}>{last.text}</span>{' '}
      {(last.feedbackId || last.hamper) && (
        <button
          type="button"
          className={`link-button ${ROW_UNDO}`}
          data-undo
          aria-describedby={textId}
          disabled={busy}
          onClick={onUndo}
        >
          {copy.undo}
        </button>
      )}
    </p>
  )
}

/** The lead: the outfit board, the reason, and what to do with it. */
function OutfitCard({
  outfit,
  lockId,
  busy,
  wornState,
  saving,
  headingRef,
  onLock,
  onSave,
  onWore,
  onSaveLook,
  lookSaved,
  lookStatus,
  onChange,
  onSwap,
  onSwapSlot,
  onMatch,
  onNotThis,
  occasion,
  last,
  onAnswer,
  onUndo,
}) {
  const [asking, setAsking] = useState(false)
  const transient = outfit.garments.some((g) => g.transient)

  return (
    <>
      {/* One region, always mounted, so a screen reader hears each answer;
          the row's line is the sight of it. */}
      <p className="sr-only" role="status" data-answer-live>
        {wornState ? '' : (last?.text ?? '')}
      </p>
      <section
        className={`${closetCard} today-card ${TODAY_CARD}`}
        aria-labelledby="today-wear"
      >
        <p
          className={`today-kicker ${TODAY_KICKER}`}
          id="today-wear"
          tabIndex={-1}
          ref={headingRef}
        >
          {adminCopy.closetToday.wearThis}
        </p>
        {transient && !wornState && (
          <p className="m-0 text-[0.875rem] text-muted-foreground">
            {adminCopy.closetToday.answers.photoFirst}
          </p>
        )}
        <OutfitRows
          garments={outfit.garments}
          lockId={lockId}
          busy={busy}
          saving={saving}
          onLock={onLock}
          onSwap={onSwapSlot}
          onSave={onSave}
          answers={
            wornState || transient
              ? undefined
              : (tile) => (
                  <AnswerButtons
                    tile={tile}
                    occasion={occasion}
                    busy={busy}
                    onAnswer={onAnswer}
                  />
                )
          }
          inFor={
            wornState
              ? undefined
              : (tile) =>
                  last?.inFor && last.tileId === tile.id ? (
                    <span className={`outfit-row-in-for ${ROW_IN_FOR}`}>
                      {adminCopy.closetToday.answers.inFor(last.inFor)}
                    </span>
                  ) : null
          }
          status={
            wornState
              ? undefined
              : (tile) =>
                  last && last.tileId === tile.id ? (
                    <AnswerStatus last={last} busy={busy} onUndo={onUndo} />
                  ) : null
          }
        />
        {last &&
          !wornState &&
          !outfit.garments.some((g) => g.id === last.tileId) && (
            <AnswerStatus last={last} busy={busy} onUndo={onUndo} />
          )}
        <p className={`today-reason ${TODAY_REASON}`}>{outfitReason(outfit)}</p>
        {wornState ? (
          <p className={`today-worn ${TODAY_WORN}`}>
            <span>
              {wornState === 'this' ? 'Worn ✓' : 'Worn today: another outfit'}
            </span>
            <span aria-hidden="true"> · </span>
            <button type="button" className="link-button" onClick={onChange}>
              {adminCopy.closetToday.change}
            </button>
            <span aria-hidden="true"> · </span>
            {lookSaved ? (
              <span>{adminCopy.closetLooks.savedTo}</span>
            ) : (
              <button
                type="button"
                className="link-button"
                disabled={busy}
                onClick={onSaveLook}
              >
                {adminCopy.closetLooks.save}
              </button>
            )}
          </p>
        ) : (
          <div className={`today-acts ${TODAY_ACTS}`}>
            <button
              type="button"
              className={btn('primary')}
              disabled={busy || transient}
              onClick={onWore}
            >
              {adminCopy.closetToday.woreThis}
            </button>
            <button
              type="button"
              className={btn()}
              disabled={busy}
              onClick={onSwap}
            >
              {adminCopy.closetToday.swapPiece}
            </button>
            <button
              type="button"
              className={btn('ghost')}
              disabled={busy}
              onClick={onMatch}
            >
              {adminCopy.closetToday.matchThis}
            </button>
            <button
              type="button"
              className={btn('ghost')}
              aria-expanded={asking}
              disabled={busy}
              onClick={() => setAsking((open) => !open)}
            >
              {adminCopy.closetToday.notThis}
            </button>
            <button
              type="button"
              className={btn('ghost')}
              disabled={busy || transient || lookSaved}
              onClick={onSaveLook}
            >
              {lookSaved
                ? adminCopy.closetLooks.savedTo
                : adminCopy.closetLooks.save}
            </button>
          </div>
        )}

        {asking && !wornState && (
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label={adminCopy.closetToday.whyNotThis}
          >
            {NOT_THIS_REASONS.map((reason) => (
              <button
                key={reason.value}
                type="button"
                className={chipBtn}
                disabled={busy}
                onClick={() => {
                  setAsking(false)
                  onNotThis(reason.value)
                }}
              >
                {reason.label}
              </button>
            ))}
          </div>
        )}
      </section>
      {/* Always mounted, so the result is heard. */}
      <p
        className={lookStatus ? `m-0 ${ROW_STATUS_LINE}` : 'sr-only'}
        role="status"
        tabIndex={-1}
        data-look-status
      >
        {lookStatus && (
          <>
            <span>{lookStatus}</span>{' '}
            <Link to="/admin/closet/looks" className="underline">
              {adminCopy.closetLooks.seeLooks}
            </Link>
          </>
        )}
      </p>
    </>
  )
}

/** An alternative: the small board, the names on one line, the reason. */
function OutfitAlt({ outfit, busy, onWear }) {
  return (
    <li className={`${closetCard} today-alt ${TODAY_ALT}`}>
      <OutfitBoard garments={outfit.garments} />
      <p className={`today-alt-names ${TODAY_ALT_NAMES}`}>
        {outfit.garments.map((g) => g.name).join(' · ')}
      </p>
      <p className={`today-alt-reason ${TODAY_ALT_REASON}`}>
        {outfitReason(outfit)}
      </p>
      <button
        type="button"
        className={btn('plain', 'sm')}
        disabled={busy}
        onClick={onWear}
      >
        {adminCopy.closetToday.wearThisInstead}
      </button>
    </li>
  )
}

/**
 * Today, at /admin/closet/today and the Closet area's home: the weather,
 * the occasion chips, the outfit to wear with two alternatives, and the
 * footnote. The nightly job stores a plan per occasion chip, so a chip
 * reads its stored plan and only a missing one costs a model call.
 *
 * Swap and Wear this instead change the outfit here only; Build around,
 * Match this and Not this re-plan once. Wore this records the outfit with
 * how it was chosen (`source`).
 */
export default function AdminClosetToday() {
  const queryClient = useQueryClient()
  // The route's whole answer: {plan, planned_just_now, worn, defaults, occasions}.
  const [answer, setAnswer] = useState(null)
  const [lead, setLead] = useState(null)
  const [alternatives, setAlternatives] = useState([])
  const [choice, setChoice] = useState(null)
  const [worn, setWorn] = useState(null)
  const [changing, setChanging] = useState(false)
  const [busy, setBusy] = useState(false)
  // What the request in flight is doing, for the status line; '' when idle.
  const [pending, setPending] = useState('')
  const [error, setError] = useState(null)
  // Bumped by Retry to run the first load again.
  const [attempt, setAttempt] = useState(0)
  // The first load failed in a way another try can fix (not a lost session).
  const [retryable, setRetryable] = useState(false)
  const elapsed = useElapsed(!answer && !error)
  const [swapOpen, setSwapOpen] = useState(false)
  // Save this look (#836): the sheet, and the outfit it last saved.
  const [lookOpen, setLookOpen] = useState(false)
  const [lookSaved, setLookSaved] = useState(null)
  // The slot a piece's own Swap opened the sheet on; undefined for Swap a piece.
  const [swapSlot, setSwapSlot] = useState(undefined)
  const [matchOpen, setMatchOpen] = useState(false)
  // The photo Match this planned around, kept for Save as owned.
  const [photo, setPhoto] = useState(null)
  const [saving, setSaving] = useState(false)
  // What Try now said last, in one line; '' before it has run.
  const [tried, setTried] = useState('')
  // What the last answer did: {slot, tileId, text, feedbackId, inFor, lock}.
  const [last, setLast] = useState(null)
  // Bumped when a feedback row is added or deleted, so the never rules read again.
  const [rulesKey, setRulesKey] = useState(0)
  const busyRef = useRef(false)
  // Held across an answer's save and re-plan, so a second press cannot slip between them.
  const answeringRef = useRef(false)
  // The status of the last response, for 201 against 200.
  const statusRef = useRef(0)
  // Where focus goes once the next render lands: 'undo' or a slot's Not today.
  const focusAfter = useRef(null)
  const headingRef = useRef(null)
  // Set when a re-plan should move focus to the card once it lands.
  const focusCard = useRef(false)

  useEffect(() => {
    const target = focusAfter.current
    if (!target) return
    focusAfter.current = null
    const root = document.querySelector('.today')
    const found =
      target === 'undo'
        ? (root?.querySelector('[data-undo]') ??
          root?.querySelector('[data-answer-status]'))
        : root?.querySelector(
            `.outfit-row[data-slot="${target}"] [data-answer="not_today"]`,
          )
    found?.focus()
  }, [last])

  useEffect(() => {
    if (!focusCard.current || !lead) return
    focusCard.current = false
    headingRef.current?.focus()
  }, [lead])

  function take(body, matched = null) {
    const plan = body.plan
    setAnswer(body)
    setLead(plan?.lead ?? null)
    setAlternatives(
      (plan?.alternatives ?? []).map((outfit) => ({ ...outfit, alt: true })),
    )
    setPhoto(matched)
    setChoice({
      occasion: plan?.occasion ?? body.defaults.occasion,
      bike: plan?.bike ?? body.defaults.bike,
    })
    setWorn(body.worn)
    setLast(null)
  }

  /**
   * One call to the API; the body, or null with the error set. `label` is
   * what the status line says while it runs.
   */
  async function call(
    path,
    options,
    label = 'Planning…',
    words = errorMessage,
  ) {
    if (busyRef.current) return null
    busyRef.current = true
    setBusy(true)
    setPending(label)
    setError(null)
    try {
      const response = await apiFetch(path, options)
      statusRef.current = response.status
      if (response.status === 401 || response.status === 403) {
        setError(SESSION_ENDED)
        return null
      }
      if (!response.ok) {
        setError(await words(response))
        return null
      }
      if (response.status === 204) return {}
      return await response.json()
    } catch {
      setError(ACTION_ERROR)
      return null
    } finally {
      busyRef.current = false
      setBusy(false)
      setPending('')
    }
  }

  useEffect(() => {
    const unmounted = new AbortController()
    withDeadline(
      async (signal) => {
        const response = await apiFetch('/api/closet/today', { signal })
        if (response.status === 401 || response.status === 403)
          throw new Error(SESSION_ENDED)
        if (!response.ok) throw new Error(LOAD_ERROR)
        return response.json()
      },
      { signal: unmounted.signal },
    )
      .then((body) => take(body))
      .catch((failure) => {
        if (unmounted.signal.aborted) return
        const ended =
          !(failure instanceof WaitTimeout) && failure.message === SESSION_ENDED
        setRetryable(!ended)
        if (failure instanceof WaitTimeout) setError(PLANNING_TIMEOUT)
        else setError(ended ? SESSION_ENDED : LOAD_ERROR)
      })
    return () => unmounted.abort()
  }, [attempt])

  async function read(next) {
    const body = await call(todayPath(next))
    if (body) take(body)
  }

  /**
   * Try now: one model call for the waiting plan, then the stored plan is
   * read again and the outcome said in a line. A 409 means the nightly step
   * or a week plan holds the lock.
   */
  async function tryNow() {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setPending(adminCopy.closetToday.tryNowRunning)
    setError(null)
    setTried('')
    let refetch = false
    let moved = []
    try {
      const run = await runPlanQueue(
        answer.plan
          ? {
              day: answer.plan.day,
              occasion: answer.plan.occasion,
              bike: answer.plan.bike,
            }
          : null,
      )
      if (run.busy) setTried(adminCopy.closetToday.tryBusy)
      else if (run.status === 401 || run.status === 403) setError(SESSION_ENDED)
      else if (!run.ok) setError(ACTION_ERROR)
      else {
        refetch = true
        moved = run.moved
      }
    } catch {
      setError(ACTION_ERROR)
    } finally {
      busyRef.current = false
      setBusy(false)
      setPending('')
    }
    if (!refetch) return
    const body = await call(todayPath(choice))
    if (!body) return
    take(body)
    const copy = adminCopy.closetToday
    // A failed plan says so in its own line; nothing more is said here.
    if (body.queue_state === 'none' && body.plan?.lead)
      setTried(
        copy.tryRanked + movedSuffix(moved, answer.plan?.day ?? body.plan.day),
      )
    else if (body.queue_state === 'waiting' || body.queue_state === 'running')
      setTried(
        body.queue_note
          ? copy.tryStillWaiting(body.queue_note)
          : copy.tryStillWaitingBare,
      )
  }

  async function replan(extra) {
    const body = await call('/api/closet/plan', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ ...choice, ...extra }),
    })
    if (body) take(body)
    return body
  }

  function changeChoice(next) {
    const occasion = next.occasion ?? choice.occasion // the pressed chip stays
    const bike = Boolean(next.bike)
    if (occasion === choice.occasion && bike === choice.bike) return
    setLast(null)
    read({ occasion, bike })
  }

  function lock(tile) {
    // A second press unlocks: the day's stored plan again.
    if (answer.plan?.lock === tile.id) read(choice)
    else replan({ lock: tile.id })
  }

  /**
   * One answer on a piece: save it, then plan again. The lock stays unless
   * the answer is on the locked piece. A failed save changes nothing; a
   * failed re-plan keeps Undo, since the row was saved.
   */
  async function answerPiece(tile, kind) {
    if (busyRef.current || answeringRef.current) return
    answeringRef.current = true
    try {
      const copy = adminCopy.closetToday.answers
      // The outfit on screen: a Wear this instead or a Swap is not in the stored plan.
      const before = answer.plan && { ...answer.plan, lead }
      const lock = before?.lock ?? null
      // Needs wash is a hamper write, not a feedback row: its 409 is the
      // route's own words, and there is no rule to list or delete.
      const wash = kind === 'needs_wash'
      // A locked piece can already be in the hamper: Undo must not clear a
      // flag that was there before this tap.
      // Hold the same lock the other actions check while that read is in
      // flight (#940); call() takes it again straight after, with no await
      // between, so no other action can slip in.
      let already = false
      if (wash) {
        busyRef.current = true
        setBusy(true)
        try {
          already = await inHamperNow(tile.id)
        } finally {
          busyRef.current = false
          setBusy(false)
        }
      }
      // Already in the wash (stamped or derived): no write, or the piece would
      // gain a stamp the owner never chose and Undo would leave it there.
      const saved = already
        ? {}
        : wash
          ? await call(
              `/api/closet/garments/${tile.id}/hamper`,
              { method: 'POST' },
              copy.saving,
              laundryRefusal,
            )
          : await call(
              '/api/closet/feedback',
              {
                method: 'POST',
                headers: JSON_HEADERS,
                body: JSON.stringify(
                  feedbackBody(tile.id, kind, choice.occasion),
                ),
              },
              copy.saving,
            )
      if (!saved) return
      // A wash changes the hamper; a feedback row changes temperature_flags.
      if (!already) await refreshGarments(queryClient)
      const existed = !wash && statusRef.current === 200
      if (!existed && !wash) setRulesKey((n) => n + 1)
      const feedbackId = existed || wash ? null : saved.id
      const next = await replan(lock && lock !== tile.id ? { lock } : {})
      if (!next) {
        setLast({
          slot: tile.slot,
          tileId: tile.id,
          name: tile.name,
          oldId: tile.id,
          text: copy.replanFailed,
          feedbackId,
          hamper: wash,
          already,
          lock,
        })
        focusAfter.current = 'undo'
        return
      }
      const info = describeChange(before, next.plan, {
        kind,
        slot: tile.slot,
        oldName: tile.name,
        occasion: choice.occasion,
        existed,
      })
      const now = newPiece(before, next.plan, tile.slot)
      setLast({
        slot: tile.slot,
        tileId: now?.id ?? null,
        name: tile.name,
        oldId: tile.id,
        text: info.text,
        feedbackId,
        inFor: now ? tile.name : null,
        hamper: wash,
        already,
        lock,
      })
      focusAfter.current = 'undo'
    } finally {
      answeringRef.current = false
    }
  }

  /** Undo: delete the row, plan again, say the piece is back. */
  async function undoAnswer() {
    if (
      busyRef.current ||
      answeringRef.current ||
      !(last?.feedbackId || last?.hamper)
    )
      return
    answeringRef.current = true
    try {
      const copy = adminCopy.closetToday.answers
      const done = last
      // A piece that was in the hamper before the tap stays there: Undo only
      // plans again.
      const gone = done.already
        ? {}
        : done.hamper
          ? await call(
              `/api/closet/garments/${done.oldId}/hamper`,
              { method: 'DELETE' },
              copy.undoing,
              laundryRefusal,
            )
          : await call(
              `/api/closet/feedback/${done.feedbackId}`,
              { method: 'DELETE' },
              copy.undoing,
            )
      // A 404 means the rule is already gone: the same end as a delete.
      if (!gone) {
        if (statusRef.current !== 404) return
        setError(null)
      }
      if (gone && !done.already) await refreshGarments(queryClient)
      setRulesKey((n) => n + 1)
      const before = answer.plan && { ...answer.plan, lead }
      const next = await replan(done.lock ? { lock: done.lock } : {})
      if (!next) {
        setLast({
          slot: done.slot,
          tileId: done.tileId,
          name: done.name,
          oldId: done.oldId,
          text: copy.undoneReplanFailed,
          feedbackId: null,
          lock: done.lock,
        })
        focusAfter.current = done.slot
        return
      }
      const { name } = done
      setLast({
        slot: done.slot,
        tileId:
          next.plan?.lead?.garments.find(
            (g) => g.slot === done.slot && g.id === done.oldId,
          )?.id ?? null,
        name,
        oldId: done.oldId,
        text: undoText(before, next.plan, done.slot, done.oldId, name),
        feedbackId: null,
        lock: done.lock,
      })
      focusAfter.current = done.slot
    } finally {
      answeringRef.current = false
    }
  }

  async function matchGarment(garment) {
    setMatchOpen(false)
    focusCard.current = true
    if (!(await replan({ lock: garment.id }))) focusCard.current = false
  }

  async function matchPhoto(file) {
    setMatchOpen(false)
    const form = new FormData()
    form.append('photo', file)
    form.append('occasion', choice.occasion)
    form.append('bike', String(choice.bike))
    const body = await call('/api/closet/match', { method: 'POST', body: form })
    if (body) take(body, file)
  }

  async function saveOwned() {
    if (!photo || !answer.plan?.match) return
    setSaving(true)
    const form = new FormData()
    form.append('photo', photo)
    form.append('attributes', JSON.stringify(answer.plan.match))
    const garment = await call(
      '/api/closet/garments/from-match',
      { method: 'POST', body: form },
      'Saving…',
    )
    if (garment) await refreshGarments(queryClient)
    setSaving(false)
    if (!garment) return
    const owned = (outfit) => ({
      ...outfit,
      garments: outfit.garments.map((g) =>
        g.transient
          ? {
              ...g,
              id: garment.id,
              name: garment.name ?? g.name,
              image: garment.image,
              transient: false,
              qualifier: 'not worn yet',
            }
          : g,
      ),
    })
    setLead((current) => current && owned(current))
    setAlternatives((current) => current.map(owned))
    setPhoto(null)
  }

  async function wore() {
    const body = await call(
      '/api/closet/wore',
      {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({
          occasion: choice.occasion,
          bike: choice.bike,
          source: sourceOf(answer.plan, lead),
          garments: woreGarments(lead),
        }),
      },
      'Recording…',
    )
    if (!body) return
    await refreshGarments(queryClient)
    setWorn(body.worn)
    setChanging(false)
  }

  function wearInstead(index) {
    const chosen = alternatives[index]
    setAlternatives(alternatives.map((alt, i) => (i === index ? lead : alt)))
    setLead(chosen)
    setChanging(true)
    setLast(null)
  }

  function swapped(tile) {
    setSwapOpen(false)
    setLead((current) => ({ ...swapTile(current, tile), swapped: true }))
    setChanging(true)
    setLast(null)
  }

  /**
   * Not this turns down what is on screen -- a swapped piece or an
   * alternative worn instead included -- and keeps a Build around lock. An
   * unsaved photo piece has no garment to decline, so that outfit leaves
   * `declined` out and the route turns down the stored lead.
   */
  function notThis(reason) {
    const extra = { not_this: reason }
    if (!lead.garments.some((g) => g.transient))
      extra.declined = woreGarments(lead)
    if (answer.plan?.lock) extra.lock = answer.plan.lock
    replan(extra)
  }

  const plan = answer?.plan ?? null
  const queueLine =
    answer?.queue_state === 'waiting' || answer?.queue_state === 'running'
      ? adminCopy.closetToday.queueWaiting
      : answer?.queue_state === 'failed'
        ? answer.queue_note
          ? adminCopy.closetToday.queueFailedWhy(answer.queue_note)
          : adminCopy.closetToday.queueFailed
        : null
  let wornState = null
  if (worn && !changing && lead)
    wornState = sameOutfit(worn, lead) ? 'this' : 'other'
  // The outfit Save this look keeps: what was worn when that is another
  // outfit (its pieces come from what the page holds), else the lead.
  const lookTiles =
    wornState === 'other'
      ? knownTiles(worn.garments, [
          lead.garments,
          ...alternatives.map((outfit) => outfit.garments),
        ])
      : (lead?.garments ?? [])
  const lookKey = lookTiles
    .map((g) => `${g.slot}:${g.id}`)
    .sort()
    .join('|')
  const words = plan ? plannedWords(plan, answer.planned_just_now) : null
  const description = plan
    ? [longDate(plan.day), words].filter(Boolean).join(' · ')
    : null

  return (
    <section className={`today ${TODAY}`}>
      <AdminPageHeader
        title={adminCopy.closetToday.title}
        description={description}
      />

      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {retryable && !answer && error && (
        <button
          type="button"
          className={btn()}
          onClick={() => {
            setError(null)
            setRetryable(false)
            setAttempt((n) => n + 1)
          }}
        >
          {adminCopy.closetToday.retry}
        </button>
      )}
      {!answer && !error && (
        <p className="muted">
          <span role="status">
            {elapsed < SLOW_LOAD_AFTER_S ? 'Loading…' : WAKING_OR_PLANNING}
          </span>
          {/* The counter ticks every second: outside the live region. */}
          {elapsed >= SLOW_LOAD_AFTER_S && <span> · {elapsed} s</span>}
        </p>
      )}
      {!answer && !error && elapsed >= STILL_PLANNING_AFTER_S && (
        <p className="muted" role="status">
          {STILL_PLANNING}
        </p>
      )}
      <p className={`muted today-status ${TODAY_STATUS}`} role="status">
        {pending}
      </p>

      {answer && (
        <>
          {plan?.weather && <WeatherStrip weather={plan.weather} />}

          <FilterChips
            groups={[
              {
                key: 'occasion',
                label: 'Occasion',
                options: answer.occasions.map((value) => ({
                  value,
                  label: OCCASION_LABELS[value] ?? value,
                  count: null,
                })),
              },
            ]}
            toggles={[
              {
                key: 'bike',
                label: 'Bike',
                count: null,
                className: 'chip-modifier',
              },
            ]}
            togglesLabel="Getting there"
            labelled
            value={choice}
            onChange={changeChoice}
            disabled={busy}
          />

          {lead ? (
            <OutfitCard
              outfit={lead}
              lockId={plan?.lock}
              busy={busy}
              wornState={wornState}
              saving={saving}
              headingRef={headingRef}
              onLock={lock}
              onSave={saveOwned}
              onWore={wore}
              onSaveLook={() => setLookOpen(true)}
              lookSaved={lookSaved?.key === lookKey}
              lookStatus={
                lookSaved?.key === lookKey
                  ? adminCopy.closetLooks.saved(lookSaved.name)
                  : null
              }
              onChange={() => setChanging(true)}
              onSwap={() => {
                setSwapSlot(undefined)
                setSwapOpen(true)
              }}
              onSwapSlot={(slot) => {
                setSwapSlot(slot)
                setSwapOpen(true)
              }}
              onMatch={() => setMatchOpen(true)}
              onNotThis={notThis}
              occasion={choice.occasion}
              last={last}
              onAnswer={answerPiece}
              onUndo={undoAnswer}
            />
          ) : (
            <section className={`${closetCard} today-card ${TODAY_CARD}`}>
              <p className={`today-kicker ${TODAY_KICKER}`}>
                {adminCopy.closetToday.wearThis}
              </p>
              <p className={`today-reason ${TODAY_REASON}`}>
                {plan?.model_note ?? 'Nothing is planned for today yet.'}
              </p>
            </section>
          )}

          {lead && (
            <NeverRules occasion={choice.occasion} refreshKey={rulesKey} />
          )}

          {lead && alternatives.length > 0 && (
            <ul
              className={`today-alts ${TODAY_ALTS}`}
              aria-label={adminCopy.closetToday.alternatives}
            >
              {alternatives.map((outfit, index) => (
                <OutfitAlt
                  key={`${index}-${outfit.garments.map((g) => g.id).join('-')}`}
                  outfit={outfit}
                  busy={busy}
                  onWear={() => wearInstead(index)}
                />
              ))}
            </ul>
          )}

          {lead && <FunnelPanel plan={plan} />}

          {plan && (
            <footer className={`today-footnote ${TODAY_FOOTNOTE}`}>
              <p>{footnoteLine(plan, answer.planned_just_now)}</p>
              {[
                ...relaxedLines(plan),
                ...shortLines(plan),
                sharedTopLine(plan),
                photosLine(plan),
              ]
                .filter(Boolean)
                .map((line) => (
                  <p key={line}>{line}</p>
                ))}
              {lead && plan.model_note && <p>Model: {plan.model_note}</p>}
              {queueLine && <p>{queueLine}</p>}
              {answer.queue_state === 'waiting' && (
                <button
                  type="button"
                  className={btn('ghost', 'sm')}
                  disabled={busy}
                  onClick={tryNow}
                >
                  {adminCopy.closetToday.tryNow}
                </button>
              )}
              {tried && <p aria-live="polite">{tried}</p>}
            </footer>
          )}

          <SwapSheet
            open={swapOpen}
            outfit={lead}
            occasion={choice.occasion}
            bike={choice.bike}
            slot={swapSlot}
            onClose={() => setSwapOpen(false)}
            onChoose={swapped}
          />
          {lead && (
            <SaveLookSheet
              open={lookOpen}
              tiles={lookTiles}
              entry={
                wornState === 'other'
                  ? { occasion: worn.occasion, bike: worn.bike }
                  : choice
              }
              onClose={() => setLookOpen(false)}
              onSaved={(look) => {
                setLookOpen(false)
                setLookSaved({ key: lookKey, name: look.name })
                // The opener is disabled or replaced now, so the status line
                // takes the focus and says what happened.
                setTimeout(
                  () => document.querySelector('[data-look-status]')?.focus(),
                  0,
                )
              }}
            />
          )}
          <MatchSheet
            open={matchOpen}
            onClose={() => setMatchOpen(false)}
            onGarment={matchGarment}
            onPhoto={matchPhoto}
          />
        </>
      )}
    </section>
  )
}
