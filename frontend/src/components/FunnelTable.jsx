import { useId, useState } from 'react'
import { adminCopy } from '../content/adminCopy.js'
import { OCCASION_LABELS, funnelTable } from '../lib/closet.js'
import { TABLE_WRAP } from './adminDataClasses.js'
import {
  closetCard,
  FUNNEL_BADGE,
  FUNNEL_CUT,
  FUNNEL_FOOT,
  FUNNEL_MUTED,
  FUNNEL_NOTE,
  FUNNEL_POOL,
  FUNNEL_RELAXED,
  FUNNEL_SHORT,
  FUNNEL_TABLE,
  FUNNEL_TD,
  FUNNEL_TH_COL,
  FUNNEL_TH_ROW,
  RULES_BODY,
  RULES_HEAD,
  RULES_PANEL,
  RULES_SUMMARY,
  RULES_TITLE,
} from './closetClasses.js'

const copy = adminCopy.closetToday.funnel

function rowText(row, occasion) {
  if (row.kind === 'total') return { label: copy.total }
  if (row.kind === 'pool') return { label: copy.pool }
  if (row.kind === 'relaxed') {
    const step = copy.relaxedSteps[row.key]
    return {
      label: step.label,
      note: step.note && row.numbers.low ? step.note(row.numbers) : null,
    }
  }
  const rule = copy.rules[row.key]
  return {
    label: rule.label(
      row.key === 'formality'
        ? (OCCASION_LABELS[occasion] ?? occasion ?? '')
        : row.numbers,
    ),
    note: rule.note ? rule.note(row.numbers) : null,
  }
}

const tone = (kind) =>
  kind === 'pool'
    ? FUNNEL_POOL
    : kind === 'relaxed'
      ? FUNNEL_RELAXED
      : FUNNEL_MUTED

function Cell({ row, cell }) {
  if (row.kind === 'pool') {
    if (cell.fixed)
      return (
        <td className={`${FUNNEL_TD} ${FUNNEL_POOL}`}>
          {cell.fixed === 'lock' ? copy.builtAround : copy.fromPhoto}
        </td>
      )
    return (
      <td className={`${FUNNEL_TD} ${FUNNEL_POOL}`}>
        {cell.count}
        {cell.short && (
          <span className={FUNNEL_SHORT}>
            {copy.short}
            <span className="sr-only"> ({copy.underMinimum})</span>
          </span>
        )}
      </td>
    )
  }
  if (!cell) {
    // A relaxed row is blank where the slot did not relax that step.
    if (row.kind === 'relaxed')
      return <td className={`${FUNNEL_TD} ${FUNNEL_MUTED}`} />
    return (
      <td className={`${FUNNEL_TD} ${FUNNEL_MUTED}`}>
        <span aria-hidden="true">–</span>
        <span className="sr-only">{copy.doesNotApply}</span>
      </td>
    )
  }
  const cut = row.kind === 'stage' && cell.cut > 0
  let tone = FUNNEL_MUTED
  if (row.kind === 'relaxed') tone = FUNNEL_RELAXED
  else if (cut) tone = FUNNEL_CUT
  return (
    <td className={`${FUNNEL_TD} ${tone}`}>
      {cell.count}
      {cut && <span className="sr-only">{copy.cutBy(cell.cut)}</span>}
    </td>
  )
}

/**
 * The funnel as a table: rules down the side, slots across. Pure: it takes
 * the plan's `funnel` (and the occasion for the "fits Office" row), so What-if
 * (#564) can show a funnel of its own. Renders nothing without one.
 *
 * @param {object} props
 * @param {object|null} props.funnel  `body.funnel`, per slot.
 * @param {string} [props.occasion]  The occasion key, for the formality row.
 */
export function FunnelTable({ funnel, occasion }) {
  const table = funnelTable({ funnel })
  if (!table) return null
  return (
    <div
      className={TABLE_WRAP}
      role="region"
      aria-label={copy.region}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a keyboard must be able to scroll this region (axe scrollable-region-focusable)
      tabIndex={0}
    >
      <table className={FUNNEL_TABLE}>
        <caption className="sr-only">{copy.caption}</caption>
        <thead>
          <tr>
            <th scope="col" className={FUNNEL_TH_ROW}>
              <span className="sr-only">{copy.ruleHeading}</span>
            </th>
            {table.slots.map((slot) => (
              <th key={slot.key} scope="col" className={FUNNEL_TH_COL}>
                {slot.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => {
            const { label, note } = rowText(row, occasion)
            const relaxed = row.kind === 'relaxed'
            return (
              <tr key={`${row.kind}-${row.key}`}>
                <th
                  scope="row"
                  className={`${FUNNEL_TH_ROW} ${tone(row.kind)}`}
                >
                  {label}
                  {relaxed && (
                    <span className={FUNNEL_BADGE}>{copy.relaxedBadge}</span>
                  )}
                  {note && <small className={FUNNEL_NOTE}>{note}</small>}
                </th>
                {row.cells.map((cell, i) => (
                  <Cell key={table.slots[i].key} row={row} cell={cell} />
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/**
 * The disclosure on Today: shut by default, hidden when the plan has no
 * funnel (a body from before it existed).
 *
 * @param {{plan: object|null}} props
 */
export default function FunnelPanel({ plan }) {
  const bodyId = useId()
  const [open, setOpen] = useState(false)
  const table = funnelTable(plan)
  if (!table) return null
  const { slots, relaxed } = table.summary
  return (
    <section className={`${closetCard} funnel-panel ${RULES_PANEL}`}>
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
            <span>{copy.title}</span>
          </span>
          <span className={RULES_SUMMARY}>{copy.summary(slots, relaxed)}</span>
        </button>
      </h2>
      {open && (
        <div id={bodyId} className={`${RULES_BODY} px-0`}>
          <FunnelTable funnel={plan.funnel} occasion={plan.occasion} />
          <p className={FUNNEL_FOOT}>{copy.stepsNote}</p>
        </div>
      )}
    </section>
  )
}
