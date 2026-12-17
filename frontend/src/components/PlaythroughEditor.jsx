import { useState } from 'react'
import PlaythroughTable, {
  journalText,
  outcomeLabel,
} from './PlaythroughTable.jsx'
import {
  PLAYTHROUGHS_ACTIONS,
  PLAYTHROUGHS_ADD_FORM,
} from './adminPageClasses.js'
import { PLAYTHROUGHS_NOTE } from './detailClasses.js'
import { runWords } from '../lib/shelf.js'
import {
  DANGER,
  FIELD_AUTO,
  FIELD_CELL,
  GHOST,
  LINK_BTN,
  FORM_PLAIN,
  SMALL,
} from './adminDataClasses.js'

/**
 * The edit page's playthroughs: `PlaythroughTable` with a row a run's dates
 * can be corrected in, a delete for a closed run, and a form to add a past
 * finished run. The status control is the only other writer
 * (`backend/shelf/playthroughs.py`), so this never opens or closes a run.
 *
 * Split from the table so the public item page does not download the admin
 * class modules (#727); only `features/shelf/admin/ItemPlaythroughs.jsx` (the `AdminItem` page) imports this file.
 *
 * @param {object} props
 * @param {Array<object>} props.runs As `PlaythroughTable`.
 * @param {string} [props.type] The item's type; a comic's runs are reads.
 * @param {boolean} [props.busy] - A write is in flight; the controls wait.
 * @param {(number: number, changes: object) => void} [props.onEdit]
 * @param {(number: number) => void} [props.onDelete]
 * @param {(run: {started_on: string|null, finished_on: string|null}) => Promise<boolean>|void} [props.onAdd]
 *   Resolves false when the run was refused; the form then stays open.
 */
export default function PlaythroughEditor({
  runs,
  type,
  busy = false,
  onEdit,
  onDelete,
  onAdd,
}) {
  return (
    <PlaythroughTable
      runs={runs}
      type={type}
      renderRow={(run) => (
        <EditableRow
          type={type}
          // Remount when the server's dates change, so the inputs
          // start from what was saved.
          key={`${run.number}-${run.started_on}-${run.finished_on}`}
          run={run}
          busy={busy}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      )}
      footer={<AddPast busy={busy} onAdd={onAdd} type={type} />}
    />
  )
}

function EditableRow({ run, type, busy, onEdit, onDelete }) {
  const words = runWords(type)
  const [started, setStarted] = useState(run.started_on ?? '')
  const [finished, setFinished] = useState(run.finished_on ?? '')
  const open = run.outcome == null
  const changes = {}
  if (started !== (run.started_on ?? '')) changes.started_on = started || null
  if (!open && finished !== (run.finished_on ?? ''))
    changes.finished_on = finished || null
  const dirty = Object.keys(changes).length > 0
  return (
    <tr>
      <td className="mono">{run.number}</td>
      <td>
        <input
          className={FIELD_CELL}
          type="date"
          aria-label={`Started, ${words.run} ${run.number}`}
          value={started}
          onChange={(event) => setStarted(event.target.value)}
        />
      </td>
      <td>
        {open ? (
          '—'
        ) : (
          <input
            className={FIELD_CELL}
            type="date"
            aria-label={`Finished, ${words.run} ${run.number}`}
            value={finished}
            onChange={(event) => setFinished(event.target.value)}
          />
        )}
      </td>
      <td>{outcomeLabel(run, type)}</td>
      <td>{journalText(run)}</td>
      <td className={`playthroughs-actions ${PLAYTHROUGHS_ACTIONS}`}>
        {dirty && (
          <button
            type="button"
            className={SMALL}
            disabled={busy}
            aria-label={`Save ${words.run} ${run.number}`}
            onClick={() => onEdit(run.number, changes)}
          >
            Save
          </button>
        )}
        {/* An open run leaves by status (Backlog drops it), not here. */}
        {!open && (
          <button
            type="button"
            className={DANGER}
            disabled={busy}
            aria-label={`Delete ${words.run} ${run.number}`}
            onClick={() => onDelete(run.number)}
          >
            Delete
          </button>
        )}
      </td>
    </tr>
  )
}

function AddPast({ busy, onAdd, type }) {
  const words = runWords(type)
  const [adding, setAdding] = useState(false)
  const [started, setStarted] = useState('')
  const [finished, setFinished] = useState('')
  if (!adding) {
    return (
      <p className={`playthroughs-add ${PLAYTHROUGHS_NOTE}`}>
        <button
          type="button"
          className={LINK_BTN}
          onClick={() => setAdding(true)}
        >
          {words.addPast}
        </button>
      </p>
    )
  }
  return (
    <div
      className={`playthroughs-add-form ${PLAYTHROUGHS_ADD_FORM}`}
      role="group"
      aria-label={words.pastRun}
    >
      <label>
        Started
        <input
          className={FIELD_AUTO}
          type="date"
          value={started}
          onChange={(event) => setStarted(event.target.value)}
        />
      </label>
      <label>
        Finished
        <input
          className={FIELD_AUTO}
          type="date"
          value={finished}
          onChange={(event) => setFinished(event.target.value)}
        />
      </label>
      <button
        type="button"
        className={FORM_PLAIN}
        disabled={busy}
        onClick={async () => {
          const saved = await onAdd({
            started_on: started || null,
            finished_on: finished || null,
          })
          // A refused run (a finish before its start, say) keeps the form
          // open with what was typed, under the page's error.
          if (saved === false) return
          setAdding(false)
          setStarted('')
          setFinished('')
        }}
      >
        Add
      </button>
      <button type="button" className={GHOST} onClick={() => setAdding(false)}>
        Cancel
      </button>
    </div>
  )
}
