import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { adminCopy } from '../../../content/adminCopy.js'
import {
  ACTION_ERROR,
  LOAD_ERROR,
  PLANNING_TIMEOUT,
  SESSION_ENDED,
} from '../../../content/status.js'
import { apiFetch, errorMessage } from '../../../lib/api.js'
import { laundryRefusal, refreshGarments } from '../../../lib/closetLaundry.js'
import { knownTiles } from '../../../lib/closetLooks.js'
import { movedSuffix } from '../../../lib/closetWeekEdit.js'
import { useElapsed } from '../../../lib/useElapsed.js'
import { WaitTimeout, withDeadline } from '../../../lib/waits.js'
import {
  describeChange,
  feedbackBody,
  newPiece,
  undoText,
} from '../../../lib/closetFeedback.js'
import {
  longDate,
  plannedWords,
  runPlanQueue,
  sameOutfit,
  swapTile,
  woreGarments,
} from '../../../lib/closet.js'
import { JSON_HEADERS, inHamperNow, sourceOf, todayPath } from './todayLib.js'

export function useClosetToday() {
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

  return {
    answer,
    lead,
    alternatives,
    choice,
    worn,
    busy,
    pending,
    error,
    retryable,
    elapsed,
    swapOpen,
    lookOpen,
    lookSaved,
    swapSlot,
    matchOpen,
    saving,
    tried,
    last,
    rulesKey,
    headingRef,
    plan,
    queueLine,
    wornState,
    lookTiles,
    lookKey,
    description,
    changeChoice,
    lock,
    tryNow,
    answerPiece,
    undoAnswer,
    matchGarment,
    matchPhoto,
    saveOwned,
    wore,
    wearInstead,
    swapped,
    notThis,
    setError,
    setRetryable,
    setAttempt,
    setChanging,
    setLookOpen,
    setSwapSlot,
    setSwapOpen,
    setMatchOpen,
    setLookSaved,
  }
}
