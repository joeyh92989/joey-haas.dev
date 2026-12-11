/**
 * The Week page's helpers: the read, the day arithmetic and the words each
 * day row and the footnote say (#562). Everything about "today" comes from
 * the server's `today` (the owner's Denver day), never the browser's clock,
 * and days are ISO strings read in UTC, so no zone moves a day.
 */
import { adminCopy } from '../content/adminCopy.js'
import { apiFetch } from './api.js'
import { woreGarments } from './closet.js'
import { DAY, DENVER_TIME, MONTH_LONG, WEEKDAY_LONG } from './formatDate.js'
import { nextRunAt } from './nightly.js'

const copy = adminCopy.closetWeek

const DAY_MS = 24 * 3600 * 1000

/**
 * `GET /api/closet/week`: the seven days holding `day` (the owner's today
 * when left out). A read that plans and stores nothing.
 *
 * @param {string|null} [day] 'YYYY-MM-DD'.
 * @param {{signal?: AbortSignal}} [options]
 * @returns {Promise<{ok: boolean, status: number, body: object|null}>}
 */
export async function loadWeek(day, { signal } = {}) {
  const query = day ? `?day=${encodeURIComponent(day)}` : ''
  const response = await apiFetch(`/api/closet/week${query}`, { signal })
  let body = null
  if (response.ok) {
    try {
      body = await response.json()
    } catch {
      body = null
    }
  }
  return { ok: response.ok && body !== null, status: response.status, body }
}

/** An ISO day moved by `n` days, in UTC: the browser's zone never matters. */
export function addDays(iso, n) {
  const at = Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS
  return new Date(at).toISOString().slice(0, 10)
}

/**
 * Where a day sits against the server's today.
 *
 * @returns {'past'|'today'|'tomorrow'|'future'}
 */
export function dayKind(entry, today) {
  if (entry.day < today) return 'past'
  if (entry.day === today) return 'today'
  if (entry.day === addDays(today, 1)) return 'tomorrow'
  return 'future'
}

/**
 * The state word. A past day that is not worn is "Not marked worn" (a
 * "Projected" word would claim a plan still ahead); a past day with no row
 * is "Nothing recorded".
 */
export function stateWord(entry, today) {
  const words = copy.state
  const past = entry.day < today
  if (entry.state === null || entry.state === undefined) {
    return past ? words.nothingRecorded : words.notPlanned
  }
  if (entry.state === 'worn') return words.worn
  if (past) return words.notMarkedWorn
  return entry.state === 'pinned' ? words.pinned : words.projected
}

/**
 * The page's title: "This week" for the week holding the server's today,
 * else "Next week", "Last week" or "Week of Nov 29" by how far off it is.
 */
export function weekTitle(week) {
  const days = week.days.map((entry) => entry.day)
  if (days.includes(week.today)) return copy.title
  const gap = (Date.parse(week.start) - Date.parse(week.today)) / DAY_MS
  if (gap >= 1 && gap <= 7) return copy.titleNext
  if (gap <= -7 && gap >= -13) return copy.titleLast
  return copy.titleOf(DAY.format(new Date(week.start)))
}

/** The weather the outfit was picked for, else the day's own. */
export function weatherFor(entry) {
  return entry.plan?.weather ?? entry.weather
}

/**
 * The queue's line for a day, or null: only a projected day is queued
 * (pinned and worn rows read as not queued). The nightly drain starts from
 * tomorrow, so a waiting today points to Today's Try now instead.
 */
export function queueLine(entry, today, now = Date.now()) {
  if (entry.state !== 'projected') return null
  const kind = dayKind(entry, today)
  if (kind === 'past') return null
  if (entry.queue_state === 'running') return copy.queueRunning
  if (entry.queue_state === 'failed') {
    return entry.queue_note
      ? copy.queueFailedWhy(entry.queue_note)
      : copy.queueFailed
  }
  if (entry.queue_state !== 'waiting') return null
  if (entry.plan?.ranked_by === 'model') {
    // A model-ranked plan the model did not answer again: the plan stays.
    // `queue_note` holds the cause only; the prefix is said here, once.
    const cause = (entry.queue_note ?? '').trim().replace(/\.$/, '')
    const when =
      kind === 'today'
        ? copy.queueWaitingAgainToday
        : copy.queueWaitingAgainTonight(
            DENVER_TIME.format(nextRunAt('nightly', now)),
          )
    return `${copy.queueWaitingAgain(cause)} ${when}`
  }
  if (kind === 'today') return copy.queueWaitingToday
  return copy.queueWaitingTonight(DENVER_TIME.format(nextRunAt('nightly', now)))
}

/** Why a stored plan is out of date, or null. The read never fixes it. */
export function staleLine(entry) {
  if (entry.stale === 'inactive') return copy.staleInactive
  if (entry.stale === 'turned_down') return copy.staleTurnedDown
  if (entry.stale === 'laundry') return adminCopy.closetLaundry.staleLaundry
  return null
}

/**
 * The softer hint for a day built around a piece that has since gone in the
 * hamper. The server does not mark that day stale (a re-plan would drop the
 * piece the owner chose), so the page reads the hamper and says so here.
 * Null for a day that already says it is out of date, a worn day or a past one.
 *
 * @param {object} entry One day of `GET /api/closet/week`.
 * @param {Set<string>} hamperIds Ids of the pieces in the hamper.
 * @param {string} today The server's today.
 */
