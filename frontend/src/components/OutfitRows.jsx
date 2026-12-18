import { adminCopy } from '../content/adminCopy.js'
import { categoryLabel } from '../lib/closet.js'
import { boardLayout, Picture } from './OutfitBoard.jsx'
import {
  GARMENT_STAT,
  PIECE_COLOR,
  pieceBtn,
  ROW,
  ROW_ACTS,
  ROW_ACTS_BESIDE,
  ROW_BESIDE,
  ROW_BTN,
  ROW_FB,
  ROW_NAME,
  ROW_PIC,
  ROW_SLOT,
  ROW_STATUS,
  ROW_TEXT,
  ROW_TOP,
  ROWS,
} from './closetClasses.js'

const copy = adminCopy.closetToday

/**
 * Today's outfit as rows, one per piece in board order (outer, mid, top,
 * bottom, shoes, then accessories and any slot the board does not know):
 * picture, slot, name, colour, qualifier, and the piece's own Swap and
 * Build around (or Save as owned for a piece not yet in the closet).
 *
 * Each row also has an answers slot and a status slot, both collapsed when
 * empty: `answers(tile)` and `status(tile)` render into them. They sit in the row so the answers read as the piece's
 * own and the phone layout can stack them under the text.
 *
 * @param {object} props
 * @param {object[]} props.garments Tiles: slot, id, name, image, primary_hex...
 * @param {string|null} [props.lockId] The piece the plan was built around.
 * @param {boolean} [props.busy]
 * @param {boolean} [props.saving]
 * @param {(tile: object) => void} [props.onLock] Not used when `readOnly`.
 * @param {(slot: string) => void} [props.onSwap] Not used when `readOnly`.
 * @param {() => void} [props.onSave] Not used when `readOnly`.
 * @param {(tile: object) => import('react').ReactNode} [props.answers]
 * @param {(tile: object) => import('react').ReactNode} [props.status]
 * @param {(tile: object) => import('react').ReactNode} [props.inFor] A mono
 *   qualifier under the usage line ("in for the ...").
 * @param {(tile: object) => string} [props.swapLabel] Swap's accessible
 *   name; the Week page adds the day.
 * @param {boolean} [props.actsBeside] The Week page's layout: Swap is a
 *   grid item of its own, beside the name on a phone. Default `false`.
 * @param {boolean} [props.canLock] Build around (and Save as owned) are
 *   offered; the Week page passes `false`, since a stored week row never
 *   holds a transient piece. Default `true`.
 * @param {boolean} [props.readOnly] A day shown without edits (the Week
 *   page's read): no Swap, Build around or Save as owned, so `onLock`,
 *   `onSwap` and `onSave` are not needed. The answers and status slots stay
 *   empty unless the caller fills them.
 */
export default function OutfitRows({
  garments,
  lockId = null,
  busy = false,
  saving = false,
  onLock,
  onSwap,
  onSave,
  answers,
  status,
  inFor,
  swapLabel,
  canLock = true,
  actsBeside = false,
  readOnly = false,
}) {
  const { rows, aside } = boardLayout(garments)
  const tiles = [...rows.flat(), ...aside]
  return (
    <div role="group" aria-label={copy.outfitBoard} className="outfit-rows">
      <ul className={`outfit-rows-list ${ROWS}`}>
        {tiles.map((tile) => {
          const locked = tile.id === lockId
          const actsNode = !readOnly && (
            <span
              className={`outfit-row-acts ${actsBeside ? ROW_ACTS_BESIDE : ROW_ACTS}`}
            >
              <button
                type="button"
                className={`${pieceBtn} ${ROW_BTN}`}
                aria-label={
                  swapLabel?.(tile) ?? `${copy.swap} the ${tile.name}`
                }
                disabled={busy}
                onClick={() => onSwap(tile.slot)}
              >
                {copy.swap}
              </button>
              {!canLock ? null : tile.transient ? (
                <button
                  type="button"
                  className={`${pieceBtn} ${ROW_BTN}`}
                  disabled={saving || busy}
                  onClick={onSave}
                >
                  {saving ? copy.saving : copy.saveAsOwned}
                </button>
              ) : (
                <button
                  type="button"
                  className={`${pieceBtn} ${ROW_BTN}`}
                  aria-pressed={locked}
                  aria-label={`${locked ? copy.builtAround : copy.buildAround} the ${tile.name}`}
                  disabled={busy}
                  onClick={() => onLock(tile)}
                >
                  {locked ? copy.builtAround : copy.buildAround}
                </button>
              )}
            </span>
          )
          return (
            <li
              key={`${tile.slot}-${tile.id}`}
              className={`outfit-row ${ROW}${actsBeside ? ` ${ROW_BESIDE}` : ''}`}
              data-acts={actsBeside ? 'beside' : undefined}
              data-slot={tile.slot}
              data-locked={locked ? 'true' : undefined}
              data-transient={tile.transient ? 'true' : undefined}
            >
              <Picture piece={tile} className={ROW_PIC} inset="row" />
              <div className={`outfit-row-text ${ROW_TEXT}`}>
                <span className={`outfit-row-top ${ROW_TOP}`}>
                  <span className={`outfit-row-slot ${ROW_SLOT}`}>
                    {categoryLabel(tile.slot) ?? tile.slot}
                  </span>
                  <span className={`outfit-row-name ${ROW_NAME}`}>
                    {tile.name}
                  </span>
                </span>
                {!tile.image && tile.color_name && (
                  <span className={`outfit-row-color ${PIECE_COLOR}`}>
                    {tile.color_name}
                  </span>
                )}
                <span className={`outfit-row-stat ${GARMENT_STAT}`}>
                  {tile.qualifier}
                </span>
                {inFor?.(tile)}
                {!actsBeside && actsNode}
              </div>
              {actsBeside && actsNode}
              <div className={`outfit-row-fb ${ROW_FB}`}>{answers?.(tile)}</div>
              <div className={`outfit-row-status ${ROW_STATUS}`}>
                {status?.(tile)}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
