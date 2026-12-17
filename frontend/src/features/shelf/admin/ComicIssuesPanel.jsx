import Panel from '../../../components/Panel.jsx'
import {
  FIELD_AUTO,
  FORM_PLAIN,
  LABEL,
  MUTED,
} from '../../../components/adminDataClasses.js'
import {
  ADMIN_COMIC_ADD,
  ADMIN_COMIC_SUM,
  COMIC_HINT,
} from '../../../components/comicAdminClasses.js'
import { spine } from '../../../content/spine.js'

const COPY = spine.comics.admin

/** The comic Issues panel: the summary line, the add-issue form and its hints. State and writes live in `useAdminComic`. */
export default function ComicIssuesPanel({
  run,
  comic,
  addNumber,
  setAddNumber,
  adding,
  addIssue,
  addError,
}) {
  return (
    <Panel title={COPY.issues}>
      {run && (
        <p className={`admin-comic-sum ${ADMIN_COMIC_SUM}`}>
          {COPY.issuesLine(
            run.owned,
            run.released,
            comic?.read ?? run.read,
            run.missing,
          )}
        </p>
      )}
      <form
        className={`admin-comic-add ${ADMIN_COMIC_ADD}`}
        onSubmit={addIssue}
        noValidate
      >
        <label htmlFor="add-issue" className={LABEL}>
          {COPY.addLabel}
        </label>
        <input
          className={FIELD_AUTO}
          id="add-issue"
          type="number"
          min="1"
          max="9999"
          inputMode="numeric"
          aria-describedby="add-issue-hint"
          value={addNumber}
          onChange={(event) => setAddNumber(event.target.value)}
        />
        <button
          type="submit"
          className={FORM_PLAIN}
          disabled={adding || addNumber === ''}
        >
          {COPY.add}
        </button>
      </form>
      <p id="add-issue-hint" className={`${MUTED} comic-hint ${COMIC_HINT}`}>
        {COPY.addHint}
      </p>
      {addError && (
        <p className="admin-error" role="alert">
          {addError}
        </p>
      )}
      <p className={`${MUTED} comic-hint ${COMIC_HINT}`}>{COPY.issuesHint}</p>
    </Panel>
  )
}
