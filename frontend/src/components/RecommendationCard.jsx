import { BOX } from './addClasses.js'
import { btn } from './ui/button-looks.js'
import CoverImage from './CoverImage.jsx'
import { dayWords } from '../lib/releaseWords.js'
import { storeLabel } from '../lib/storeLines.js'
import { CHIP_LIST, CHIP_LIST_ITEM } from './chipClasses.js'
import {
  RADAR_BODY,
  RADAR_BUTTONS,
  RADAR_CARD,
  RADAR_COVER,
  RADAR_LIST,
  RADAR_STORES,
  REC_GENRES,
} from './playNextClasses.js'

// Mirrors FORMAT_WORDS in backend/physical_sources/limits.py.
const FORMAT_WORDS = {
  game_card: 'Full game on cartridge',
  game_key_card: 'Game-Key Card',
  code_in_box: 'Code in a box',
  disc: 'Disc',
}

/** The answers Radar offers; Discover adds Already own. */
const RADAR_ACTIONS = ['want', 'dismiss', 'skip']
export const DISCOVER_ACTIONS = ['want', 'dismiss', 'own', 'skip']

const ACTION_WORDS = {
  want: { label: 'Want', named: (title) => `Want ${title}` },
  dismiss: {
    label: 'Not interested',
    named: (title) => `Not interested in ${title}`,
  },
  own: { label: 'Already own', named: (title) => `Already own ${title}` },
  skip: { label: 'Skip', named: (title) => `Skip ${title}` },
}

function StoreLine({ line, lines }) {
  // Only a pre-order line has a window worth naming.
  const closes =
    line.availability === 'preorder' && line.preorder_closes_at
      ? `, pre-orders close ${dayWords(line.preorder_closes_at)}`
      : ''
  return (
    <li>
      <a href={line.url} target="_blank" rel="noreferrer">
        {storeLabel(line, lines)}
      </a>
      {line.price ? ` · ${line.price} ${line.currency}` : ''}
      {closes}
    </li>
  )
}

/**
 * One suggestion from Radar or Discover: cover, title, when · platform ·
 * format, the reasons, what it is based on, the store lines, and the
 * owner's answers, each button named for its game.
 */
export default function RecommendationCard({
  row,
  when,
  busy,
  onAnswer,
  actions = RADAR_ACTIONS,
  level = 3,
}) {
  const Title = `h${level}`
  const format = row.physical_format
    ? FORMAT_WORDS[row.physical_format]
    : row.format_note
  const basedOn = row.based_on_titles ?? []
  const genres = row.genres ?? []
  return (
    <article className={`${BOX} radar-card ${RADAR_CARD}`}>
      <span className={`radar-cover ${RADAR_COVER}`}>
        <CoverImage src={row.cover_url} type="game" alt="" />
      </span>
      <div className={`radar-body ${RADAR_BODY}`}>
        <Title>{row.title}</Title>
        <p className="muted">
          {[when, row.platform, format].filter(Boolean).join(' · ')}
        </p>
        {row.reasons.length > 0 && (
          <ul className={`radar-reasons ${RADAR_LIST}`}>
            {row.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        )}
        {basedOn.length > 0 && (
          <p className="muted">Based on: {basedOn.join(', ')}</p>
        )}
        {genres.length > 0 && (
          <ul
            className={`chip-list rec-genres ${CHIP_LIST} ${REC_GENRES}`}
            aria-label="Genres"
          >
            {genres.map((genre) => (
              <li key={genre} className={CHIP_LIST_ITEM}>
                {genre}
              </li>
            ))}
          </ul>
        )}
        {row.store_lines.length > 0 && (
          <ul className={`radar-stores ${RADAR_STORES}`}>
            {row.store_lines.map((line, index) => (
              <StoreLine
                key={`${line.url}-${index}`}
                line={line}
                lines={row.store_lines}
              />
            ))}
          </ul>
        )}
        <div className={`radar-actions ${RADAR_BUTTONS}`}>
          {actions.map((action) => (
            <button
              key={action}
              type="button"
              className={btn('plain', 'sm')}
              disabled={busy}
              aria-label={ACTION_WORDS[action].named(row.title)}
              onClick={() => onAnswer(row, action)}
            >
              {ACTION_WORDS[action].label}
            </button>
          ))}
        </div>
      </div>
    </article>
  )
}
