import {
  ATTENTION,
  DATA_TD,
  SMALL,
  TH_ROW,
} from '../../../components/adminDataClasses.js'
import { adminCopy } from '../../../content/adminCopy.js'
import { runState, when } from './catalogueLib.js'

const copy = adminCopy.catalogue

export default function SourceRow({ source, busy, onRefreshStore }) {
  const run = source.last_run
  return (
    <tr>
      <th scope="row" className={TH_ROW}>
        {source.name}
        {source.needs_attention && (
          <span
            className={ATTENTION}
            role="img"
            aria-label={`Needs attention: ${source.consecutive_failures} failed runs in a row`}
          >
            !
          </span>
        )}
      </th>
      <td className={DATA_TD}>{when(run?.finished_at ?? run?.started_at)}</td>
      <td className={DATA_TD}>{run ? run.rows_seen : '—'}</td>
      <td className={DATA_TD}>
        {runState(run)}
        {source.needs_attention &&
          ` — ${source.consecutive_failures} failed runs in a row`}
        {run?.errors?.length > 0 && (
          <ul className="m-0 mt-1 list-none p-0 text-[0.8125rem] text-muted-foreground [overflow-wrap:anywhere]">
            {run.errors.map((entry, index) => (
              <li key={index}>
                <code className="[font-family:var(--font-mono)]">
                  {entry.code}
                </code>{' '}
                {entry.detail}
              </li>
            ))}
          </ul>
        )}
      </td>
      <td className={DATA_TD}>
        {source.kind === 'store' && (
          <button
            type="button"
            className={SMALL}
            disabled={busy}
            onClick={() => onRefreshStore(source.source)}
            aria-label={`Refresh ${source.name}`}
          >
            {copy.refresh}
          </button>
        )}
      </td>
    </tr>
  )
}
