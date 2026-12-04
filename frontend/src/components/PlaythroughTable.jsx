import { PLAYTHROUGHS_TABLE, PLAYTHROUGHS_WRAP } from './adminPageClasses.js'
import { runWords, statusLabel } from '../lib/shelf.js'
import { DAY_YEAR as DAY } from '../lib/formatDate.js'

/**
 * One item's playthroughs, oldest first: number, started, finished,
 * outcome and the journal days its dates hold.
 *
 * Read-only here, on the public item page. The edit page wraps it in
 * `PlaythroughEditor`, which passes `renderRow` and `footer`; that editor
 * owns the admin class modules, so this file imports none (#727).
 *
 * @param {object} props
 * @param {Array<{number: number, started_on: string|null, finished_on: string|null, paused_on: string|null, outcome: string|null, journal_days: number, journal_minutes: number}>} props.runs
 * @param {string} [props.type] The item's type; a comic's runs are reads.
 * @param {(run: object) => import('react').ReactNode} [props.renderRow]
 *   Replaces the read-only row (a `<tr>` with its own key) and adds an
 *   Actions column.
 * @param {import('react').ReactNode} [props.footer] Below the table.
 */
export default function PlaythroughTable({ runs, type, renderRow, footer }) {
  const words = runWords(type)
  const sorted = [...runs].sort((a, b) => a.number - b.number)
  return (
    <div className="playthroughs">
      {sorted.length === 0 ? (
        <p className="muted">{words.noRuns}</p>
      ) : (
        <div className={`playthroughs-wrap ${PLAYTHROUGHS_WRAP}`}>
          <table className={`playthroughs-table ${PLAYTHROUGHS_TABLE}`}>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Started</th>
                <th scope="col">Finished</th>
                <th scope="col">Outcome</th>
                <th scope="col">Journal</th>
                {renderRow && (
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {sorted.map((run) =>
                renderRow ? (
                  renderRow(run)
                ) : (
                  <tr key={run.number}>
                    <td className="mono">{run.number}</td>
                    <td>{formatDay(run.started_on)}</td>
                    <td>{formatDay(run.finished_on)}</td>
                    <td>{outcomeLabel(run, type)}</td>
                    <td>{journalText(run)}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
      {footer}
    </div>
  )
}

/** "Oct 19, 2026", or a dash for a date the run never had. */
export function formatDay(value) {
  return value ? DAY.format(new Date(`${value}T00:00:00Z`)) : '—'
}

/** What became of the run; an open one is Playing or Paused. */
export function outcomeLabel(run, type) {
  if (run.outcome === 'finished') return 'Finished'
  if (run.outcome === 'abandoned') return 'Abandoned'
  return run.paused_on ? 'Paused' : statusLabel('active', type)
}

/** "6 days · 11 h", "1 day · 40 min", "2 days", or a dash with none. */
export function journalText(run) {
  const days = run.journal_days ?? 0
  if (days === 0) return '—'
  const dayText = `${days} ${days === 1 ? 'day' : 'days'}`
  const minutes = run.journal_minutes ?? 0
  if (minutes === 0) return dayText
  const time = minutes < 60 ? `${minutes} min` : `${Math.round(minutes / 60)} h`
  return `${dayText} · ${time}`
}
