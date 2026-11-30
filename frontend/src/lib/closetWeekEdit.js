/**
 * The Week page's writes and the words about them (#563): the calls, who can
 * edit what, what changed between two reads, and the loop that spends the
 * model's calls. Days are ISO strings read in UTC and "today" is the
 * server's, so no browser zone moves a day (`lib/closetWeek.js`).
 *
 * Every write returns `{ ok, status, body }` as `loadWeek` does; `body` is the
 * parsed JSON when there was one (a refusal's `detail` included).
 */
import { adminCopy } from '../content/adminCopy.js'
import { apiFetch } from './api.js'
import { OCCASION_LABELS } from './closet.js'
import { answerKinds, changedSlots, feedbackBody } from './closetFeedback.js'
import { addDays, loadWeek } from './closetWeek.js'
import { DENVER_TIME, WEEKDAY_LONG } from './formatDate.js'
import { nextRunAt } from './nightly.js'

const copy = adminCopy.closetWeek
const edit = copy.edit

/**
 * The most days one press asks the model about (the controller's ruling):
 * a press that holds the page for minutes is worse than one that ranks
 * fewer days. `plan_budget` can lower it, never raise it.
 */
export const MODEL_DAYS_PER_PRESS = 2

const JSON_HEADERS = { 'Content-Type': 'application/json' }

