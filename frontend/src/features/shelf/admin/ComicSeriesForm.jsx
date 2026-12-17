import Panel from '../../../components/Panel.jsx'
import TagPicker from '../../../components/TagPicker.jsx'
import {
  DATA_CHECKBOX,
  FIELD,
  FORM_ACTIONS,
  FORM_GRID,
  LABEL,
  MUTED,
  FORM_PRIMARY,
  TEXTAREA,
} from '../../../components/adminDataClasses.js'
import { COMIC_PRIVATE } from '../../../components/comicAdminClasses.js'
import { adminCopy } from '../../../content/adminCopy.js'
import { spine } from '../../../content/spine.js'
import { statusMoves } from '../../../lib/statusMoves.js'

const COPY = spine.comics.admin

/** The comic series form: fields, status, notes, tags and Save. State and writes live in `useAdminComic`. */
export default function ComicSeriesForm({
  item,
  form,
  setForm,
  set,
  comic,
  runBusy,
  changeStatus,
  save,
  saving,
  savedAt,
}) {
  return (
    <Panel title={COPY.series}>
      <form className={FORM_GRID} onSubmit={save}>
        <label htmlFor="title" className={LABEL}>
          {adminCopy.comic.title}
        </label>
        <input
          className={FIELD}
          id="title"
          value={form.title}
          onChange={set('title')}
          required
        />

        <label htmlFor="status" className={LABEL}>
          {adminCopy.comic.status}
        </label>
        <select
          className={FIELD}
          id="status"
          value={item.status}
          disabled={runBusy}
          onChange={(event) => changeStatus(event.target.value)}
        >
          {statusMoves(item).map((entry) => (
            <option key={entry.status} value={entry.status}>
              {entry.name}
            </option>
          ))}
        </select>
        {comic && comic.status !== item.status && (
          <p className={MUTED}>
            The public page shows {spine.comics.status[comic.status]}: every
            issue I own is read.
          </p>
        )}
        {comic && comic.caught_up && (
          <p className={MUTED}>
            The public page shows {spine.comics.caughtUp}: every issue I own is
            read, and the run is not complete.
          </p>
        )}

        <label htmlFor="rating" className={LABEL}>
          {adminCopy.comic.rating}
        </label>
        <input
          className={FIELD}
          id="rating"
          type="number"
          min="1"
          max="10"
          value={form.rating}
          onChange={set('rating')}
        />

        <label htmlFor="favorite" className={LABEL}>
          {adminCopy.comic.favorite}
        </label>
        <input
          className={DATA_CHECKBOX}
          id="favorite"
          type="checkbox"
          checked={form.favorite}
          onChange={set('favorite')}
        />

        <label htmlFor="following" className={LABEL}>
          {adminCopy.comic.following}
        </label>
        <input
          className={DATA_CHECKBOX}
          id="following"
          type="checkbox"
          checked={form.following}
          onChange={set('following')}
        />

        <label htmlFor="is_public" className={LABEL}>
          {adminCopy.comic.isPublic}
        </label>
        <input
          className={DATA_CHECKBOX}
          id="is_public"
          type="checkbox"
          checked={form.is_public}
          onChange={set('is_public')}
        />

        <label htmlFor="notes" className={LABEL}>
          {adminCopy.comic.notes}{' '}
          <span className={`comic-private ${COMIC_PRIVATE}`}>
            {COPY.privateTag}
          </span>
        </label>
        <textarea
          className={TEXTAREA}
          id="notes"
          rows="3"
          value={form.notes}
          onChange={set('notes')}
        />

        <TagPicker
          type="comic"
          value={form.tags}
          onChange={(tags) => setForm((current) => ({ ...current, tags }))}
        />

        <div className={FORM_ACTIONS}>
          <button type="submit" className={FORM_PRIMARY} disabled={saving}>
            {saving ? 'Saving…' : COPY.save}
          </button>
          {savedAt && (
            <span className={MUTED} role="status">
              {COPY.saved}
            </span>
          )}
        </div>
      </form>
    </Panel>
  )
}
