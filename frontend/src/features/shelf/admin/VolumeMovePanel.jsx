import Panel from '../../../components/Panel.jsx'
import {
  FIELD_AUTO,
  FORM_PLAIN,
  LABEL,
  MUTED,
} from '../../../components/adminDataClasses.js'
import { ADMIN_VOLUME_MOVE } from '../../../components/comicAdminClasses.js'
import { volume as COPY } from '../../../content/adminVolume.js'
import VolumeStatusLine from './VolumeStatusLine.jsx'

/** The Move panel: pick another title and move the book there. State and writes live in `useAdminComicVolume`. */
export default function VolumeMovePanel({
  ids,
  volume,
  titles,
  target,
  setTarget,
  busy,
  moveTo,
  line,
  error,
}) {
  const others = titles.list.filter((row) => row.id !== volume.item_id)
  const titleWord = (row) =>
    row.is_public
      ? row.title
      : `${row.title} (${COPY.privateTag.toLowerCase()})`

  return (
    <Panel title={COPY.move.heading}>
      <p className={MUTED}>{COPY.move.line}</p>
      {titles.status === 'ready' && others.length === 0 && (
        <p className={MUTED}>{COPY.move.none}</p>
      )}
      {titles.status === 'ready' && others.length > 0 && (
        <form
          className={`admin-volume-move ${ADMIN_VOLUME_MOVE}`}
          onSubmit={moveTo}
        >
          <label htmlFor={`${ids}-move`} className={LABEL}>
            {COPY.move.select}
          </label>
          <select
            className={FIELD_AUTO}
            id={`${ids}-move`}
            value={target}
            onChange={(event) => setTarget(event.target.value)}
          >
            <option value="">{COPY.move.choose}</option>
            {others.map((row) => (
              <option key={row.id} value={row.id}>
                {titleWord(row)}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className={FORM_PLAIN}
            disabled={busy || target === ''}
          >
            {busy ? COPY.move.moving : COPY.move.submit}
          </button>
        </form>
      )}
      <VolumeStatusLine line={line} area="move" error={error} />
    </Panel>
  )
}