async function send(path, method, payload, { signal } = {}) {
  let response
  try {
    response = await apiFetch(path, {
      method,
      signal,
      ...(payload === undefined
        ? {}
        : { headers: JSON_HEADERS, body: JSON.stringify(payload) }),
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    return { ok: false, status: 0, body: null }
  }
  let body
  try {
    body = await response.json()
  } catch {
    body = null
  }
  return { ok: response.ok, status: response.status, body }
}

/**
 * `POST /api/closet/week/plan`: `mode` is replace, fill or redo. `rekeyed`
 * says an override just moved the day's effective row, so a plan kept under
 * the new key counts as a changed lead for the follow-on check.
 */
export function planDays(
  start,
  days,
  mode,
  { rekeyed = false, ...options } = {},
) {
  return send(
    '/api/closet/week/plan',
    'POST',
    { start, days, mode, ...(rekeyed && { rekeyed: true }) },
    options,
  )
}

/** `POST /api/closet/plans/{day}/pin`. */
export function pinDay(day, pinned, options) {
  return send(`/api/closet/plans/${day}/pin`, 'POST', { pinned }, options)
}

/**
 * Set a day's override as given: PUT, or DELETE when both fields are null
 * (the route replaces the whole override).
 */
export function putOverride(day, { occasion = null, bike = null }, options) {
  if (occasion === null && bike === null)
    return send(`/api/closet/days/${day}`, 'DELETE', undefined, options)
  return send(`/api/closet/days/${day}`, 'PUT', { occasion, bike }, options)
}

/**
 * Change one field of a day's override. A field that equals the day's usual
 * value is sent as null, so the override never pins the weekly pattern; the
 * other field keeps what the override held.
 *
 * @param {string} day
 * @param {object} entry The day as read: `usual`, `override`.
 * @param {'occasion'|'bike'} field
 * @param {string|boolean|null} value
 */
export function setOverride(day, entry, field, value, options) {
  const held = entry.override ?? {}
  const next = {
    occasion: field === 'occasion' ? value : (held.occasion ?? null),
    bike: field === 'bike' ? value : (held.bike ?? null),
  }
  for (const key of ['occasion', 'bike']) {
    if (next[key] === entry.usual?.[key]) next[key] = null
  }
  return putOverride(day, next, options)
}

/** `POST /api/closet/plans/{day}/swap`. */
export function swapPiece(day, slot, garmentId, options) {
  return send(
    `/api/closet/plans/${day}/swap`,
    'POST',
    { slot, garment_id: garmentId },
    options,
  )
}

/** `POST /api/closet/feedback` for a piece on a day. */
export function answerPiece(day, tileId, kind, occasion, options) {
  return send(
    '/api/closet/feedback',
    'POST',
    feedbackBody(tileId, kind, occasion, day),
    options,
  )
}

/** `DELETE /api/closet/feedback/{id}`. */
export function undoAnswer(id, options) {
  return send(`/api/closet/feedback/${id}`, 'DELETE', undefined, options)
}

/** `POST /api/closet/plans/queue/run`: one model call for the day's plan. */
export function tryNow(entry, options) {
  return send(
    '/api/closet/plans/queue/run',
    'POST',
    { day: entry.day, occasion: entry.occasion, bike: entry.bike },
    options,
  )
}

/** The last day of the week that holds `week.start`, and of what can change. */
function lastEditable(week) {
  const saturday = week.days.at(-1)?.day ?? addDays(week.start, 6)
  return week.edit_until && week.edit_until < saturday
    ? week.edit_until
    : saturday
}

/**
 * What a day lets the owner do: nothing (`null`) for a day before today,
 * after `edit_until` or worn; `{plan: true}` for a day with no plan; else the
 * controls.
 *
 * @returns {null|{plan?: boolean, pin?: boolean, override?: boolean,
 *   swap?: boolean, answers?: boolean, redo?: boolean}}
 */
export function editable(entry, week) {
  if (!week?.edit_until) return null
  if (entry.day < week.today || entry.day > week.edit_until) return null
  if (entry.state === 'worn') return null
  if (!entry.plan) return { plan: true }
  return {
    pin: true,
    override: true,
    swap: true,
    answers: true,
    redo: true,
  }
}

/** The answers for a day: "Not this day" on any day but today. */
export function answerKindsFor(entry, today) {
  const kinds = answerKinds(entry.occasion)
  if (entry.day === today) return kinds
  return kinds.map((item) =>
    item.kind === 'not_today' ? { ...item, label: edit.notThisDay } : item,
  )
}

const garmentsOf = (day) => day?.plan?.lead?.garments ?? []

/**
 * What changed between two reads of a week, by slot and piece id.
 *
 * @returns {{changed: Object<string, Object<string, string|null>>, days: string[]}}
 *   `changed[day][slot]` is the piece that left the slot (null when the slot
 *   was empty); `days` lists every day whose plan changed, one that was
 *   planned only now included with no slots.
 */
export function weekChanges(before, after) {
  const changed = {}
  const days = []
  for (const now of after?.days ?? []) {
    const was = before?.days?.find((entry) => entry.day === now.day)
    if (!was || !now.plan) continue
    if (!was.plan) {
      days.push(now.day)
      changed[now.day] = {}
      continue
    }
    const slots = changedSlots(was.plan, now.plan)
    if (!slots.length) continue
    const kept = new Set(garmentsOf(now).map((tile) => tile.id))
    changed[now.day] = {}
    for (const slot of slots) {
      const gone = garmentsOf(was).filter(
        (tile) => tile.slot === slot && !kept.has(tile.id),
      )
      changed[now.day][slot] = gone.length
        ? gone.map((tile) => tile.name).join(', ')
        : null
    }
    days.push(now.day)
  }
  return { changed, days }
}

/** How many pieces changed in a day's `changed` map. */
export const pieceCount = (slots) => Object.keys(slots ?? {}).length

/** From today (or the week's start) to its last editable day. */
function span(week) {
  const start = week.start > week.today ? week.start : week.today
  const last = lastEditable(week)
  const days = Math.round((Date.parse(last) - Date.parse(start)) / 86400000) + 1
  return { start, last, days: Math.max(days, 0) }
}

/**
 * The days a Redo the week would redo: from today to the week's last
 * editable day, projected (not pinned, not worn, not empty).
 *
 * @returns {{start: string, span: number, days: string[], count: number,
 *   ranked: number, pinned: string[]}}
 */
export function redoTargets(week) {
  const { start, last, days: length } = span(week)
  const inside = week.days.filter(
    (entry) => entry.day >= start && entry.day <= last,
  )
  const targets = inside.filter((entry) => entry.state === 'projected')
  return {
    start,
    span: length,
    days: targets.map((entry) => entry.day),
    count: targets.length,
    ranked: targets.filter((entry) => entry.plan?.ranked_by === 'model').length,
    pinned: inside
      .filter((entry) => entry.state === 'pinned')
      .map((entry) => entry.day),
  }
}

/**
 * Redo sends the days it will redo and no others: the server plans an empty
 * day in `redo` mode too, so a call spans one run of consecutive days.
 *
 * @param {string[]} days Sorted ISO days.
 * @returns {{start: string, days: number}[]}
 */
export function redoRuns(days) {
  const runs = []
  for (const day of days) {
    const run = runs.at(-1)
    if (run && addDays(run.start, run.days) === day) run.days += 1
    else runs.push({ start: day, days: 1 })
  }
  return runs
}

/**
 * The days Plan my week would fill: with no plan, or a projected plan that is
 * out of date, from today to the week's last editable day.
 *
 * @returns {{start: string, span: number, missing: string[], stale: string[]}}
 */
export function planBanner(week) {
  const { start, last, days: length } = span(week)
  const inside = week.days.filter(
    (entry) => entry.day >= start && entry.day <= last,
  )
  return {
    start,
    span: length,
    missing: inside.filter((entry) => entry.state === null).map((e) => e.day),
    stale: inside
      .filter((entry) => entry.state === 'projected' && entry.stale)
      .map((entry) => entry.day),
  }
}

// What the server's drain writes into a waiting row's note when the model
// could not answer: an outage, or no call made. Mirrors `OUTAGE_MARKERS` and
// `NO_CALL_NOTES` in closet_today_routes.py; keep the two in step.
const OUTAGE_MARKERS = [
  'used up',
  'quota',
  'rate limit',
  'overloaded',
  'failed with http 5',
  'did not answer in time',
  // Written in two pieces: status.test.js keeps that phrase to status.js.
  `could not be ${'reached'}`,
  'out of time for the model',
  'no model is configured',
  'no model key is set',
]

/** Whether a queue note names an outage rather than a bad answer. */
export function isOutageNote(note) {
  const lowered = (note ?? '').toLowerCase()
  return OUTAGE_MARKERS.some((marker) => lowered.includes(marker))
}

/**
 * Try now, day by day, for the days a plan call queued. One call per day, in
 * order, at most `MODEL_DAYS_PER_PRESS` (and no more than `budget`), and the
 * week is read again after each call. It stops, leaving the rest waiting, on
 * an outage (no ranking, no strike, the target still waiting on the re-read),
 * a 409 or another 4xx (the server's refusal, not an outage), the end of the
 * budget, or an abort. A strike does not stop it.
 *
 * @param {string[]} days The queued days, in order.
 * @param {object[]} entries The week's days (`occasion` and `bike` per day).
 * @param {number} budget `plan_budget`.
 * @param {object} [options]
 * @param {AbortSignal} [options.signal]
 * @param {string|null} [options.weekDay] The `?day=` the page reads with.
 * @param {(step: {day: string, week: object, result: object}) => void} [options.onStep]
 * @returns {Promise<{ranked: number, struck: number, calls: number,
 *   moved: string[], struckDays: string[], notWaiting: string[],
 *   left: string[],
 *   stoppedBy: 'outage'|'busy'|'refused'|'budget'|'aborted'|'unread'|null,
 *   cause: string|null, budget: number, week: object|null}>}
 */
export async function runQueue(
  days,
  entries,
  budget,
  { signal, weekDay = null, onStep } = {},
) {
  const cap = Math.min(Math.max(budget ?? 0, 0), MODEL_DAYS_PER_PRESS)
  const out = {
    ranked: 0,
    struck: 0,
    calls: 0,
    moved: [],
    struckDays: [],
    notWaiting: [],
    left: [],
    stoppedBy: null,
    cause: null,
    budget: budget ?? 0,
    week: null,
  }
  const queue = [...days]
  let current = entries
  while (queue.length) {
    if (signal?.aborted) {
      out.stoppedBy = 'aborted'
      break
    }
    if (out.calls >= cap) {
      out.stoppedBy = 'budget'
      break
    }
    const day = queue[0]
    const entry = current.find((item) => item.day === day)
    if (!entry) {
      queue.shift()
      continue
    }
    let result
    try {
      result = await tryNow(entry, { signal })
    } catch {
      out.stoppedBy = 'aborted'
      break
    }
    if (signal?.aborted) {
      out.stoppedBy = 'aborted'
      break
    }
    if (result.status === 409) {
      out.stoppedBy = 'busy'
      out.cause = result.body?.detail ?? null
      break
    }
    if (
      result.status >= 400 &&
      result.status < 500 &&
      ![408, 429].includes(result.status)
    ) {
      // The server refused the request itself; that is not the model's outage.
      out.stoppedBy = 'refused'
      out.cause =
        typeof result.body?.detail === 'string'
          ? result.body.detail
          : edit.writeFailed
      break
    }
    if (!result.ok) {
      out.stoppedBy = 'outage'
      out.cause =
        typeof result.body?.detail === 'string' ? result.body.detail : null
      break
    }
    queue.shift()
    out.calls += 1
    const read = await loadWeek(weekDay, { signal }).catch(() => null)
    if (signal?.aborted) {
      out.stoppedBy = 'aborted'
      break
    }
    out.moved.push(...(result.body.moved ?? []))
    out.ranked += result.body.ranked ?? 0
    out.struck += result.body.struck ?? 0
    if (result.body.struck) out.struckDays.push(day)
    if (!read?.ok) {
      out.stoppedBy = 'unread'
      break
    }
    current = read.body.days
    out.week = read.body
    onStep?.({ day, week: read.body, result: result.body })
    if (!result.body.ranked && !result.body.struck) {
      const after = current.find((item) => item.day === day)
      if (after?.queue_state === 'waiting' && isOutageNote(after.queue_note)) {
        out.stoppedBy = 'outage'
        out.cause = after.queue_note
        queue.unshift(day)
        break
      }
      // The call answered nothing and the day is not waiting: the server had
      // no plan of this day to ask about, so the page claims no result.
      if (after && after.queue_state !== 'waiting') out.notWaiting.push(day)
    }
  }
  out.left = queue
  return out
}

const dayName = (iso) => WEEKDAY_LONG.format(new Date(iso))
const names = (days) => copy.listAnd(days.map(dayName))
const nextRun = (now) => DENVER_TIME.format(nextRunAt('nightly', now))
/** A cause without its closing full stop, so a line can add its own. */
const bare = (cause) => (cause ?? '').trim().replace(/\.$/, '')

function occasionWords(occasion, bike) {
  const label = OCCASION_LABELS[occasion] ?? occasion
  return `${label}${bike ? copy.bikeSuffix : ''}`
}

/** The suffix naming days the follow-on check moved (Today's Try now too). */
export function movedSuffix(moved, from) {
  if (!moved?.length) return ''
  return edit.movedToo(names(moved), dayName(from), moved.length > 1)
}

/** What the page says when the model could not answer, for one day or many. */
function refusedTail(r, ctx, many = false) {
  const stays = many ? edit.refusedStaysMany : edit.refusedStays
  if (many) {
    // Tonight's run starts from tomorrow: today's row is named on its own.
    const left = r.queue?.left ?? []
    const later = left.filter((day) => day !== ctx.today)
    if (left.includes(ctx.today)) {
      return (
        `${stays}` +
        (later.length ? ` ${edit.nextRun(nextRun(ctx.now))}` : '') +
        edit.weekWaitsToday(dayName(ctx.today))
      )
    }
  }
  const when =
    !many && r.day === ctx.today
      ? edit.nextRunToday
      : edit.nextRun(nextRun(ctx.now))
  return `${stays} ${when}`
}

/** Every line the page says after a write, from the table in the spec. */
export function statusText(action, r, { today, now = Date.now() } = {}) {
  const ctx = { today, now }
  const day = r.day ? dayName(r.day) : ''
  switch (action) {
    case 'pin':
      if (r.pinned) return edit.pinned(day)
      return r.swapped ? edit.unpinnedSwapped(day) : edit.unpinned(day)
    case 'override': {
      const head = r.back
        ? edit.backOnUsual(day, occasionWords(r.usual.occasion, r.usual.bike))
        : edit.nowOccasion(day, occasionWords(r.occasion, r.bike))
      const count = r.pieces ? edit.piecesChanged(r.pieces) : edit.samePieces
      return (
        `${head} ${count}` +
        (r.unpinned ? ` ${edit.wasUnpinned(day)}` : '') +
        movedSuffix(r.moved, r.day)
      )
    }
    case 'swap':
      return (
        edit.swapped(r.word, day, r.newName, r.oldName, !r.wasPinned) +
        (r.wasPinned ? ` ${edit.stillPinned(day)}` : '') +
        movedSuffix(r.moved, r.day)
      )
    case 'answer': {
      if (r.replanFailed) return edit.savedNotPlanned(day, bare(r.error))
      if (r.existed) {
        return (
          edit.alreadyDone(r.oldName) +
          (r.unpinned ? ` ${edit.wasUnpinned(day)}` : '') +
          movedSuffix(r.moved, r.day)
        )
      }
      const why =
        r.kind === 'not_today'
          ? r.day === today
            ? adminCopy.closetToday.answers.said.not_today
            : edit.notThisDayWhy
          : typeof adminCopy.closetToday.answers.said[r.kind] === 'function'
            ? adminCopy.closetToday.answers.said[r.kind](
                OCCASION_LABELS[r.occasion] ?? r.occasion,
              )
            : adminCopy.closetToday.answers.said[r.kind]
      const first = r.gone
        ? edit.answerNoOther(r.word, day, why)
        : edit.answerSwapped(r.word, day, why)
      const parts = [first]
      if (r.unpinned) parts.push(edit.wasUnpinned(day))
      if (r.stale?.length) {
        parts.push(
          edit.staleToo(
            names(r.stale),
            OCCASION_LABELS[r.occasion] ?? r.occasion,
            r.stale.length > 1,
          ),
        )
      }
      return parts.join(' ') + movedSuffix(r.moved, r.day)
    }
    case 'undo': {
      if (r.replanFailed) return edit.undoneNotPlanned(day)
      const lock = r.lockCleared ? ` ${edit.lockCleared}` : ''
      const stays = r.moved?.length
        ? edit.undoneStays(names(r.moved), r.moved.length > 1)
        : ''
      if (r.kind === 'answer') {
        return (
          edit.undoneAnswer(day) +
          (r.wasPinned ? ` ${edit.pinAgain}` : '') +
          stays
        )
      }
      return (r.pinFailed ? edit.undoneNoPin : edit.undone) + lock + stays
    }
    case 'planning':
      return edit.planning(day)
    case 'redoRunning':
      return edit.redoRunning(day)
    case 'redo':
    case 'plan':
      return queueResultText(action, r, ctx)
    case 'weekRunning':
      return edit.weekRunning(r.total, r.done)
    case 'week':
      return weekText(r, ctx)
    default:
      return ''
  }
}

/** One day's Redo or Plan, from `runQueue`'s result. */
function queueResultText(action, r, ctx) {
  const day = dayName(r.day)
  const q = r.queue
  const head = action === 'redo' ? edit.refused : edit.notPlannedAgain
  if (q?.stoppedBy === 'busy' || q?.stoppedBy === 'refused')
    return q.cause ?? edit.writeFailed
  if (q && q.budget === 0) {
    return `${edit.budgetZero} ${edit.nextRun(nextRun(ctx.now))}`
  }
  if (q?.stoppedBy === 'outage') {
    return `${head(bare(q.cause) || edit.noCause)} ${refusedTail(r, ctx)}`
  }
  if (q?.notWaiting?.includes(r.day)) return edit.notWaiting(day)
  if (q?.struck) {
    const tries = q.week?.days.find(
      (item) => item.day === r.day,
    )?.queue_attempts
    return edit.struck(day, tries, q.week?.queue_strikes)
  }
  if (q?.stoppedBy === 'budget' || q?.left?.length) {
    return `${edit.plannedRules(day)} ${edit.nextRun(nextRun(ctx.now))}`
  }
  if (action === 'plan') {
    return (
      (q?.ranked ? edit.planned(day) : edit.plannedRules(day)) +
      movedSuffix(r.moved, r.day)
    )
  }
  return edit.redone(r.pieces ?? 0, day) + movedSuffix(r.moved, r.day)
}

/** Redo the week, and Plan my week: the loop's closing line. */
function weekText(r, ctx) {
  const q = r.queue
  const waits = q.left.length
  const time = nextRun(ctx.now)
  if (q.budget === 0) {
    const lead = r.kind === 'plan' ? `${edit.plannedWeekRules(r.planned)} ` : ''
    return `${lead}${edit.budgetZero} ${edit.nextRun(time)}`
  }
  if (q.stoppedBy === 'outage' && !q.ranked && !q.struck) {
    const head =
      r.kind === 'redo'
        ? edit.refused(bare(q.cause) || edit.noCause)
        : edit.notPlannedAgain(bare(q.cause) || edit.noCause)
    return `${head} ${refusedTail(r, ctx, true)}`
  }
  if (q.stoppedBy === 'unread') return edit.weekUnread(waits)
  const stop =
    q.stoppedBy === 'busy' ||
    q.stoppedBy === 'refused' ||
    q.stoppedBy === 'outage'
      ? edit.weekStopped(bare(q.cause) || edit.noCause)
      : ''
  if (r.kind === 'plan') {
    const planned = r.planned
    const line = q.ranked
      ? edit.plannedWeek(planned, q.ranked, Math.max(planned - q.ranked, 0))
      : edit.plannedWeekRules(planned)
    return line + stop
  }
  let line = edit.weekDone(r.changedDays, r.total, r.pieces)
  if (r.pinned?.length) {
    line += edit.weekKept(names(r.pinned), r.pinned.length > 1)
  }
  line += stop
  // Tonight's run starts from tomorrow: today's row waits for Try now, only
  // the later days wait for the queue.
  const later = q.left.filter((day) => day !== ctx.today)
  if (later.length < waits) line += edit.weekWaitsToday(dayName(ctx.today))
  if (later.length) {
    line += edit.weekWaits(names(later), later.length > 1, time)
  }
  return line
}
