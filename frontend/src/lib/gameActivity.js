/**
 * A game's Activity, from the dates the public item carries: the days I
 * played (`play_days`, ascending, distinct), the last play day, and the
 * playthrough's start and finish. Days only: no hours or minutes exist here.
 */

const DAY_MS = 86_400_000
/** A strip longer than this many days draws a square a week, then a month. */
export const MAX_DAY_SQUARES = 120
export const MAX_WEEK_SQUARES = 120

/** A "YYYY-MM-DD" as a UTC day number, so no day shifts by zone. */
function dayNumber(value) {
  if (typeof value !== 'string') return null
  const [year, month, day] = value.split('-').map(Number)
  const time = Date.UTC(year, month - 1, day)
  return Number.isFinite(time) ? Math.round(time / DAY_MS) : null
}

/**
 * @param {{play_days?: string[], last_played_on?: string|null,
 *   started_at?: string|null, finished_at?: string|null}} item
 * @returns {null|{last: string, days: number, span: number|null,
 *   unit: 'day'|'week'|'month', cells: boolean[], first: string|null,
 *   lastDay: string|null}} Null when no day is known. `span` counts both end
 *   days ("Oct 12 to Nov 2" is 22 days); null unless the game is finished
 *   and the start of its last run is known.
 *   `cells` is empty when there are no play days.
 */
export function activityOf(item) {
  const days = (item.play_days ?? []).filter((day) => dayNumber(day) !== null)
  const last = [days.at(-1), item.last_played_on].filter(Boolean).sort().at(-1)
  if (!last) return null

  const firstDay = days[0] ?? null
  const lastDay = days.at(-1) ?? null
  // "Start to finish" is the run that ended at `finished_at`: from its start
  // (the public `started_at` is the first run's, so it counts only for a game
  // finished once; else the first play day) to that finish. A replayed game's
  // last run has no known start (run 1's would span years), and an unfinished
  // game has no finish: both leave the figure out.
  const finish = dayNumber(item.finished_at)
  const replayed = (item.times_completed ?? 0) > 1
  const begin = replayed ? null : (item.started_at ?? firstDay)
  const length =
    finish !== null && begin && dayNumber(begin) !== null
      ? finish - dayNumber(begin) + 1
      : null

  let unit = 'day'
  let cells = []
  if (firstDay) {
    const from = dayNumber(firstDay)
    const total = dayNumber(lastDay) - from + 1
    const played = days.map((day) => dayNumber(day) - from)
    if (total <= MAX_DAY_SQUARES) {
      cells = Array.from({ length: total }, (_, at) => played.includes(at))
    } else if (total <= MAX_WEEK_SQUARES * 7) {
      unit = 'week'
      const weeks = new Set(played.map((at) => Math.floor(at / 7)))
      cells = Array.from({ length: Math.ceil(total / 7) }, (_, at) =>
        weeks.has(at),
      )
    } else {
      unit = 'month'
      const month = (day) => {
        const [year, mon] = day.split('-').map(Number)
        return year * 12 + mon - 1
      }
      const base = month(firstDay)
      const months = new Set(days.map((day) => month(day) - base))
      cells = Array.from({ length: month(lastDay) - base + 1 }, (_, at) =>
        months.has(at),
      )
    }
  }
  return {
    last,
    days: days.length,
    span: length !== null && length >= 1 ? length : null,
    unit,
    cells,
    first: firstDay,
    lastDay,
  }
}
