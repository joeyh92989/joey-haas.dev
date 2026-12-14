// @ts-check
/**
 * The practice archive: past days played from `/daily?day=YYYY-MM-DD`, in
 * `localStorage` under `daily:archive:v1`. It is a separate key from
 * `daily:v1` on purpose: a practice game never touches the streak, the play
 * count or today's guesses, and nothing here imports `dailyStorage.js`'s
 * writers. Every read and write is wrapped like the streak store's, so a
 * browser with storage blocked still plays and just forgets on reload.
 *
 * Shape: `{ days: { [isoDay]: { guesses, won, answer_id } } }` where
 * `guesses` is the item ids guessed in order, `won` is true, false or null
 * while open, and `answer_id` is the answer's item id as shown when the day
 * ended (null until then), so a later pool change cannot rewrite the day.
 */

export const ARCHIVE_KEY = 'daily:archive:v1'

/**
 * A fresh archive.
 *
 * @returns {{ days: Record<string, { guesses: string[], won: boolean | null,
 *   answer_id: string | number | null }> }}
 */
export function emptyArchive() {
  return { days: {} }
}

function isArchive(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof value.days === 'object' &&
    value.days !== null &&
    !Array.isArray(value.days)
  )
}

/**
 * The stored archive, or a fresh one when storage is empty, unreadable or
 * holds something else.
 *
 * @returns {ReturnType<typeof emptyArchive>}
 */
export function readArchive() {
  try {
    const raw = localStorage.getItem(ARCHIVE_KEY)
    if (raw === null) return emptyArchive()
    const value = JSON.parse(raw)
    return isArchive(value) ? value : emptyArchive()
  } catch {
    return emptyArchive()
  }
}

/**
 * Persist the archive. A failure is not an error: the page state still
 * holds it until the next reload.
 *
 * @param {ReturnType<typeof emptyArchive>} state
 */
export function writeArchive(state) {
  try {
    localStorage.setItem(ARCHIVE_KEY, JSON.stringify(state))
  } catch {
    // Unpersisted, not lost: the page state still holds it.
  }
}

/**
 * One day's record, or an open one when it was never played.
 *
 * @param {ReturnType<typeof emptyArchive>} state
 * @param {string} isoDay A 'YYYY-MM-DD' day.
 */
export function archiveRecord(state, isoDay) {
  const stored = state.days[isoDay]
  return {
    guesses: Array.isArray(stored?.guesses) ? stored.guesses : [],
    won: typeof stored?.won === 'boolean' ? stored.won : null,
    answer_id: stored?.answer_id ?? null,
  }
}

/**
 * The archive with one more guess on a day. Pure: returns a new state.
 *
 * @param {ReturnType<typeof emptyArchive>} state
 * @param {string} isoDay
 * @param {string | number} itemId The guessed item's id.
 */
export function recordArchiveGuess(state, isoDay, itemId) {
  const record = archiveRecord(state, isoDay)
  return {
    ...state,
    days: {
      ...state.days,
      [isoDay]: { ...record, guesses: [...record.guesses, itemId] },
    },
  }
}

/**
 * The archive after a practice day ends, with the answer's id as shown.
 * A day already ended is returned unchanged. Pure.
 *
 * @param {ReturnType<typeof emptyArchive>} state
 * @param {string} isoDay
 * @param {boolean} won
 * @param {string | number} answerId The answer item's id.
 */
export function recordArchiveOutcome(state, isoDay, won, answerId) {
  const record = archiveRecord(state, isoDay)
  if (record.won !== null) return state
  return {
    ...state,
    days: {
      ...state.days,
      [isoDay]: { ...record, won, answer_id: answerId },
    },
  }
}
