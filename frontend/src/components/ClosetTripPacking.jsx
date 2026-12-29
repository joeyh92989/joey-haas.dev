import { adminCopy } from '../content/adminCopy.js'
import { categoryLabel, CATEGORIES, statLine } from '../lib/closet.js'
import { DAY } from '../lib/formatDate.js'
import {
  closetCard,
  WEEK_NOTE_ITEM,
  WEEK_SRC,
  WEEK_SRC_CHANGED,
} from './closetClasses.js'
import { DATA_CHECKBOX } from './adminDataClasses.js'
import { Swatch } from './OutfitSwatches.jsx'
import { GARMENT_NAME_TEXT } from './ui/garment-text.js'

const copy = adminCopy.closetTrips.detail

/** The backend's `SLOT_ORDER`: outer layers first, accessories last. */
export const SLOT_ORDER = [
  'outer',
  'mid',
  'top',
  'bottom',
  'shoes',
  'accessory',
]

const ROW =
  'grid min-h-14 grid-cols-[auto_auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-4 py-2 tap-phone'

/** The plural heading for a slot ("Tops"). */
const slotHeading = (slot) =>
  CATEGORIES.find((c) => c.value === slot)?.plural ??
  categoryLabel(slot) ??
  slot

/** "Mar 1, Mar 2": the days a piece is worn. */
const wornOn = (days) => days.map((day) => DAY.format(new Date(day))).join(', ')

/** The words under a piece that is no longer in the closet. */
const goneWords = (piece) =>
  ['packed', 'listed', 'gone', 'untagged'].includes(piece.status)
    ? copy.notInClosetStatus(statLine(piece))
    : copy.notInCloset

/**
 * One packing row. A piece in the closet has a checkbox; one that is not has
 * it only while ticked, so the count can be corrected.
 */
function PackingRow({ piece, onTick }) {
  const name = piece.name ?? copy.aPiece
  const gone = !piece.available
  const showBox = !gone || piece.checked
  const inner = (
    <>
      {showBox ? (
        <input
          type="checkbox"
          className={DATA_CHECKBOX}
          checked={piece.checked}
          aria-label={piece.checked ? copy.untick(name) : copy.tick(name)}
          onChange={(event) => onTick(piece.id, event.target.checked)}
        />
      ) : (
        <span className="size-6" aria-hidden="true" />
      )}
      <Swatch garment={piece} />
      <span className="grid min-w-0 gap-1">
        <span className={`${GARMENT_NAME_TEXT} [overflow-wrap:anywhere]`}>
          {name}
        </span>
        {piece.needs_washing && (
          // The --warn-text mono line, the same look as a changed day's.
          <span className={WEEK_SRC_CHANGED}>{copy.needsWashing}</span>
        )}
        {gone && <span className={WEEK_SRC}>{goneWords(piece)}</span>}
        {piece.days.length > 0 && (
          <span className={WEEK_SRC}>
            {copy.daysWorn}: {wornOn(piece.days)}
          </span>
        )}
      </span>
    </>
  )
  // The whole row is the target when there is a box to tick.
  return (
    <li className={closetCard}>
      {showBox ? (
        <label className={`${ROW} cursor-pointer`}>{inner}</label>
      ) : (
        <div className={ROW}>{inner}</div>
      )}
    </li>
  )
}

/** One line per slot that is too cold on some day, naming those days. */
function coldLines(dayPlans) {
  return ['outer', 'shoes'].flatMap((slot) => {
    const days = dayPlans
      .filter((plan) => plan.cold?.includes(slot))
      .map((plan) => plan.day)
    return days.length
      ? [copy.coldOn(copy.coldSubject[slot], wornOn(days))]
      : []
  })
}

/**
 * The packing list: the too-cold lines, then the pieces grouped by slot, each
 * with a checkbox and the days it is worn.
 *
 * @param {object} props
 * @param {{slot: string, items: object[]}[]} props.packing
 * @param {{day: string, cold?: string[]}[]} [props.dayPlans]
 * @param {(id: string, checked: boolean) => void} props.onTick
 */
export default function ClosetTripPacking({ packing, dayPlans = [], onTick }) {
  const known = (slot) => {
    const at = SLOT_ORDER.indexOf(slot)
    return at === -1 ? SLOT_ORDER.length : at
  }
  const groups = [...packing]
    .filter((group) => group.items.length > 0)
    .sort((a, b) => known(a.slot) - known(b.slot))
  if (groups.length === 0) return <p className="muted m-0">{copy.noPieces}</p>
  const cold = coldLines(dayPlans)
  return (
    <div className="grid gap-4">
      {cold.length > 0 && (
        <ul className="m-0 grid list-none gap-[0.35rem] p-0">
          {cold.map((line) => (
            <li key={line} className={WEEK_NOTE_ITEM}>
              {line}
            </li>
          ))}
        </ul>
      )}
      <div className="grid items-start gap-4 min-[900px]:grid-cols-2">
        {groups.map((group) => (
          <section key={group.slot} className="grid gap-2">
            <h2 className="m-0 font-display text-lg font-medium">
              {slotHeading(group.slot)}
            </h2>
            <ul className="m-0 grid list-none gap-2 p-0">
              {group.items.map((piece) => (
                <PackingRow key={piece.id} piece={piece} onTick={onTick} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}