export function lockedInWashLine(entry, hamperIds, today) {
  const lock = entry.plan?.lock
  if (!lock || !hamperIds?.has(String(lock))) return null
  if (entry.stale || entry.state === 'worn' || entry.day < today) return null
  return adminCopy.closetLaundry.lockedInWash
}

const dayName = (iso) => WEEKDAY_LONG.format(new Date(iso))

/**
 * The pieces the week still needs, for laundry and bags: the lead's
 * pieces from today on, minus worn days and transient pieces. Each piece is
 * listed once, under the first day it is needed, with every day it is used.
 *
 * @returns {Array<{id: string, name: string, slot: string, tile: object, firstDay: string, days: string[]}>}
 *   In first-day order.
 */
export function weekPieces(days, today) {
  const byId = new Map()
  for (const entry of days) {
    if (entry.day < today || entry.state === 'worn') continue
    for (const tile of entry.plan?.lead?.garments ?? []) {
      if (tile.transient) continue
      const found = byId.get(tile.id)
      if (found) {
        if (!found.days.includes(entry.day)) found.days.push(entry.day)
      } else {
        byId.set(tile.id, {
          id: tile.id,
          name: tile.name,
          slot: tile.slot,
          tile,
          firstDay: entry.day,
          days: [entry.day],
        })
      }
    }
  }
  return [...byId.values()]
}

/**
 * The model-ranked pieces ranked from text, from today on: a day with no
 * `photos` was ranked from text whole; a day with `photos` counts the
 * tiles with no image. Rule-pick days count none (no photo was read).
 */
function textRankedCount(days, today) {
  const ids = new Set()
  for (const entry of days) {
    const plan = entry.plan
    if (entry.day < today || plan?.ranked_by !== 'model') continue
    for (const tile of plan.lead?.garments ?? []) {
      if (tile.transient) continue
      if (!plan.photos || !tile.image) ids.add(tile.id)
    }
  }
  return ids.size
}

/**
 * The footnote's honesty lines, in order: how the picks were made, the
 * pieces ranked from text, the days planned from normals, the days waiting
 * with the queue's next run, and the timezone.
 *
 * @returns {string[]}
 */
export function honestyLines(days, today, now = Date.now()) {
  const ahead = days.filter((entry) => entry.day >= today)
  const planned = ahead.filter((entry) => entry.plan)
  const model = planned.filter((entry) => entry.plan.ranked_by === 'model')
  const rule = planned.length - model.length
  const pinned = ahead.filter((entry) => entry.state === 'pinned').length
  const worn = days.filter((entry) => entry.state === 'worn').length
  const lines = []

  const how = []
  if (planned.length) {
    if (!model.length) how.push(copy.rulePicks)
    else if (!rule) how.push(copy.rankedByModel)
    else how.push(copy.rankedMixed(model.length, rule))
  }
  if (pinned) how.push(copy.pinnedDays(pinned))
  if (worn) how.push(copy.wornDays(worn))
  if (how.length) lines.push(how.join(' · '))

  if (model.length) {
    const n = textRankedCount(days, today)
    lines.push(n ? copy.textRanked(n) : copy.allRankedFromPhotos)
  }

  if (planned.length) {
    const normals = planned.filter((entry) => !weatherFor(entry).forecast)
    if (normals.length) {
      const months = [
        ...new Set(
          normals.map((entry) => MONTH_LONG.format(new Date(entry.day))),
        ),
      ]
      lines.push(
        copy.fromNormals(
          copy.listAnd(normals.map((entry) => dayName(entry.day))),
          copy.listAnd(months),
        ),
      )
    } else {
      lines.push(copy.allForecast)
    }
  }

  const waiting = ahead.filter(
    (entry) =>
      dayKind(entry, today) !== 'today' &&
      entry.state === 'projected' &&
      entry.queue_state === 'waiting',
  )
  if (waiting.length) {
    lines.push(
      copy.waitingDays(
        copy.listAnd(waiting.map((entry) => dayName(entry.day))),
        DENVER_TIME.format(nextRunAt('nightly', now)),
      ),
    )
  }

  lines.push(copy.timezone)
  return lines
}

/**
 * Whether Wore this is offered on a day, and what it posts: only today,
 * with a lead, not worn, not out of date and no transient piece (a
 * photographed piece the closet does not hold yet cannot be recorded). A
 * piece in the wash is not out of date for this: the owner knows what they
 * put on, and wearing does not need the plan to be fresh (laundry D4).
 *
 * @returns {{outfit: object, garments: Array<{slot: string, id: string}>}|null}
 */
export function woreTarget(entry, today) {
  const lead = entry.plan?.lead
  if (entry.day !== today || !lead?.garments?.length) return null
  if (entry.state === 'worn') return null
  if (entry.stale && entry.stale !== 'laundry') return null
  if (lead.garments.some((tile) => tile.transient)) return null
  return { outfit: lead, garments: woreGarments(lead) }
}

/**
 * The pieces a day's row and details show: on a worn day, what was worn
 * (`entry.worn`, tiles the server resolved from `worn_garments`; never the
 * plan's lead, which is not what was worn), else the lead.
 *
 * @returns {object[]} Tiles, [] when the day has no plan.
 */
export function shownTiles(entry) {
  if (entry.state === 'worn') return entry.worn ?? []
  return entry.plan?.lead?.garments ?? []
}

/**
 * How many pieces a worn day's record names that have no tile any more
 * (the garment was deleted).
 *
 * @returns {number}
 */
export function missingWorn(entry) {
  if (entry.state !== 'worn') return 0
  const named = entry.plan?.worn_garments?.length ?? 0
  return Math.max(0, named - (entry.worn?.length ?? 0))
}
