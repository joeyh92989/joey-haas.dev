import { imageUrl } from '../lib/closet.js'
import {
  BOARD,
  BOARD_COLUMN,
  BOARD_ROW,
  BOARD_ROW_ASIDE,
  PIECE,
  PIECE_GROUND,
  PIECE_IMG,
  PIECE_PIC,
  cutoutImg,
} from './closetClasses.js'

/** The colour families that have a --gc-* swatch token (styles/tokens.css). */
const FAMILIES = new Set([
  'black',
  'white',
  'grey',
  'navy',
  'blue',
  'green',
  'red',
  'orange',
  'yellow',
  'pink',
  'purple',
  'brown',
  'beige',
  'tan',
])

/** The slots that sit in the main column, top to bottom. */
const ROWS = [['outer', 'mid', 'top'], ['bottom'], ['shoes']]

/**
 * Splits an outfit's pieces into the board's rows (outer, mid and top share
 * the first, then bottom, then shoes) and the accessories beside them. A
 * slot the board does not know about rides with the accessories, so no
 * piece is ever dropped. The rows keep DOM order top to bottom.
 *
 * @param {{slot: string}[]} garments
 * @returns {{rows: object[][], aside: object[]}}
 */
export function boardLayout(garments) {
  const known = new Set(ROWS.flat())
  const rows = ROWS.map((slots) =>
    slots.flatMap((slot) => garments.filter((g) => g.slot === slot)),
  ).filter((row) => row.length > 0)
  const aside = garments.filter((g) => !known.has(g.slot))
  return { rows, aside }
}

/**
 * One piece's picture: the photo when there is one, else the piece's own
 * colour (the tagger's data, not a theme colour). A vendor-coloured piece
 * carries no hex, so its colour family picks a --gc-* token; only a piece with
 * no colour known gets the neutral ground; its name is written beside
 * the picture either way, so the picture itself is decoration. `className`
 * is the frame (the board's tile, or a row's picture). A cutout is contained
 * with padding, and a dark garment's sits on a light chip in the dark theme
 * (#852); `inset` is the chip's step ('tile', or 'row' for a row's picture).
 */
export function Picture({
  piece,
  size,
  className = PIECE_PIC,
  inset = 'tile',
}) {
  const src = imageUrl(piece, { size })
  if (src) {
    return (
      <span className={`outfit-board-pic ${className} ${PIECE_GROUND.none}`}>
        <img
          className={`${PIECE_IMG} ${cutoutImg(piece, inset)}`.trim()}
          src={src}
          alt=""
          loading="lazy"
        />
      </span>
    )
  }
  const family =
    !piece.primary_hex && FAMILIES.has(piece.primary_color)
      ? piece.primary_color
      : undefined
  return (
    <span
      className={`outfit-board-pic ${className} ${PIECE_GROUND[family ?? 'none']}`}
      data-bare="true"
      data-family={family}
      style={piece.primary_hex ? { backgroundColor: piece.primary_hex } : null}
    />
  )
}

/**
 * An outfit as one small picture: outer and top over bottom over shoes,
 * accessories beside. Built client-side from the pieces' own images: no
 * server render, no background removal. Decoration for the alternatives
 * (the caller writes the names), so it has no controls and is hidden from
 * assistive tech. The full-size, interactive version is `OutfitRows`.
 *
 * @param {object} props
 * @param {object[]} props.garments Tiles: slot, id, name, image, primary_hex...
 */
export default function OutfitBoard({ garments }) {
  const { rows, aside } = boardLayout(garments)
  const piece = (tile) => (
    <span
      key={`${tile.slot}-${tile.id}`}
      className={`outfit-piece ${PIECE}`}
      data-slot={tile.slot}
      data-transient={tile.transient ? 'true' : undefined}
    >
      <Picture piece={tile} size="thumb" />
    </span>
  )
  return (
    <span
      className={`outfit-board ${BOARD}`}
      data-size="small"
      data-aside={aside.length > 0 ? 'true' : undefined}
      aria-hidden="true"
    >
      <span className={`outfit-board-main ${BOARD_COLUMN}`}>
        {rows.map((row) => (
          <span
            key={row[0].slot}
            className={`outfit-board-row ${BOARD_ROW}`}
            style={{ '--pieces': row.length }}
          >
            {row.map(piece)}
          </span>
        ))}
      </span>
      {aside.length > 0 && (
        <span className={`outfit-board-aside ${BOARD_COLUMN}`}>
          <span
            className={`outfit-board-row ${BOARD_ROW_ASIDE}`}
            style={{ '--pieces': 1 }}
          >
            {aside.map(piece)}
          </span>
        </span>
      )}
    </span>
  )
}
