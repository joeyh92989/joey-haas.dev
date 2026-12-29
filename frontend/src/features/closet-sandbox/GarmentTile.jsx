import { cx } from '../../lib/cx.js'
import { drawingColors } from '../../lib/sandbox.js'
import { SANDBOX_TILE } from './sandboxClasses.js'

// One drawing per garment type, on an 80x80 box, filled with the piece's own
// colour. `lines` are the seams and buttons, drawn over it unfilled.

const LONG =
  'M30 10 L18 15 L8 42 L6 63 L15 65 L20 42 L21 70 H59 L60 42 L65 65 L74 63 L72 42 L62 15 L50 10'

const dots = (d, width) => <path d={d} strokeWidth={width} />

const shirt = (lines) => ({ body: `${LONG} L40 19 Z`, lines })
const COLLAR = 'M30 10 L34 23 L40 19 L46 23 L50 10'

const TEE =
  'M28 12 L18 16 L6 28 L14 39 L21 34 V68 H59 V34 L66 39 L74 28 L62 16 L52 12 Q40 22 28 12 Z'

const trousers = (detail) => ({
  body: 'M25 6 H55 L60 75 H46 L40 28 L34 75 H20 Z',
  lines: <path d={`M25 12 H55 M40 12 V28 ${detail}`} />,
})

const SHAPES = {
  tee: { body: TEE },
  graphicTee: {
    body: TEE,
    lines: (
      <>
        <circle cx="45" cy="38" r="4.5" />
        <path d="M41 41 L30 50 M41.5 36 L31 43 M44 43 L36 52" />
      </>
    ),
  },
  shirt: shirt(
    <>
      <path d={`${COLLAR} M40 19 V70`} />
      {dots('M40 30 v.1 M40 41 v.1 M40 52 v.1 M40 63 v.1', 2.6)}
    </>,
  ),
  plaid: shirt(
    <>
      <path d="M21 34 H59 M21 52 H59 M30 22 V70 M50 22 V70" opacity=".7" />
      <path d={`${COLLAR} M40 19 V70`} />
    </>,
  ),
  turtleneck: {
    body: 'M32 5 H48 V14 L62 18 L72 42 L74 63 L65 65 L60 42 L59 70 H21 L20 42 L15 65 L6 63 L8 42 L18 18 L32 14 Z',
    lines: <path d="M32 10 H48 M21 65 H59 M32 14 Q40 18 48 14" />,
  },
  cardigan: {
    body: `${LONG} L40 38 Z`,
    lines: (
      <>
        <path d="M30 10 L37 38 V70 M50 10 L43 38 V70 M21 65 H37 M43 65 H59" />
        {dots('M40 46 v.1 M40 55 v.1 M40 64 v.1', 3)}
      </>
    ),
  },
  fleece: {
    body: 'M31 6 H49 L50 12 L62 16 L72 42 L74 63 L65 65 L60 42 L59 70 H21 L20 42 L15 65 L6 63 L8 42 L18 16 L30 12 Z',
    lines: <path d="M40 6 V70 M30 12 Q40 17 50 12 M46 30 H55 M21 64 H59" />,
  },
  blazer: {
    body: `${LONG} L40 40 Z`,
    lines: (
      <>
        <path d="M30 10 L28 24 L33 26 L40 40 L47 26 L52 24 L50 10 M40 40 V70 M24 54 H33 M47 54 H56" />
        {dots('M40 49 v.1', 3)}
      </>
    ),
  },
  parka: {
    body: 'M26 18 Q26 3 40 3 Q54 3 54 18 L63 21 L74 44 L75 62 L65 64 L61 46 L61 75 H19 L19 46 L15 64 L5 62 L6 44 L17 21 Z',
    lines: (
      <path d="M30 18 Q40 8 50 18 M40 18 V75 M19 34 H61 M19 47 H61 M19 60 H61" />
    ),
  },
  overcoat: {
    body: 'M31 5 L20 10 L10 36 L8 58 L17 60 L22 38 L20 77 H60 L58 38 L63 60 L72 58 L70 36 L60 10 L49 5 L40 28 Z',
    lines: (
      <>
        <path d="M31 5 L28 19 L33 21 L40 34 L47 21 L52 19 L49 5 M40 34 V77 M25 56 H33 M47 56 H55" />
        {dots('M36 42 v.1 M44 42 v.1 M36 52 v.1 M44 52 v.1', 2.8)}
      </>
    ),
  },
  field: {
    body: `${LONG} L40 19 Z`,
    lines: (
      <path
        d={`${COLLAR} M40 19 V70 M21 46 H59 M25 29 H34 V38 H25 Z M46 29 H55 V38 H46 Z M24 52 H35 V63 H24 Z M45 52 H56 V63 H45 Z`}
      />
    ),
  },
  shorts: {
    body: 'M21 16 H59 L66 54 H43 L40 34 L37 54 H14 Z',
    lines: (
      <path d="M22 23 H58 M40 23 V34 M25 24 Q26 31 20 33 M55 24 Q54 31 60 33" />
    ),
  },
  jeans: trousers(
    'M27 13 Q28 21 23 22 M53 13 Q52 21 57 22 M21 70 H34 M46 70 H59',
  ),
  chinos: trousers('M30 13 L28 22 M50 13 L52 22 M27 30 V74 M53 30 V74'),
  wide: {
    body: 'M26 6 H54 L70 75 H45 L40 28 L35 75 H10 Z',
    lines: <path d="M26 12 H54 M40 12 V28 M33 14 L22 74 M47 14 L58 74" />,
  },
  sneaker: {
    body: 'M8 52 Q7 40 13 34 L22 34 Q24 41 30 42 L42 30 L60 46 Q73 48 73 58 V63 H8 Z',
    lines: (
      <path d="M8 57 H73 M33 40 L39 45 M37 36 L43 41 M41 32 L47 37 M60 46 Q58 52 62 57" />
    ),
  },
  boot: {
    body: 'M20 10 H44 L44 38 L62 46 Q72 50 72 59 V68 H20 Z',
    lines: (
      <path d="M20 62 H72 M34 62 V68 M20 16 H44 M36 26 H44 M36 33 H44 M40 40 L47 43" />
    ),
  },
  loafer: {
    body: 'M7 54 Q7 42 15 41 L32 43 Q42 43 50 49 Q72 51 73 60 V65 H7 Z',
    lines: (
      <path d="M7 60 H73 M7 60 V65 M22 60 V65 M32 43 Q34 50 46 53 M36 44 L42 52" />
    ),
  },
}

