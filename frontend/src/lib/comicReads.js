// @ts-check
/**
 * The dated comic reads of the comics snapshot, as /now, the year page, the
 * Library Card and the prerender show them. Pure and loadable by plain Node
 * (the build scripts import it), so all of them count and link alike.
 */

import { issuePath, itemRowPath, volumePath } from './spinePaths.js'

/**
 * @typedef {object} ComicRead What was read of one series on one day.
 * @property {'issues' | 'book'} kind
 * @property {string} item_id
 * @property {string | null} [item_slug]
 * @property {string} title
 * @property {number[]} numbers Issue numbers; a book can have none.
 * @property {string | null} [volume_slug]
 * @property {string | null} [label]
 * @property {string | null} [cover_url]
 * @property {string} read_on `YYYY-MM-DD`.
 */

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

/** @returns {row is ComicRead} */
function isRead(row) {
  return (
    row !== null &&
    typeof row === 'object' &&
    (row.kind === 'issues' || row.kind === 'book') &&
    typeof row.item_id === 'string' &&
    row.item_id !== '' &&
    typeof row.read_on === 'string' &&
    DATE.test(row.read_on) &&
    Array.isArray(row.numbers) &&
    row.numbers.every(Number.isInteger) &&
    // Only a book can list no issue.
    (row.kind === 'book' || row.numbers.length > 0) &&
    typeof row.title === 'string'
  )
}

/** Newest first; a stable sort keeps the given order within a day. */
function newestFirst(a, b) {
  return b.read_on.localeCompare(a.read_on)
}

/** @param {ComicRead} row */
function yearOf(row) {
  return Number(row.read_on.slice(0, 4))
}

/**
 * The valid reads of a comics snapshot body, newest first. A missing body or
 * one written before `reads` existed has none.
 *
 * @param {any} body
 * @returns {ComicRead[]}
 */
export function readsOf(body) {
  const reads = body?.reads
  return Array.isArray(reads) ? reads.filter(isRead).sort(newestFirst) : []
}

/**
 * How many issues were read with no saved date.
 *
 * @param {any} body The comics snapshot body.
 * @returns {number}
 */
export function undatedCount(body) {
  const count = body?.undated_issues_read
  return Number.isInteger(count) && count > 0 ? count : 0
}

/**
 * The years with a read, newest first.
 *
 * @param {ComicRead[]} reads
 * @returns {number[]}
 */
export function readYears(reads) {
  return [...new Set(reads.map(yearOf))].sort((a, b) => b - a)
}

/**
 * One year's reads and counts. `byMonth` (January first) counts issues, or
 * books when the year has books and no listed issue; `monthUnit` says which.
 *
 * @param {ComicRead[]} reads
 * @param {number} year
 * @returns {{rows: ComicRead[], issues: number, books: number,
 *   series: number, byMonth: number[], monthUnit: 'issues' | 'books'}}
 */
export function yearReads(reads, year) {
  const rows = reads.filter((row) => yearOf(row) === year).sort(newestFirst)
  const issues = rows.reduce((sum, row) => sum + row.numbers.length, 0)
  const books = rows.filter((row) => row.kind === 'book').length
  const monthUnit = issues === 0 && books > 0 ? 'books' : 'issues'
  const byMonth = Array(12).fill(0)
  for (const row of rows) {
    const count =
      monthUnit === 'issues' ? row.numbers.length : Number(row.kind === 'book')
    byMonth[Number(row.read_on.slice(5, 7)) - 1] += count
  }
  const series = new Set(rows.map((row) => row.item_id)).size
  return { rows, issues, books, series, byMonth, monthUnit }
}

/**
 * Issue numbers as runs: `[1, 2, 3, 5]` is `#1 to #3, #5`.
 *
 * @param {number[]} numbers In any order; repeats count once.
 * @returns {string} Empty when there are none.
 */
export function runLabel(numbers) {
  const runs = []
  for (const n of [...new Set(numbers)].sort((a, b) => a - b)) {
    const run = runs.at(-1)
    if (run && run[1] === n - 1) run[1] = n
    else runs.push([n, n])
  }
  return runs
    .map(([from, to]) => (from === to ? `#${from}` : `#${from} to #${to}`))
    .join(', ')
}

/**
 * What a row is called: a book's title and volume label, or the title and the
 * run of issues read. A label that already names the title stands alone.
 *
 * @param {ComicRead} row
 * @returns {string}
 */
export function readLabel(row) {
  if (row.kind === 'book') {
    const label = row.label?.trim()
    if (!label) return row.title
    return label.toLowerCase().includes(row.title.toLowerCase())
      ? label
      : `${row.title}, ${label}`
  }
  return [row.title, runLabel(row.numbers)].filter(Boolean).join(' ')
}

/**
 * Where a row links: the book's page, else the one issue's page, else the
 * title's page.
 *
 * @param {ComicRead} row
 * @returns {string}
 */
export function readPath(row) {
  const ref = { id: row.item_id, slug: row.item_slug }
  if (row.kind === 'book' && row.volume_slug) {
    return volumePath(ref, row.volume_slug)
  }
  if (row.kind === 'issues' && row.numbers.length === 1) {
    return issuePath(ref, row.numbers[0])
  }
  return itemRowPath(row)
}

/**
 * A React key for a row, unique among the rows of one body.
 *
 * @param {ComicRead} row
 * @returns {string}
 */
export function readKey(row) {
  return JSON.stringify([
    row.kind,
    row.item_id,
    row.read_on,
    row.volume_slug,
    row.label,
    row.numbers,
  ])
}

/**
 * The line that says how many issues have no date.
 *
 * @param {number} count
 * @param {'listed' | 'counted'} verb
 * @returns {string}
 */
export function undatedNote(count, verb) {
  const [noun, be] = count === 1 ? ['issue', 'isn’t'] : ['issues', 'aren’t']
  return `${count} ${noun} I read before I started saving dates ${be} ${verb}.`
}
