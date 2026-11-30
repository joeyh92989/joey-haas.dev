import { useId, useState } from 'react'
import { adminCopy } from '../content/adminCopy.js'
import { WEEKDAY_DAY, WEEKDAY_LONG } from '../lib/formatDate.js'
import {
  closetCard,
  RULES_BODY,
  RULES_HEAD,
  RULES_PANEL,
  RULES_SUMMARY,
  RULES_TITLE,
  WEEK_NEED,
  WEEK_NEED_DAYS,
  WEEK_NEED_HEAD,
  WEEK_NEED_ITEM,
  WEEK_NEED_LIST,
  WEEK_NEED_NAME,
} from './closetClasses.js'
import { Swatch } from './OutfitSwatches.jsx'

const copy = adminCopy.closetWeek

/** "Tue, Thu": the days a piece is used, short. */
const shortDay = (iso) => WEEKDAY_DAY.format(new Date(iso)).split(',')[0]

/**
 * This week's pieces: what the week still needs, for laundry and bags,
 * grouped under the first day each is needed. Shut by default.
 *
 * @param {object} props
 * @param {ReturnType<typeof import('../lib/closetWeek.js').weekPieces>} props.pieces
 * @param {string} props.today The server's today.
 */
export default function WeekPieces({ pieces, today }) {
  const bodyId = useId()
  const [open, setOpen] = useState(false)
  const groups = []
  for (const piece of pieces) {
    const last = groups.at(-1)
    if (last?.day === piece.firstDay) last.pieces.push(piece)
    else groups.push({ day: piece.firstDay, pieces: [piece] })
  }
  return (
    <section className={`${closetCard} week-pieces ${RULES_PANEL}`}>
      <h2 className="m-0">
        <button
          type="button"
          className={`${RULES_HEAD} font-display text-[1.125rem] font-medium`}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
        >
          <span className={RULES_TITLE}>
            <span aria-hidden="true">{open ? '▾' : '▸'}</span>
            <span>{copy.piecesTitle}</span>
          </span>
          <span className={RULES_SUMMARY}>
            {copy.piecesSummary(pieces.length)}
          </span>
        </button>
      </h2>
      <div id={bodyId} hidden={!open} className={open ? RULES_BODY : undefined}>
        {open && (
          <>
            {groups.length === 0 && (
              <p className="m-0 text-[0.875rem]">{copy.piecesNone}</p>
            )}
            <div className={WEEK_NEED}>
              {groups.map((group) => (
                <section key={group.day}>
                  <h3 className={WEEK_NEED_HEAD}>
                    {group.day === today
                      ? copy.firstNeededToday
                      : copy.firstNeeded(
                          WEEKDAY_LONG.format(new Date(group.day)),
                        )}
                  </h3>
                  <ul className={WEEK_NEED_LIST}>
                    {group.pieces.map((piece) => (
                      <li key={piece.id} className={WEEK_NEED_ITEM}>
                        <span aria-hidden="true">
                          <Swatch garment={piece.tile} />
                        </span>
                        <span className={WEEK_NEED_NAME}>{piece.name}</span>
                        <span className={WEEK_NEED_DAYS}>
                          {piece.days.length === 1
                            ? copy.once
                            : piece.days.map(shortDay).join(', ')}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  )
}
