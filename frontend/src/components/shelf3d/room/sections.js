/**
 * The bookcase's sections, computed from the cases standing on it (the mockup's
 * `shared/sections.js`, cleaned up). Pure: no three, no React, so it tests
 * without WebGL.
 *
 * The page's sorts (added, finished, rating, year, title, random) never group
 * by platform, so in the room the bookcase stands in platform order first and
 * the page's sort second (`platformFirst`). Then each platform is one run, and
 * the fallbacks below are for a collection of many small platforms.
 *
 * The rule, over the cases in shelf order:
 *   1. Split them into runs of one platform.
 *   2. A run of `MIN_RUN` cases or more is a section named for its platform.
 *   3. Shorter neighbouring runs pool into one "Mixed" section; a pool under
 *      `MIN_RUN` joins the section before it (after it, at the start).
 *   4. More than `MAX_SECTIONS` sections, or more than half the shelf mixed:
 *      the sections are the shelves (Top, Middle and Bottom shelf).
 */

import { SIDE } from './buildBookcase.js'

export const MIN_RUN = 6
export const MAX_SECTIONS = 5

const ROW_NAMES = {
  1: ['Shelf'],
  2: ['Top shelf', 'Bottom shelf'],
  3: ['Top shelf', 'Middle shelf', 'Bottom shelf'],
}
const ROW_IDS = ['top', 'middle', 'bottom']
const rowName = (row, rows) => ROW_NAMES[rows]?.[row] ?? `Shelf ${row + 1}`

const slug = (text) =>
  String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

/** The platform a game stands under; a game with none is "Other". */
const platformOf = (item) => item?.platform?.trim() || 'Other'

/**
 * The games in the order the room's bookcase stands in: grouped by platform,
 * the biggest platform first (ties by first appearance), and each platform's
 * games in the order given (the page's sort). Stable; a new array.
 *
 * @template {{ platform?: string|null }} T
 * @param {T[]} items
 * @returns {T[]}
 */
export function platformFirst(items) {
  const groups = new Map()
  items.forEach((item, index) => {
    const name = platformOf(item)
    const group = groups.get(name)
    if (group) group.items.push(item)
    else groups.set(name, { first: index, items: [item] })
  })
  return [...groups.values()]
    .sort((a, b) => b.items.length - a.items.length || a.first - b.first)
    .flatMap((group) => group.items)
}

/**
 * @typedef {object} Section
 * @property {string} id The `at=` value: `platform-nintendo-64`, `mixed`, `shelf-top`.
 * @property {string} label "Nintendo 64", "Mixed", "Top shelf".
 * @property {boolean} mixed A pool of short runs.
 * @property {boolean} byShelf One of the three shelves (the fallback).
 * @property {string|null} platform The platform of a platform section.
 * @property {number} count Games in it, off-shelf ones included.
 * @property {Array<*>} ids The games' ids, the shelf's cases first.
 * @property {number} row0 First shelf it stands on (0 is the top).
 * @property {number} row1 Last shelf.
 * @property {Array<{ row: number, z0: number, z1: number }>} spans Per shelf,
 *   the world z the section's cases cover.
 * @property {number} z0 World z of its left edge.
 * @property {number} z1 World z of its right edge.
 */

/**
 * The sections of a planned bookcase (`planBookcase`'s result).
 *
 * A platform section also counts that platform's games that are not on the
 * planks (the Playing game on the easel), as `count` and in `ids`.
 *
 * @param {{ shelfZ: number, rows: number, entries: Array }} plan
 * @returns {Section[]}
 */
