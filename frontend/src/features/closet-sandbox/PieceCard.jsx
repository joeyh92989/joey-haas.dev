import { CLOSET_SANDBOX as copy } from '../../content/closetSandbox.js'
import { cx } from '../../lib/cx.js'
import GarmentTile from './GarmentTile.jsx'
import {
  SANDBOX_MARK,
  SANDBOX_MARKS,
  SANDBOX_PIECE,
  SANDBOX_PIECE_BODY,
  SANDBOX_PIECE_META,
  SANDBOX_PIECE_NAME,
  SANDBOX_PIECE_STATE,
  SANDBOX_PIECE_STATUS,
  SANDBOX_PIECE_TILE,
  SANDBOX_PIECE_TOP,
  SANDBOX_PIECE_WHY,
  SANDBOX_SCORE,
  SANDBOX_STRUCK,
} from './sandboxClasses.js'

/** A state's mark: a word, with a glyph and a border style. */
export function Mark({ kind, glyph, children }) {
  return (
    <span className={cx(SANDBOX_MARK, SANDBOX_MARKS[kind])}>
      {glyph && <span aria-hidden="true">{glyph}</span>}
      {children}
    </span>
  )
}

/** Why a ruled-out piece is out, and what would hold it out anyway. */
function ruledOut(row, slot, day, constants) {
  const reason = {
    formality: () =>
      copy.out.formality({
        direction: row.direction,
        occasion: day.occasion,
        formality: row.piece.formality,
        lo: slot.range.used[0],
        hi: slot.range.used[1],
      }),
    season: () => copy.out.season({ min: constants.linen_min_low }),
    bike: () => copy.out.bike({ slot: slot.slot }),
  }[row.rule]()
  return [reason, row.stillOut && copy.anyway[row.stillOut]]
    .filter(Boolean)
    .join('. ')
}

/** How a piece that passed fits the slot's targets. */
function fit(row, constants) {
  const lines = [
    [
      row.warmthOff
        ? copy.fit.warmthOff(row.warmthOff)
        : copy.fit.warmthOnTarget,
      row.formalityOff
        ? copy.fit.formalityOff(row.formalityOff)
        : copy.fit.formalityOnTarget,
    ].join(', '),
    row.graphicPenalty && copy.fit.graphicTee(constants.graphic_penalty),
    ...row.letIn.map((rule) => copy.letIn[rule]),
  ]
  return `${lines.filter(Boolean).join('. ')}.`
}

/**
 * One piece of a needed slot: picked, ranked lower, or ruled out.
 *
 * @param {object} props
 * @param {import('../../lib/sandbox.js').Row} props.row
 * @param {import('../../lib/sandbox.js').Slot} props.slot
 * @param {{occasion: string}} props.day
 * @param {object} props.constants - The answers file's rule numbers.
 */
export default function PieceCard({ row, slot, day, constants }) {
  const { piece, status } = row
  const out = status === 'out'
  return (
    <li
      className={cx(SANDBOX_PIECE, SANDBOX_PIECE_STATUS[status])}
      data-status={status}
    >
      <GarmentTile
        piece={piece}
        className={cx(SANDBOX_PIECE_TILE, out && SANDBOX_STRUCK)}
      />
      <div className={SANDBOX_PIECE_BODY}>
        <div className={SANDBOX_PIECE_TOP}>
          <p className={SANDBOX_PIECE_NAME}>{piece.name}</p>
          <p className={SANDBOX_PIECE_META}>
            {copy.pieceMeta({
              color: piece.color_name,
              warmth: piece.warmth,
              formality: piece.formality,
            })}
          </p>
          <p className={SANDBOX_PIECE_STATE}>
            {status === 'picked' && (
              <Mark kind="picked" glyph={'\u2713'}>
                {copy.mark.picked}
              </Mark>
            )}
            {status === 'ranked' && (
              <Mark kind="ranked">{copy.mark.rank(row.rank, row.of)}</Mark>
            )}
            {out && (
              <Mark kind="out" glyph={'\u2715'}>
                {copy.mark.ruledOut(row.rule)}
              </Mark>
            )}
            {row.letIn.length > 0 && (
              <Mark kind="loosened">{copy.mark.loosened}</Mark>
            )}
          </p>
        </div>
        <p className={SANDBOX_PIECE_WHY}>
          {out ? (
            ruledOut(row, slot, day, constants)
          ) : (
            <>
              {fit(row, constants)}{' '}
              <span className={SANDBOX_SCORE}>{copy.fit.score(row.score)}</span>
            </>
          )}
        </p>
      </div>
    </li>
  )
}