/** Which drawing each piece of the invented wardrobe takes, by its id. */
const DRAW = {
  parka: 'parka',
  overcoat: 'overcoat',
  'field-jacket': 'field',
  cardigan: 'cardigan',
  fleece: 'fleece',
  blazer: 'blazer',
  tee: 'tee',
  'graphic-tee': 'graphicTee',
  linen: 'shirt',
  oxford: 'shirt',
  flannel: 'plaid',
  turtleneck: 'turtleneck',
  shorts: 'shorts',
  jeans: 'jeans',
  chinos: 'chinos',
  trousers: 'wide',
  sneakers: 'sneaker',
  boots: 'boot',
  loafers: 'loafer',
}

/**
 * A piece's picture on its tile. Decorative: the name is text beside it.
 *
 * @param {object} props
 * @param {{id: string, primary_hex: string}} props.piece
 * @param {string} [props.className] - The tile's size and state.
 * @param {boolean} [props.halo] - Clear tile colour around the outline, for a
 *   drawing over a hatched tile.
 */
export default function GarmentTile({ piece, className, halo }) {
  const shape = SHAPES[DRAW[piece.id]]
  const { outline, detail } = drawingColors(piece.primary_hex)
  return (
    <span className={cx(SANDBOX_TILE, className)} aria-hidden="true">
      {shape && (
        <svg
          viewBox="0 0 80 80"
          aria-hidden="true"
          focusable="false"
          fill={piece.primary_hex}
          stroke={outline}
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        >
          {halo && (
            <path
              d={shape.body}
              stroke="var(--cutout-chip)"
              strokeWidth="8"
              fill="var(--cutout-chip)"
              fillOpacity="1"
            />
          )}
          <path d={shape.body} />
          {shape.lines && (
            <g fill="none" stroke={detail} strokeWidth="1.6">
              {shape.lines}
            </g>
          )}
        </svg>
      )}
    </span>
  )
}
