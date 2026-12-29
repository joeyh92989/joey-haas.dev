import { adminCopy } from '../content/adminCopy.js'
import { categoryLabel, OCCASION_LABELS, relaxedLines } from '../lib/closet.js'
import { WEEKDAY_DAY } from '../lib/formatDate.js'
import {
  btn,
  closetCard,
  WEEK_NOTE_ITEM,
  WEEK_NOTES,
  WEEK_SRC,
  WEEK_SRC_CHANGED,
} from './closetClasses.js'
import { SLOT_ORDER } from './ClosetTripPacking.jsx'
import { Swatch } from './OutfitSwatches.jsx'
import { GARMENT_NAME_TEXT } from './ui/garment-text.js'

const copy = adminCopy.closetTrips.detail

const SLOT_ROW =
  'grid min-h-11 grid-cols-[5rem_auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-2 max-[700px]:grid-cols-[auto_minmax(0,1fr)_auto]'

/** "Rain" or "Snow" after the temperatures: mono, in the page's ink. */
const WEATHER_WORD = 'font-mono text-[0.75rem] leading-[1.4] text-foreground'

/** One slot of a day: a piece with its Swap, or a gap with its Swap. */
function SlotRow({ plan, slot, piece, onSwap }) {
  const label = categoryLabel(slot) ?? slot
  const dayLabel = WEEKDAY_DAY.format(new Date(plan.day))
  return (
    <li className={SLOT_ROW}>
      <span className={`${WEEK_SRC} max-[700px]:col-span-3`}>{label}</span>
      {piece ? (
        <>
          <Swatch garment={piece} />
          <span className="grid min-w-0 gap-1">
            <span className={`${GARMENT_NAME_TEXT} [overflow-wrap:anywhere]`}>
              {piece.name ?? copy.aPiece}
            </span>
            {piece.swapped && <span className={WEEK_SRC}>{copy.swapped}</span>}
            {!piece.available && (
              <span className={WEEK_SRC}>{copy.notInCloset}</span>
            )}
            {plan.cold?.includes(slot) && (
              <span className={WEEK_SRC_CHANGED}>{copy.notWarm}</span>
            )}
          </span>
        </>
      ) : (
        <span className="col-span-2 text-[0.875rem] text-(--text-2)">
          {copy.gap(label.toLowerCase())}
        </span>
      )}
      <button
        type="button"
        className={btn('plain', 'sm')}
        aria-label={copy.swapSlot(label, dayLabel)}
        onClick={() => onSwap({ day: plan.day, dayLabel, slot, label, piece })}
      >
        {copy.swap}
      </button>
    </li>
  )
}

/** The line naming what is not warm enough on a day, or null. */
function coldLine({ cold = [], low, high }) {
  const slots = ['outer', 'shoes'].filter((slot) => cold.includes(slot))
  if (slots.length === 0) return null
  const subject = copy.coldSubject[slots.length > 1 ? 'both' : slots[0]]
  return copy.coldDay(subject, copy.temps(low, high))
}

/**
 * A day: occasion, temperatures and weather, the slots it has or lacks, then
 * the too-cold and relaxed notes.
 */
function DayCard({ plan, onSwap }) {
  const dayLabel = WEEKDAY_DAY.format(new Date(plan.day))
  const notes = [coldLine(plan), ...relaxedLines(plan)].filter(Boolean)
  const slots = SLOT_ORDER.flatMap((slot) => {
    const piece = plan.outfit.find((p) => p.slot === slot)
    if (piece) return [{ slot, piece }]
    return plan.gaps.includes(slot) ? [{ slot, piece: null }] : []
  })
  return (
    <li className={`${closetCard} grid gap-2 py-3`} aria-label={dayLabel}>
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4">
        <h2 className="m-0 font-display text-lg font-medium">{dayLabel}</h2>
        <span className="text-[0.875rem]">
          {OCCASION_LABELS[plan.occasion] ?? plan.occasion}
        </span>
        <span className={WEEK_SRC}>{copy.temps(plan.low, plan.high)}</span>
        {plan.wet && <span className={WEATHER_WORD}>{copy.rain}</span>}
        {plan.snow && <span className={WEATHER_WORD}>{copy.snow}</span>}
        {plan.gaps.length > 0 && (
          <span className={WEEK_SRC}>{copy.gapCount(plan.gaps.length)}</span>
        )}
      </header>
      <ul className="m-0 grid list-none p-0">
        {slots.map(({ slot, piece }) => (
          <SlotRow
            key={slot}
            plan={plan}
            slot={slot}
            piece={piece}
            onSwap={onSwap}
          />
        ))}
      </ul>
      {notes.length > 0 && (
        <ul className={WEEK_NOTES}>
          {notes.map((line) => (
            <li key={line} className={WEEK_NOTE_ITEM}>
              {line}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

/**
 * The Days tab: one card per day. A slot the day omits and does not list as a
 * gap is not drawn, so it has no Swap (the swap route refuses it).
 *
 * @param {object} props
 * @param {object[]} props.dayPlans
 * @param {(target: object) => void} props.onSwap
 */
export default function ClosetTripDays({ dayPlans, onSwap }) {
  return (
    <ol className="m-0 grid list-none gap-3 p-0">
      {dayPlans.map((plan) => (
        <DayCard key={plan.day} plan={plan} onSwap={onSwap} />
      ))}
    </ol>
  )
}
