import Panel from '../../../components/Panel.jsx'
import {
  FIELD,
  FORM_ACTIONS,
  FORM_GRID,
  LABEL,
  MUTED,
  FORM_PRIMARY,
  TEXTAREA,
} from '../../../components/adminDataClasses.js'
import { COMIC_FIELD_ERROR } from '../../../components/comicAdminClasses.js'
import { KIND_ORDER, volume as COPY } from '../../../content/adminVolume.js'
import { spine } from '../../../content/spine.js'

const KINDS = spine.comics.volume.kinds

/** The Facts panel: the label, kind, number, pages, ISBN and description form. State and writes live in `useAdminComicVolume`. */
export default function VolumeFactsPanel({
  ids,
  facts,
  factsError,
  factsSaved,
  savingFacts,
  set,
  saveFacts,
}) {
  const fieldError = (name) => factsError?.fields?.[name]
  const describe = (name) => ({
    'aria-invalid': fieldError(name) ? true : undefined,
    'aria-describedby': fieldError(name) ? `${ids}-${name}-error` : undefined,
  })
  const errorFor = (name) =>
    fieldError(name) && (
      <p
        id={`${ids}-${name}-error`}
        className={`admin-error comic-field-error ${COMIC_FIELD_ERROR}`}
        role="alert"
      >
        {fieldError(name)}
      </p>
    )
  const unplaced =
    factsError && Object.keys(factsError.fields ?? {}).length === 0
      ? factsError.message
      : null

  return (
    <Panel title={COPY.facts.heading}>
      <form className={FORM_GRID} onSubmit={saveFacts} noValidate>
        <label htmlFor={`${ids}-label`} className={LABEL}>
          {COPY.facts.label}
        </label>
        <input
          className={FIELD}
          id={`${ids}-label`}
          value={facts.label}
          onChange={set('label')}
          {...describe('label')}
        />
        {errorFor('label')}

        <label htmlFor={`${ids}-kind`} className={LABEL}>
          {COPY.facts.kind}
        </label>
        <select
          className={FIELD}
          id={`${ids}-kind`}
          value={facts.kind}
          onChange={set('kind')}
          {...describe('kind')}
        >
          {KIND_ORDER.map((value) => (
            <option key={value} value={value}>
              {KINDS[value]}
            </option>
          ))}
        </select>
        {errorFor('kind')}

        <label htmlFor={`${ids}-line_number`} className={LABEL}>
          {COPY.facts.number}
        </label>
        <input
          className={FIELD}
          id={`${ids}-line_number`}
          type="number"
          min="1"
          inputMode="numeric"
          value={facts.line_number}
          onChange={set('line_number')}
          {...describe('line_number')}
        />
        {errorFor('line_number')}

        <label htmlFor={`${ids}-pages`} className={LABEL}>
          {COPY.facts.pages}
        </label>
        <input
          className={FIELD}
          id={`${ids}-pages`}
          type="number"
          min="1"
          inputMode="numeric"
          value={facts.pages}
          onChange={set('pages')}
          {...describe('pages')}
        />
        {errorFor('pages')}

        <label htmlFor={`${ids}-isbn`} className={LABEL}>
          {COPY.facts.isbn}
        </label>
        <input
          className={FIELD}
          id={`${ids}-isbn`}
          value={facts.isbn}
          onChange={set('isbn')}
          {...describe('isbn')}
        />
        {errorFor('isbn')}

        <label htmlFor={`${ids}-description`} className={LABEL}>
          {COPY.facts.description}
        </label>
        <textarea
          className={TEXTAREA}
          id={`${ids}-description`}
          rows="5"
          value={facts.description}
          onChange={set('description')}
          {...describe('description')}
        />
        {errorFor('description')}

        <div className={FORM_ACTIONS}>
          <button type="submit" className={FORM_PRIMARY} disabled={savingFacts}>
            {savingFacts ? COPY.facts.saving : COPY.facts.save}
          </button>
          {factsSaved && (
            <span className={MUTED} role="status">
              {COPY.facts.saved}
            </span>
          )}
        </div>
        {unplaced && (
          <p
            className={`admin-error comic-field-error ${COMIC_FIELD_ERROR}`}
            role="alert"
          >
            {unplaced}
          </p>
        )}
      </form>
    </Panel>
  )
}