export function bookcaseSections(plan) {
  const { rows } = plan
  const cases = plan.entries
    .filter((entry) => entry && entry.row >= 0)
    .map((entry) => ({
      id: entry.id,
      platform: platformOf(entry.item),
      row: entry.row,
      z: plan.shelfZ + entry.home[0],
      t: entry.size[0],
    }))
  const off = plan.entries.filter((entry) => entry && entry.row < 0)
  if (cases.length === 0) return []

  // Runs of one platform, then long runs alone and short neighbours pooled.
  const runs = []
  for (const c of cases) {
    const last = runs[runs.length - 1]
    if (last && last.platform === c.platform) last.cases.push(c)
    else runs.push({ platform: c.platform, cases: [c] })
  }
  let blocks = []
  for (const run of runs) {
    const long = run.cases.length >= MIN_RUN
    const last = blocks[blocks.length - 1]
    if (!long && last?.mixed) last.cases.push(...run.cases)
    else {
      blocks.push({
        platform: long ? run.platform : null,
        mixed: !long,
        cases: [...run.cases],
      })
    }
  }
  if (blocks.length > 1) {
    const kept = []
    blocks.forEach((block, i) => {
      if (block.mixed && block.cases.length < MIN_RUN) {
        if (kept.length) kept[kept.length - 1].cases.push(...block.cases)
        else blocks[i + 1].cases.unshift(...block.cases)
      } else kept.push(block)
    })
    blocks = kept
  }
  const mixedCount = blocks
    .filter((block) => block.mixed)
    .reduce((n, block) => n + block.cases.length, 0)
  let byShelf = false
  if (blocks.length > MAX_SECTIONS || mixedCount > cases.length / 2) {
    byShelf = true
    blocks = []
    for (let r = 0; r < rows; r++) {
      const list = cases.filter((c) => c.row === r)
      if (list.length) {
        blocks.push({
          platform: null,
          mixed: false,
          label: rowName(r, rows),
          key: `shelf-${ROW_IDS[r] ?? r + 1}`,
          cases: list,
        })
      }
    }
  }

  // Two sections of one platform are told apart by the shelf they start on.
  const seen = new Map()
  for (const b of blocks) {
    if (b.platform) seen.set(b.platform, (seen.get(b.platform) ?? 0) + 1)
  }
  const out = blocks.map((block) => {
    const rowsOf = block.cases.map((c) => c.row)
    const row0 = Math.min(...rowsOf)
    const row1 = Math.max(...rowsOf)
    const spans = []
    for (let r = row0; r <= row1; r++) {
      const list = block.cases.filter((c) => c.row === r)
      if (list.length) {
        spans.push({
          row: r,
          z0: Math.min(...list.map((c) => c.z - c.t / 2)),
          z1: Math.max(...list.map((c) => c.z + c.t / 2)),
        })
      }
    }
    const twin = block.platform && seen.get(block.platform) > 1
    const where = twin ? `, ${rowName(row0, rows).toLowerCase()}` : ''
    const label = block.label ?? (block.mixed ? 'Mixed' : block.platform)
    const id = block.mixed
      ? 'mixed'
      : byShelf
        ? block.key
        : `platform-${slug(block.platform)}${twin ? `-${ROW_IDS[row0] ?? row0 + 1}` : ''}`
    const ids = block.cases.map((c) => c.id)
    if (block.platform && !byShelf) {
      for (const entry of off) {
        if (platformOf(entry.item) === block.platform) ids.push(entry.id)
      }
    }
    return {
      id,
      label: `${label}${where}`,
      mixed: block.mixed,
      byShelf,
      platform: block.platform,
      count: ids.length,
      ids,
      row0,
      row1,
      spans,
      z0: Math.min(...spans.map((s) => s.z0)),
      z1: Math.max(...spans.map((s) => s.z1)),
    }
  })
  // Two sections of one platform that start on one shelf still need their own id.
  const used = new Map()
  for (const section of out) {
    const n = (used.get(section.id) ?? 0) + 1
    used.set(section.id, n)
    if (n > 1) {
      section.id = `${section.id}-${n}`
      section.label = `${section.label} (${n})`
    }
  }
  return out
}

/** The bookcase's whole width and every shelf, as a section-shaped extent. */
export function wholeBookcase(plan) {
  const half = plan.width / 2 + SIDE
  return {
    id: 'all',
    row0: 0,
    row1: plan.rows - 1,
    z0: plan.shelfZ - half,
    z1: plan.shelfZ + half,
  }
}

/**
 * The section a pick should move the camera to, or null to leave it where it
 * is. A game standing on the bookcase (not the easel's, not a loose case on
 * the TV stand) is in one section; the camera goes there unless it is on that
 * section already or on the whole bookcase (`all`), which holds every case.
 * From the whole room, a prop or another section, the pick first brings the
 * camera to the case's section.
 *
 * @param {object} options
 * @param {*} options.id The picked game's id.
 * @param {{ entries: Array }|null} options.plan `planBookcase`'s result.
 * @param {Section[]} options.sections
 * @param {string|null} options.target The camera's zoom target (null: the whole room).
 * @returns {Section|null}
 */
export function sectionForSelect({ id, plan, sections, target }) {
  if (target === 'all') return null
  const entry = plan?.entries.find((e) => e?.id === id)
  if (!entry || entry.mode !== 'stand') return null
  const section = sections.find((s) => s.ids.includes(id))
  return section && section.id !== target ? section : null
}
