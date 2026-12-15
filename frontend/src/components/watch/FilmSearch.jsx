import { Input } from '../ui/input.jsx'
import LoadState from '../LoadState.jsx'
import { entryWhen } from '../../lib/watch.js'
import FilmPoster from './FilmPoster.jsx'
import {
  FIELD_PHONE,
  FILM_TITLE,
  GROW,
  WATCH_LABEL,
  MONO,
  REASON,
  RESULT,
  WATCH_RESULTS,
  RESULT_ITEM,
  YEAR,
} from '../watchLogClasses.js'

/**
 * Step 1, "Find the film": the title field and what it found. The field
 * stands for the reason when TMDB is not set (plain muted words, not an
 * error) and for `LoadState` when the search failed.
 *
 * @param {object} props
 * @param {string} props.query
 * @param {(query: string) => void} props.onQuery
 * @param {{status: string, reason: string | null, results: any[]}} props.search
 *   `status` is idle, loading, ok, not_configured or failed.
 * @param {() => void} props.onRetry
 * @param {(film: any) => void} props.onPick
 * @param {(film: any) => any} props.lastLog  The newest log entry for a film.
 * @param {import('react').Ref<HTMLInputElement>} [props.inputRef]
 */
export default function FilmSearch({
  query,
  onQuery,
  search,
  onRetry,
  onPick,
  lastLog,
  inputRef,
}) {
  const off = search.status === 'not_configured'
  const asked = query.trim()
  return (
    <>
      <label className={WATCH_LABEL} htmlFor="watch-title">
        Title
      </label>
      <Input
        id="watch-title"
        ref={inputRef}
        type="search"
        autoComplete="off"
        placeholder="Search by title"
        className={FIELD_PHONE}
        value={query}
        disabled={off}
        aria-describedby={off ? 'watch-off' : undefined}
        onChange={(event) => onQuery(event.target.value)}
      />
      {off && (
        <p className={REASON} id="watch-off">
          {search.reason}
        </p>
      )}
      <div aria-live="polite">
        {!off && asked && search.status === 'failed' && (
          <LoadState failed onRetry={onRetry} className="mt-3" />
        )}
        {!off && asked && search.status === 'loading' && (
          <p className={REASON}>Searching…</p>
        )}
        {!off &&
          asked &&
          search.status === 'ok' &&
          (search.results.length === 0 ? (
            <p className={REASON}>No films match “{asked}”.</p>
          ) : (
            <ul
              role="list"
              className={WATCH_RESULTS}
              aria-label={`Films matching ${asked}`}
            >
              {search.results.map((film) => {
                const last = lastLog(film)
                return (
                  <li key={film.tmdb_id} className={RESULT_ITEM}>
                    <button
                      type="button"
                      className={RESULT}
                      onClick={() => onPick(film)}
                    >
                      <FilmPoster film={film} />
                      <span className={GROW}>
                        <span className={FILM_TITLE}>{film.title}</span>{' '}
                        {film.year && <span className={YEAR}>{film.year}</span>}
                      </span>
                      {last && (
                        <span className={MONO}>
                          {last.minutes_in != null
                            ? entryWhen(last)
                            : `logged ${entryWhen(last)}`}
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          ))}
      </div>
    </>
  )
}
