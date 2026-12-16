import { adminCopy } from '../content/adminCopy.js'
import { statusWord } from '../lib/closetLooks.js'
import {
  LOOK_SWATCH_OFF,
  OUTFIT_SWATCH,
  WEEK_LOOK,
  WEEK_NAMES,
} from './closetClasses.js'
import { Swatch } from './OutfitSwatches.jsx'

const copy = adminCopy.closetLooks

/** The piece's name with what is wrong with it: "Charcoal overcoat (packed)". */
function nameOf(piece) {
  const word = statusWord(piece)
  const notes = [word, piece.in_wash ? copy.inWash : null]
    .filter(Boolean)
    .map((note) => note.toLowerCase())
  return notes.length ? `${piece.name} (${notes.join(', ')})` : piece.name
}

/**
 * A look's pieces as small squares and the names on one line. A piece that is
 * packed, listed or gone has a dimmed, dashed square and its status in words
 * beside the name; the squares are decoration.
 *
 * @param {object} props
 * @param {{slot: string, id: string, name: string, status?: string,
 *   available?: boolean, in_wash?: boolean, image: string|null,
 *   primary_hex: string|null}[]} props.garments A look's pieces or an
 *   outfit's tiles.
 */
export default function LookPieces({ garments }) {
  return (
    <div className={WEEK_LOOK}>
      <span className="inline-flex gap-1" aria-hidden="true">
        {garments.map((piece) => (
          <Swatch
            key={`${piece.slot}-${piece.id}`}
            garment={piece}
            className={`${OUTFIT_SWATCH} ${statusWord(piece) ? LOOK_SWATCH_OFF : ''}`}
          />
        ))}
      </span>
      <span className={WEEK_NAMES}>{garments.map(nameOf).join(', ')}</span>
    </div>
  )
}
