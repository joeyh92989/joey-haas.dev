import { useEffect, useId, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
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
import {
  addDays,
  honestyLines,
  loadWeek,
  weekPieces,
  weekTitle,
  lockedInWashLine,
} from '../lib/closetWeek.js'
import {
  editable,
  pieceCount,
  pinDay,
  planBanner,
  planDays,
  redoRuns,
  redoTargets,
  putOverride,
  runQueue,
  setOverride,
  statusText,
  swapPiece,
  answerPiece,
  undoAnswer,
  weekChanges,
} from '../lib/closetWeekEdit.js'
import { loadHamperIds, refreshGarments } from '../lib/closetLaundry.js'
import { whatIfSearch, whatIfStartDay } from '../lib/closetWhatIf.js'
import { WEEKDAY_DAY, WEEKDAY_LONG } from '../lib/formatDate.js'

const copy = adminCopy.closetWeek
const edit = copy.edit
const slotWords = adminCopy.closetToday.answers.slotWords

const dayName = (iso) => WEEKDAY_LONG.format(new Date(iso))
/** The server's refusal in its own words, else ours. */
const detailOf = (res, fallback = null) =>
  typeof res.body?.detail === 'string' ? res.body.detail : fallback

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

/**
 * Closet → Week (#562): the seven days holding `?day=` (this week when left
 * out), read from `GET /api/closet/week`, which plans and stores nothing.
 * "Today" is the server's, never the browser's. One day is open at a time,
 * and Tomorrow opens tomorrow's row, or loads next week on a Saturday.
 */
function WeekLedger({ focusWhatIf = false }) {
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const dayParam = params.get('day')
  const [week, setWeek] = useState(null)
  const [status, setStatus] = useState('loading')
  const [open, setOpen] = useState(null)
  const [note, setNote] = useState(null)
  const [alert, setAlert] = useState(null)
  const [attempt, setAttempt] = useState(0)
  // The row whose button takes focus once it is on screen.
  const [focusDay, setFocusDay] = useState(null)
  const held = useRef(null)
  const loadedAttempt = useRef(-1)
  // The day that stays open when the week is read again after Wore this.
  const keepOpen = useRef(null)
  // Set by Wore this: a failed read after it says the wear was recorded.
  const afterWore = useRef(false)
  // Days whose wear was recorded here: Wore this stays off whether the day is
  // open or shut, and whether or not the week reads again.
  const [wored, setWored] = useState({})
  const buttons = useRef({})
  const panelId = useId()
  // Editing (#563): one write at a time, the line under the acted-on day,
  // what changed (day -> slot -> the piece that left), the days the follow-on
  // check moved (day -> the day that moved it), the days being planned again,
  // and the text the page's one live region announces.
  const busyRef = useRef(false)
  const [busy, setBusy] = useState(false)
  const [last, setLast] = useState(null)
  const [changes, setChanges] = useState({})
  const [moves, setMoves] = useState({})
  // Ids in the hamper, read only when a day was built around a piece.
  const [hamperIds, setHamperIds] = useState(() => new Set())
  const [pending, setPending] = useState([])
  const [announce, setAnnounce] = useState('')
  const [reloadable, setReloadable] = useState(false)
  // The week loop's line, and "Asking the model…" while a call is out.
  const [loopLine, setLoopLine] = useState(null)
  const [asking, setAsking] = useState(false)
  const focusLast = useRef(false)
  const focusLoop = useRef(false)
  const loopRef = useRef(null)
  // Redo the week's box is drawn between the header and the ledger.
  const [confirmSlot, setConfirmSlot] = useState(null)
  // Leaving the page, or reading another week, stops a running loop.
  const controller = useRef(new AbortController())
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    controller.current = new AbortController()
    const stop = controller.current
    return () => {
      alive.current = false
      stop.abort()
    }
  }, [dayParam])

  useEffect(() => {
    const shown = held.current
    const want = dayParam ?? shown?.today
    // A day already on screen opens in place; only another week is read.
    if (
      shown &&
      loadedAttempt.current === attempt &&
      shown.days.some((entry) => entry.day === want)
    ) {
      setOpen(want)
      setStatus('ok')
      return undefined
    }
    loadedAttempt.current = attempt
    const controller = new AbortController()
    setStatus('loading')
    loadWeek(dayParam, { signal: controller.signal })
      .then(({ ok, status: code, body }) => {
        if (code === 401 || code === 403) {
          setStatus('ended')
        } else if (code === 422 && dayParam) {
          // Out of the server's window: back to this week, with a line.
          setNote(copy.outOfRange)
          setParams({}, { replace: true })
        } else if (!ok) {
          if (held.current) {
            setAlert(afterWore.current ? copy.woreReadFailed : copy.moveFailed)
            afterWore.current = false
            setStatus('ok')
          } else setStatus('error')
        } else {
          held.current = body
          afterWore.current = false
          setWeek(body)
          setAlert(null)
          const days = body.days.map((entry) => entry.day)
          const keep = keepOpen.current
          keepOpen.current = null
          setOpen(
            keep && days.includes(keep)
              ? keep
              : dayParam && days.includes(dayParam)
                ? dayParam
                : days.includes(body.today)
                  ? body.today
                  : null,
          )
          setStatus('ok')
        }
      })
      .catch((error) => {
        if (error?.name === 'AbortError') return
        if (held.current) {
          setAlert(afterWore.current ? copy.woreReadFailed : copy.moveFailed)
          afterWore.current = false
          setStatus('ok')
        } else setStatus('error')
      })
    return () => controller.abort()
  }, [dayParam, attempt, setParams])

  // A day built around a piece is not marked stale when the piece goes in the
  // hamper, so the hamper is read to say so. The read is keyed on the set of
  // locked ids, so a pin, an answer or a swap that leaves it alone reads nothing.
  const lockKey = [
    ...new Set(
      (week?.days ?? [])
        .map((entry) => entry.plan?.lock)
        .filter(Boolean)
        .map(String),
    ),
  ]
    .sort()
    .join(',')
  useEffect(() => {
    if (!lockKey) return undefined
    const controller = new AbortController()
    loadHamperIds(queryClient).then((ids) => {
      if (!controller.signal.aborted) setHamperIds(ids)
    })
    return () => controller.abort()
  }, [lockKey, queryClient])

  // Back from What-if: focus its button once the ledger has drawn it.
  const focusBack = useRef(focusWhatIf)
  useEffect(() => {
    if (!week || !focusBack.current) return
    focusBack.current = false
    document.querySelector('[data-week-whatif]')?.focus()
  }, [week])

  useEffect(() => {
    if (!focusDay) return
    const button = buttons.current[focusDay]
    if (!button) return
    button.focus()
    button.scrollIntoView?.({ block: 'nearest' })
    setFocusDay(null)
  }, [focusDay, week])

  useEffect(() => {
    if (!last || !focusLast.current) return
    focusLast.current = false
    const target =
      document.querySelector(`[data-week-undo="${last.day}"]`) ??
      document.querySelector(`[data-week-status="${last.day}"]`)
    target?.focus()
  }, [last])

  useEffect(() => {
    if (!loopLine || !focusLoop.current) return
    focusLoop.current = false
    loopRef.current?.focus()
  }, [loopLine])

  const days = week?.days ?? []

  /** Wore this recorded: read the week again, with the same day open. */
  function reload() {
    keepOpen.current = open
    afterWore.current = true
    setAlert(null)
    setAttempt((n) => n + 1)
  }

  function tomorrow() {
    const day = addDays(week.today, 1)
    setFocusDay(day)
    setAlert(null)
    setNote(null)
    // Reopen it when the user collapsed it and ?day= already names it.
    if (days.some((entry) => entry.day === day)) setOpen(day)
    setParams({ day })
  }

  /** Run one write at a time; the page's controls are disabled meanwhile. */
  async function guarded(work) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setAlert(null)
    setReloadable(false)
    try {
      await work(controller.current.signal)
    } catch (error) {
      // Leaving the page or reading another week aborts a write mid-flight:
      // that is the page going away, not a failure.
      if (error?.name !== 'AbortError') throw error
    } finally {
      busyRef.current = false
      if (alive.current) setBusy(false)
    }
  }

  function refuse(res) {
    setAlert(detailOf(res, edit.writeFailed))
  }

  /** The one source of truth: read the week again after a write. */
  async function readAgain(signal) {
    let read
    try {
      read = await loadWeek(dayParam, { signal })
    } catch (error) {
      if (error?.name === 'AbortError' || signal?.aborted) return null
      read = { ok: false }
    }
    if (signal?.aborted || !alive.current) return null
    if (!read.ok) {
      setAlert(edit.savedReadFailed)
      setReloadable(true)
      return null
    }
    held.current = read.body
    setWeek(read.body)
    return read.body
  }

  /** The line under the acted-on day, and what it changed. */
  function show({ day, text, undo = null, diff = null, moved = [], refused }) {
    setChanges(diff?.changed ?? {})
    setMoves(Object.fromEntries(moved.map((moved_) => [moved_, day])))
    setLast({ day, text, undo, refused: Boolean(refused) })
    setAnnounce(text)
    focusLast.current = true
  }

  const context = () => ({ today: held.current.today })
  const entryOf = (body, day) => body.days.find((item) => item.day === day)

  const onPin = (entry) =>
    guarded(async (signal) => {
      const pinned = entry.state !== 'pinned'
      const res = await pinDay(entry.day, pinned, { signal })
      if (signal.aborted) return undefined
      if (!res.ok) return refuse(res)
      if (!(await readAgain(signal))) return undefined
      show({
        day: entry.day,
        text: statusText(
          'pin',
          {
            day: entry.day,
            pinned,
            swapped: Boolean(entry.plan?.lead?.swapped),
          },
          context(),
        ),
        undo: { kind: 'pin', pinned: !pinned },
      })
      return undefined
    })

  /** An occasion or Bike press, or Back to the usual (`field` null). */
  const onOverride = (entry, field, value) =>
    guarded(async (signal) => {
      const before = held.current
      const old = entry.override
        ? {
            occasion: entry.override.occasion ?? null,
            bike: entry.override.bike ?? null,
          }
        : null
      const put = field
        ? await setOverride(entry.day, entry, field, value, { signal })
        : await putOverride(
            entry.day,
            { occasion: null, bike: null },
            { signal },
          )
      if (signal.aborted) return undefined
      if (!put.ok) return refuse(put)
      // DELETE has no body: it unpins when the day's effective row changes.
      const pinned = entry.state === 'pinned'
      const unpinned =
        put.body?.unpinned ??
        (pinned &&
          (entry.occasion !== entry.usual.occasion ||
            entry.bike !== entry.usual.bike))
      // The day's effective row moves when the occasion or Bike changes (and
      // Back to the usual goes to the weekly pattern).
      const next = {
        occasion:
          field === 'occasion'
            ? value
            : field === null
              ? entry.usual.occasion
              : entry.occasion,
        bike:
          field === 'bike'
            ? value
            : field === null
              ? entry.usual.bike
              : entry.bike,
      }
      const rekeyed =
        next.occasion !== entry.occasion || next.bike !== entry.bike
      const plan = await planDays(entry.day, 1, 'fill', { signal, rekeyed })
      if (signal.aborted) return undefined
      const moved = plan.ok ? (plan.body.moved ?? []) : []
      const after = await readAgain(signal)
      if (!after) return undefined
      const now = entryOf(after, entry.day)
      const diff = weekChanges(before, after)
      const undo = { kind: 'override', old, repin: Boolean(unpinned), moved }
      show({
        day: entry.day,
        text: plan.ok
          ? statusText(
              'override',
              {
                day: entry.day,
                occasion: now.occasion,
                bike: now.bike,
                usual: now.usual,
                back: !now.override,
                pieces: pieceCount(diff.changed[entry.day]),
                unpinned,
                moved,
              },
              context(),
            )
          : statusText(
              'answer',
              { day: entry.day, replanFailed: true, error: detailOf(plan) },
              context(),
            ),
        undo,
        diff,
        moved,
      })
      return undefined
    })

  const onSwap = (entry, slot, tile) =>
    guarded(async (signal) => {
      const before = held.current
      const was = entry.plan.lead.garments.find((piece) => piece.slot === slot)
      const res = await swapPiece(entry.day, slot, tile.id, { signal })
      if (signal.aborted) return undefined
      if (!res.ok) return refuse(res)
      const moved = res.body?.moved ?? []
      const after = await readAgain(signal)
      if (!after) return undefined
      const wasPinned = entry.state === 'pinned'
      show({
        day: entry.day,
        text: statusText(
          'swap',
          {
            day: entry.day,
            word: slotWords[slot] ?? slot,
            newName: tile.name,
            oldName: was.name,
            wasPinned,
            moved,
          },
          context(),
        ),
        undo: {
          kind: 'swap',
          slot,
          oldId: was.id,
          wasPinned,
          moved,
          // A swap off the Build-around piece cleared the lock, and a swap
          // back does not set it again (a Today-only choice).
          lockCleared:
            String(entry.plan.lock) === String(was.id) && tile.id !== was.id,
        },
        diff: weekChanges(before, after),
        moved,
      })
      return undefined
    })

  /** An answer: the feedback row, the unpin when pinned, then a re-plan. */
  const onAnswer = (entry, tile, kind) =>
    guarded(async (signal) => {
      const before = held.current
      const saved = await answerPiece(
        entry.day,
        tile.id,
        kind,
        entry.occasion,
        { signal },
      )
      // The answer changes temperature_flags on the garments read.
      if (saved.ok) await refreshGarments(queryClient)
      if (signal.aborted) return undefined
      if (!saved.ok) return refuse(saved)
      const existed = saved.status === 200
      const feedbackId = existed ? null : saved.body.id
      const wasPinned = entry.state === 'pinned'
      let failed = false
      let error = null
      let moved = []
      if (wasPinned) {
        const off = await pinDay(entry.day, false, { signal })
        if (signal.aborted) return undefined
        if (!off.ok) {
          failed = true
          error = detailOf(off)
        }
      }
      if (!failed) {
        const plan = await planDays(entry.day, 1, 'replace', { signal })
        if (signal.aborted) return undefined
        if (plan.ok) moved = plan.body.moved ?? []
        else {
          failed = true
          error = detailOf(plan)
        }
      }
      const after = await readAgain(signal)
      if (!after) return undefined
      const undo = feedbackId
        ? { kind: 'answer', feedbackId, wasPinned, moved }
        : null
      if (failed) {
        show({
          day: entry.day,
          text: statusText(
            'answer',
            { day: entry.day, replanFailed: true, error },
            context(),
          ),
          undo,
        })
        return undefined
      }
      const now = entryOf(after, entry.day)
      const newlyStale = after.days
        .filter((item) => {
          const old = entryOf(before, item.day)
          return (
            item.day !== entry.day &&
            kind === 'never_for_occasion' &&
            item.occasion === entry.occasion &&
            item.stale === 'turned_down' &&
            old?.stale !== 'turned_down'
          )
        })
        .map((item) => item.day)
      show({
        day: entry.day,
        text: statusText(
          'answer',
          {
            day: entry.day,
            kind,
            occasion: entry.occasion,
            word: slotWords[tile.slot] ?? tile.slot,
            oldName: tile.name,
            existed,
            gone: !(now.plan?.lead?.garments ?? []).some(
              (piece) => piece.slot === tile.slot,
            ),
            unpinned: wasPinned,
            stale: newlyStale,
            moved,
          },
          context(),
        ),
        undo,
        diff: weekChanges(before, after),
        moved,
      })
      return undefined
    })

  /** Undo the last write through the same routes. */
  const onUndo = () =>
    guarded(async (signal) => {
      const done = last?.undo
      if (!done) return undefined
      const day = last.day
      const before = held.current
      let replanFailed = false
      let pinFailed = false
      // A pin set back that did not take: the undo happened, the pin did not.
      const repin = async (pinned) => {
        const res = await pinDay(day, pinned, { signal })
        if (!signal.aborted && !res.ok) pinFailed = true
      }
      if (done.kind === 'pin') {
        const res = await pinDay(day, done.pinned, { signal })
        if (signal.aborted) return undefined
        if (!res.ok) return refuse(res)
      } else if (done.kind === 'override') {
        const res = await putOverride(day, done.old ?? {}, { signal })
        if (signal.aborted) return undefined
        if (!res.ok) return refuse(res)
        if (done.repin) await repin(true)
      } else if (done.kind === 'swap') {
        const res = await swapPiece(day, done.slot, done.oldId, { signal })
        if (signal.aborted) return undefined
        if (!res.ok) return refuse(res)
        if (!done.wasPinned) await repin(false)
      } else if (done.kind === 'answer') {
        const gone = await undoAnswer(done.feedbackId, { signal })
        if (gone.ok) await refreshGarments(queryClient)
        if (signal.aborted) return undefined
        // A 404 means the rule is already gone: the same end.
        if (!gone.ok && gone.status !== 404) return refuse(gone)
        const plan = await planDays(day, 1, 'replace', { signal })
        replanFailed = !plan.ok
      }
      if (signal.aborted) return undefined
      const after = await readAgain(signal)
      if (!after) return undefined
      show({
        day,
        text: statusText(
          'undo',
          {
            day,
            kind: done.kind,
            moved: done.moved,
            replanFailed,
            wasPinned: done.wasPinned,
            lockCleared: done.lockCleared,
            pinFailed,
          },
          context(),
        ),
        diff: weekChanges(before, after),
        refused: pinFailed,
      })
      return undefined
    })

  /** Redo this day and Plan this day: queue it, then one Try now. */
  const onRun = (entry, kind) =>
    guarded(async (signal) => {
      const mode = kind === 'redo' ? 'redo' : 'fill'
      const running = statusText(
        kind === 'redo' ? 'redoRunning' : 'planning',
        { day: entry.day },
        context(),
      )
      setPending([entry.day])
      setChanges({})
      setMoves({})
      setLast({ day: entry.day, text: running, undo: null, refused: false })
      setAnnounce(running)
      try {
        const before = held.current
        const res = await planDays(entry.day, 1, mode, { signal })
        if (signal.aborted) return undefined
        if (!res.ok) {
          setLast(null)
          return refuse(res)
        }
        let queue = null
        if ((res.body.queued ?? []).includes(entry.day)) {
          setAsking(true)
          queue = await runQueue([entry.day], before.days, before.plan_budget, {
            signal,
            weekDay: dayParam,
            onStep: ({ week: stepped }) => {
              held.current = stepped
              setWeek(stepped)
            },
          })
        }
        if (alive.current) setAsking(false)
        if (signal.aborted || !alive.current) return undefined
        const after = queue?.week ?? (await readAgain(signal))
        if (!after) return undefined
        if (queue?.week) {
          held.current = after
          setWeek(after)
        }
        const diff = weekChanges(before, after)
        const moved = [...(res.body.moved ?? []), ...(queue?.moved ?? [])]
        show({
          day: entry.day,
          text: statusText(
            kind,
            {
              day: entry.day,
              queue,
              pieces: pieceCount(diff.changed[entry.day]),
              moved,
            },
            context(),
          ),
          diff,
          moved,
          refused: queue?.stoppedBy === 'outage',
        })
        return undefined
      } finally {
        if (alive.current) {
          setPending([])
          setAsking(false)
        }
      }
    })

  /** The model's turn for the days a plan call queued, with progress. */
  async function askModel(queued, signal, { total, onProgress }) {
    const start = held.current
    setAsking(true)
    let done = 0
    const queue = await runQueue(queued, start.days, start.plan_budget, {
      signal,
      weekDay: dayParam,
      onStep: ({ day, week: stepped }) => {
        held.current = stepped
        setWeek(stepped)
        setPending((was) => was.filter((item) => item !== day))
        done += 1
        onProgress?.(statusText('weekRunning', { total, done }, context()))
      },
    })
    if (alive.current) setAsking(false)
    return queue
  }

  /** The week's closing line, from the queue's result and the two reads. */
  async function finishWeek({ kind, before, queue, targets, planned, signal }) {
    const after = queue?.week ?? (await readAgain(signal))
    if (!after) return
    if (queue?.week) {
      held.current = after
      setWeek(after)
    }
    const diff = weekChanges(before, after)
    const scope = new Set(targets?.days ?? [])
    const changedDays = diff.days.filter((day) => scope.has(day))
    const pieces = changedDays.reduce(
      (sum, day) => sum + pieceCount(diff.changed[day]),
      0,
    )
    const text = statusText(
      'week',
      {
        kind,
        total: targets?.count ?? 0,
        changedDays: changedDays.length,
        pieces,
        pinned: targets?.pinned ?? [],
        planned,
        queue,
      },
      context(),
    )
    setChanges(diff.changed)
    setMoves({})
    setLast(null)
    setLoopLine({
      text,
      refused: queue.stoppedBy === 'outage' && !queue.ranked && !queue.struck,
    })
    setAnnounce(text)
    focusLoop.current = true
  }

  /** Redo the week: queue every projected day, then the model's turn. */
  const onRedoWeek = () =>
    guarded(async (signal) => {
      const before = held.current
      const targets = redoTargets(before)
      const intro = statusText(
        'weekRunning',
        { total: targets.count, done: 0 },
        context(),
      )
      setLast(null)
      setChanges({})
      setMoves({})
      setPending(targets.days)
      setLoopLine({ text: intro, refused: false })
      setAnnounce(intro)
      try {
        // One call per run of target days: an empty day between two of them
        // would be planned by the server too, and the confirm counted none.
        const queued = []
        for (const run of redoRuns(targets.days)) {
          const res = await planDays(run.start, run.days, 'redo', { signal })
          if (signal.aborted) return undefined
          if (!res.ok) {
            refuse(res)
            if (!queued.length) {
              setLoopLine(null)
              return undefined
            }
            break
          }
          queued.push(...(res.body.queued ?? []))
        }
        const queue = await askModel(queued, signal, {
          total: targets.count,
          onProgress: (text) => setLoopLine({ text, refused: false }),
        })
        if (signal.aborted || !alive.current) return undefined
        await finishWeek({ kind: 'redo', before, queue, targets, signal })
        return undefined
      } finally {
        if (alive.current) setPending([])
      }
    })

  /** Plan my week: fill what is missing or out of date, keep the rest. */
  const onPlanWeek = () =>
    guarded(async (signal) => {
      const before = held.current
      const banner = planBanner(before)
      const planned = banner.missing.length + banner.stale.length
      setLast(null)
      setChanges({})
      setLoopLine(null)
      const res = await planDays(banner.start, banner.span, 'fill', { signal })
      if (signal.aborted) return undefined
      if (!res.ok) return refuse(res)
      const queued = res.body.queued ?? []
      let queue = {
        ranked: 0,
        struck: 0,
        left: [],
        stoppedBy: null,
        cause: null,
        budget: 1,
      }
      if (queued.length) {
        queue = await askModel(queued, signal, { total: queued.length })
        if (signal.aborted || !alive.current) return undefined
      }
      await finishWeek({
        kind: 'plan',
        before,
        queue,
        planned,
        targets: { days: [], count: 0, pinned: [] },
        signal,
      })
      return undefined
    })

  const editing = {
    busy,
    last,
    changes,
    onOccasion: (entry, occasion) => onOverride(entry, 'occasion', occasion),
    onBike: (entry) => onOverride(entry, 'bike', !entry.bike),
    onBackToUsual: (entry) => onOverride(entry, null, null),
    onPin,
    onRedo: (entry) => onRun(entry, 'redo'),
    onSwap,
    onAnswer,
    onUndo,
  }

  /** Notes the row shows until the next action. */
  function extraNotes(entry) {
    const notes = []
    const locked = week && lockedInWashLine(entry, hamperIds, week.today)
    if (locked) notes.push({ kind: 'note', text: locked })
    if (pending.includes(entry.day))
      notes.push({ kind: 'queue', text: edit.beingPlanned })
    if (moves[entry.day])
      notes.push({
        kind: 'note',
        text: edit.movedNote(dayName(moves[entry.day])),
      })
    return notes
  }

  const lastDay = days.at(-1)?.day
  const away = week ? !days.some((entry) => entry.day === week.today) : false
  const empty = week && days.every((entry) => entry.state === null)
  const canPlan = Boolean(week?.edit_until) && planBanner(week).span > 0
  const range = week
    ? copy.range(
        WEEKDAY_DAY.format(new Date(week.start)),
        WEEKDAY_DAY.format(new Date(lastDay)),
      )
    : undefined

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
              onClick={() => {
                setReloadable(false)
                setAlert(null)
                keepOpen.current = open
                setAttempt((n) => n + 1)
              }}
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
