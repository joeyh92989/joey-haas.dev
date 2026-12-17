import PlaythroughEditor from '../../../components/PlaythroughEditor.jsx'
import { ITEM_STATUS_CONTROL } from '../../../components/adminPageClasses.js'
import { FIELD_AUTO, LABEL } from '../../../components/adminDataClasses.js'
import { ITEM_PLAYTHROUGHS } from '../../../components/detailClasses.js'
import { adminCopy } from '../../../content/adminCopy.js'
import { apiFetch } from '../../../lib/api.js'
import { runWords } from '../../../lib/shelf.js'
import {
  setStatus as postStatus,
  statusMoves,
} from '../../../lib/statusMoves.js'

/** The status control and the runs (playthroughs) of one item. */
export default function ItemPlaythroughs({ item, runBusy, writeRuns }) {
  return (
    <section
      className={`item-playthroughs ${ITEM_PLAYTHROUGHS}`}
      aria-labelledby="playthroughs-heading"
    >
      <h2 id="playthroughs-heading">{runWords(item.type).runs}</h2>
      <p className={`item-status-control ${ITEM_STATUS_CONTROL}`}>
        <label htmlFor="status" className={LABEL}>
          {adminCopy.item.status}
        </label>
        <select
          className={FIELD_AUTO}
          id="status"
          value={item.status}
          disabled={runBusy}
          onChange={(event) =>
            writeRuns(() => postStatus(item.id, event.target.value))
          }
        >
          {statusMoves(item).map((entry) => (
            <option key={entry.status} value={entry.status}>
              {entry.name}
            </option>
          ))}
        </select>
      </p>
      <PlaythroughEditor
        type={item.type}
        runs={item.playthroughs ?? []}
        busy={runBusy}
        onEdit={(number, changes) =>
          writeRuns(() =>
            apiFetch(`/api/items/${item.id}/playthroughs/${number}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(changes),
            }),
          )
        }
        onDelete={(number) =>
          writeRuns(() =>
            apiFetch(`/api/items/${item.id}/playthroughs/${number}`, {
              method: 'DELETE',
            }),
          )
        }
        onAdd={(run) =>
          writeRuns(() =>
            apiFetch(`/api/items/${item.id}/playthroughs`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(run),
            }),
          )
        }
      />
    </section>
  )
}
