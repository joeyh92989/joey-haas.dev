import { useId } from 'react'
import { CLOSET_SANDBOX as copy } from '../../content/closetSandbox.js'
import GarmentTile from './GarmentTile.jsx'
import PieceCard, { Mark } from './PieceCard.jsx'
import {
  SANDBOX_FINE,
  SANDBOX_IDLE,
  SANDBOX_IDLE_ITEM,
  SANDBOX_IDLE_TILE,
  SANDBOX_LOOSE,
  SANDBOX_MONO,
  SANDBOX_PIECES,
  SANDBOX_SLOT,
  SANDBOX_SLOT_HEAD,
  SANDBOX_SLOT_TITLE,
} from './sandboxClasses.js'

/** The words' names for the lib's kinds of temperature and of layer reason. */
const SOURCE = {
  morning: ['morning', 'morningUnderCoat'],
  ride_in: ['rideIn', 'rideInUnderCoat'],
  afternoon: ['afternoon'],
  midday: ['midday'],
}
const LAYERS = {
  coat_and_mid: 'coatAndMid',
  coat: 'coat',
  mid: 'mid',
  swing: 'swing',
  none: 'none',
}

function matched({ kind, underCoat, temp, low, chill, under }) {
  const words = copy.matched[SOURCE[kind][underCoat ? 1 : 0]]
  return copy.matched.line(words({ t: temp, low, chill, under }))
}

function loosened(slot, constants) {
  const { strict, used } = slot.range
  return copy.loosened.body({
    min: constants.min_pool,
    plural: copy.slots[slot.slot].plural,
    steps: slot.loosened
      .map((step) =>
        step === 'formality'
          ? copy.loosened.stepFormality({
              lo: strict[0],
              hi: strict[1],
              lo2: used[0],
              hi2: used[1],
            })
          : copy.loosened.stepSeason,
      )
      .join(copy.loosened.joiner),
  })
}

function Slot({ slot, layers, day, constants }) {
  const id = useId()
  return (
    <section className={SANDBOX_SLOT} aria-labelledby={id}>
      <div className={SANDBOX_SLOT_HEAD}>
        <h3 id={id} className={SANDBOX_SLOT_TITLE}>
          {copy.slots[slot.slot].plural}
        </h3>
        {slot.needed ? (
          <span className={SANDBOX_MONO}>{copy.slotSummary(slot)}</span>
        ) : (
          <Mark kind="unneeded">{copy.slotNotNeeded}</Mark>
        )}
      </div>
      {slot.needed ? (
        <>
          <p className={SANDBOX_FINE}>{matched(slot.readFrom)}</p>
          {slot.loosened.length > 0 && (
            <p className={SANDBOX_LOOSE}>
              <b>{copy.loosened.heading}</b> {loosened(slot, constants)}
            </p>
          )}
          <ul className={SANDBOX_PIECES}>
            {slot.rows.map((row) => (
              <PieceCard
                key={row.piece.id}
                row={row}
                slot={slot}
                day={day}
                constants={constants}
              />
            ))}
          </ul>
        </>
      ) : (
        <>
          <p className={SANDBOX_FINE}>
            {copy.layers[LAYERS[layers.kind]](layers)}
          </p>
          <ul className={SANDBOX_IDLE}>
            {slot.rows.map(({ piece }) => (
              <li key={piece.id} className={SANDBOX_IDLE_ITEM}>
                <GarmentTile piece={piece} className={SANDBOX_IDLE_TILE} halo />
                {piece.name}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

/**
 * Every piece, slot by slot, with what the day made of it.
 *
 * @param {object} props
 * @param {object} props.view - `viewDay`'s result.
 * @param {{occasion: string}} props.day
 * @param {object} props.constants - The answers file's rule numbers.
 */
export default function Wardrobe({ view, day, constants }) {
  return (
    <div>
      <h2 className="sr-only">{copy.wardrobeHeading}</h2>
      <div>
        {view.slots.map((slot) => (
          <Slot
            key={slot.slot}
            slot={slot}
            layers={view.layers}
            day={day}
            constants={constants}
          />
        ))}
      </div>
    </div>
  )
}
