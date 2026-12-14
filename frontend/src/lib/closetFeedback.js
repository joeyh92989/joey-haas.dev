// @ts-check
import { adminCopy } from '../content/adminCopy.js'
import { OCCASION_LABELS, relaxedLines } from './closet.js'

const copy = adminCopy.closetToday.answers

/**
 * The four answers for a piece, in row order. Only never-for carries an
 * occasion; the other three hold for today, so no day is sent.
 *
 * @param {string} occasion The occasion chip in view.
 * @returns {{kind: string, label: string}[]}
 */
export function answerKinds(occasion) {
  const name = OCCASION_LABELS[occasion] ?? occasion
  return [
    { kind: 'not_today', label: copy.notToday },
    { kind: 'never_for_occasion', label: copy.neverFor(name) },
    { kind: 'too_cold', label: copy.tooCold },
    { kind: 'too_warm', label: copy.tooWarm },
  ]
}

/**
 * The `POST /api/closet/feedback` body for one answer. `day` (the Week page's
 * future days) names the day a day-bound answer holds for; never-for holds
 * until removed, so it never carries one.
 */
export function feedbackBody(garmentId, kind, occasion, day) {
  if (kind === 'never_for_occasion')
    return { garment_id: garmentId, kind, occasion }
  return day
    ? { garment_id: garmentId, kind, day }
    : { garment_id: garmentId, kind }
}

const garmentsOf = (plan) => plan?.lead?.garments ?? []

/** slot -> the ids in it, for the lead of a plan. */
function bySlot(plan) {
  const slots = {}
  for (const g of garmentsOf(plan)) (slots[g.slot] ??= []).push(g.id)
  return slots
}

/**
 * The slots whose pieces differ between two plans' leads, in the lead's
 * order of first appearance (after, then before).
 */
export function changedSlots(before, after) {
  const was = bySlot(before)
  const now = bySlot(after)
  const order = [...Object.keys(now), ...Object.keys(was)]
  return [...new Set(order)].filter(
    (slot) => (was[slot] ?? []).join() !== (now[slot] ?? []).join(),
  )
}

/** The piece that came into `slot`, or null when the slot is now empty. */
export function newPiece(before, after, slot) {
  const was = new Set(bySlot(before)[slot] ?? [])
  return (
    garmentsOf(after).find((g) => g.slot === slot && !was.has(g.id)) ?? null
  )
}

/** "Few coats fit, so ..." for the steps `after` relaxed that `before` had not. */
function freshRelaxed(before, after) {
  const had = before?.relaxed ?? {}
  const fresh = {}
  for (const [slot, steps] of Object.entries(after?.relaxed ?? {})) {
    const added = steps.filter((s) => !(had[slot] ?? []).includes(s))
    if (added.length) fresh[slot] = added
  }
  return relaxedLines({ relaxed: fresh })
}

const slotWord = (slot) => copy.slotWords[slot] ?? slot

function otherSlots(before, after, slot) {
  const others = changedSlots(before, after).filter((s) => s !== slot)
  return others.length ? copy.alsoNew(others.map(slotWord).join(', ')) : null
}

/** What the row says after Needs wash and the re-plan (a hamper write, not a
 * feedback row, so it has no "you said" and no warmth tip). */
function describeWash(before, after, slot) {
  const laundry = adminCopy.closetLaundry
  const word = slotWord(slot)
  const gone = !garmentsOf(after).some((g) => g.slot === slot)
  const parts = [gone ? laundry.noOtherLine(word) : laundry.swappedLine(word)]
  parts.push(...freshRelaxed(before, after))
  const also = otherSlots(before, after, slot)
  if (also) parts.push(also)
  return { text: parts.join(' '), slots: changedSlots(before, after) }
}

/**
 * What the row says after an answer and the re-plan.
 *
 * @param {object} before The plan on screen when the answer was pressed.
 * @param {object} after The plan the re-plan returned.
 * @param {object} info
 * @param {string} info.kind The answer.
 * @param {string} info.slot The piece's slot.
 * @param {string} info.oldName The piece that was turned down.
 * @param {string} [info.occasion] For never-for, the occasion chip.
 * @param {boolean} [info.existed] The route answered 200: the row was there.
 * @returns {{text: string, slots: string[]}} The line, and every slot that changed.
 */
export function describeChange(
  before,
  after,
  { kind, slot, oldName, occasion, existed = false },
) {
  if (kind === 'needs_wash') return describeWash(before, after, slot)
  const slots = changedSlots(before, after)
  const said = copy.said[kind]
  const why =
    typeof said === 'function'
      ? said(OCCASION_LABELS[occasion] ?? occasion)
      : said
  const word = slotWord(slot)
  const gone = !garmentsOf(after).some((g) => g.slot === slot)
  let first
  if (existed) first = copy.already(oldName)
  else if (gone) first = copy.noOtherLine(word, why)
  else first = copy.swappedLine(word, why)
  const parts = [first]
  // Said once per slot the planner loosened a rule for, as the footnote does.
  parts.push(...freshRelaxed(before, after))
  if (!existed && (kind === 'too_cold' || kind === 'too_warm'))
    parts.push(copy.checkWarmth(oldName))
  const also = otherSlots(before, after, slot)
  if (also) parts.push(also)
  return { text: parts.join(' '), slots }
}

/**
 * What the row says after Undo: the piece is back, and any other slot the
 * undo moved.
 *
 * @param {object} before The plan on screen before Undo.
 * @param {object} after The plan the new re-plan returned.
 * @param {string} slot The piece's slot.
 * @param {string} oldId The piece that was turned down, to find it again.
 * @param {string} oldName Its name, for the line.
 */
export function undoText(before, after, slot, oldId, oldName) {
  const back = garmentsOf(after).some((g) => g.slot === slot && g.id === oldId)
  const parts = [copy.undone]
  if (back) parts.push(copy.isBack(oldName))
  const also = otherSlots(before, after, slot)
  if (also) parts.push(also)
  return parts.join(' ')
}
