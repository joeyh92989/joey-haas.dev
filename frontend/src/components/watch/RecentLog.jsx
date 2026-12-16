import { useState } from 'react'
import { Card } from '../ui/card.jsx'
import ConfirmDelete from '../ConfirmDelete.jsx'
import EmptyState from '../EmptyState.jsx'
import LoadState from '../LoadState.jsx'
import Kicker from '../Kicker.jsx'
import { Button } from '../ui/button.jsx'
import { STATE_PILL } from '../comicClasses.js'
import { btn } from '../ui/button-looks.js'
import { entryWhen, whereLabel } from '../../lib/watch.js'
import FilmPoster from './FilmPoster.jsx'
import {
  CONFIRM_ROW,
  WATCH_DIARY,
  DIARY_BODY,
  DIARY_END,
  DIARY_META,
  DIARY_NEW,
  WATCH_DIARY_ROW,
  FILM_TITLE,
  WATCH_LINE,
  NOTE,
  RATING_FIG,
  RECENT,
  REASON_PLAIN,
  YEAR,
} from '../watchLogClasses.js'

const WORDS = {
  empty: {
    title: 'Nothing logged yet.',
    line: 'Search for a film above to log the first one.',
  },
  emptyOff: { title: 'Nothing logged yet.' },
}

/** What the delete's armed line says: the row and what goes with it. */
function deleteDetail(entry) {
  const when =
    entry.minutes_in != null ? entryWhen(entry) : `watched ${entryWhen(entry)}`
  return `${entry.title.title}, ${when}.${entry.note ? ' Its note goes with it.' : ''}`
}

/** One diary row. It owns the element its delete asks in, under the row. */
function Row({ entry, tinted, onDelete, onTogglePublic, pending }) {
  const [box, setBox] = useState(null)
  const film = entry.title
  const stopped = entry.minutes_in != null
  const isPublic = film.is_public !== false
  const hidden = film.hidden_by_item === true
  return (
    <li className={`${WATCH_DIARY_ROW}${tinted ? ` ${DIARY_NEW}` : ''}`}>
      <FilmPoster film={film} size="md" />
      <div className={DIARY_BODY}>
        <p className={WATCH_LINE}>
          <span className={FILM_TITLE}>{film.title}</span>{' '}
          {film.year && <span className={YEAR}>{film.year}</span>}
        </p>
        <p className={DIARY_META}>
          <span className={stopped ? STATE_PILL.skipped : STATE_PILL.read}>
            {stopped ? 'Stopped' : 'Watched'}
          </span>
          <span>{entryWhen(entry)}</span>
          {entry.where && <span>{whereLabel(entry.where)}</span>}
          <span>
            {isPublic && !hidden ? 'Public' : 'Private'}
            {isPublic && hidden && (
              <span className="sr-only">
                {' '}
                (hidden because its disc is private)
              </span>
            )}
          </span>
        </p>
        {entry.note && <p className={NOTE}>{entry.note}</p>}
      </div>
      <div className={DIARY_END}>
        <span className={RATING_FIG}>
          {film.rating ? (
            `${film.rating}/10`
          ) : (
            <span className="sr-only">Not rated</span>
          )}
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="tap-tablet"
          disabled={pending}
          aria-label={`${isPublic ? 'Make private' : 'Make public'}, ${film.title}`}
          onClick={() => onTogglePublic(film, !isPublic)}
        >
          {isPublic ? 'Make private' : 'Make public'}
        </Button>
        {entry.run_linked ? (
          <span className={REASON_PLAIN}>Counted on a disc run</span>
        ) : (
          <ConfirmDelete
            className={btn('ghost', 'sm')}
            subject={film.title}
            name={`Delete entry, ${film.title}`}
            detail={deleteDetail(entry)}
            confirmLabel="Delete entry"
            keepLabel="Keep"
            into={box}
            armedLabel={`Delete ${film.title}?`}
            armedClassName={{
              box: CONFIRM_ROW,
              confirm: btn('danger', 'sm'),
              keep: btn('ghost', 'sm'),
            }}
            onConfirm={() => onDelete(entry)}
          />
        )}
      </div>
      <div ref={setBox} className="basis-full empty:hidden" />
    </li>
  )
}

/**
 * The recent log under the panels, newest first. A watch that a disc run
 * counts cannot be deleted here (the API refuses it), so it says so.
 *
 * @param {object} props
 * @param {any[] | null} props.entries  Null until the first read ends.
 * @param {boolean} props.failed
 * @param {() => void} props.onRetry
 * @param {string | null} props.savedId  The entry just saved, tinted.
 * @param {boolean} props.searchOff  TMDB is not set: the empty line drops
 *   its pointer to the search.
 * @param {(entry: any) => Promise<void>} props.onDelete
 * @param {(film: any, isPublic: boolean) => Promise<void>} props.onTogglePublic
 * @param {Set<number | string>} [props.pendingTitles]  The titles whose change
 *   is in flight; their rows' buttons are off.
 * @param {import('react').Ref<HTMLHeadingElement>} [props.headingRef]  The
 *   heading, where focus lands after a delete when no search box is open.
 */
export default function RecentLog({
  entries,
  failed,
  onRetry,
  savedId,
  searchOff,
  onDelete,
  onTogglePublic,
  pendingTitles = new Set(),
  headingRef,
}) {
  return (
    <>
      <Kicker as="h2" className={RECENT} tabIndex={-1} ref={headingRef}>
        Recent{entries?.length ? ` · ${entries.length}` : ''}
      </Kicker>
      {failed && (
        <LoadState failed stale={Boolean(entries)} onRetry={onRetry} />
      )}
      {!entries && !failed && <LoadState loading />}
      {entries && entries.length === 0 && (
        <EmptyState {...(searchOff ? WORDS.emptyOff : WORDS.empty)} />
      )}
      {entries && entries.length > 0 && (
        <Card className="gap-0 py-0">
          <ul className={WATCH_DIARY}>
            {entries.map((entry) => (
              <Row
                key={entry.id}
                entry={entry}
                tinted={entry.id === savedId}
                onDelete={onDelete}
                onTogglePublic={onTogglePublic}
                pending={pendingTitles.has(entry.title.id)}
              />
            ))}
          </ul>
        </Card>
      )}
    </>
  )
}
