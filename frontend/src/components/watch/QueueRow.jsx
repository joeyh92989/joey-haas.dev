import { useId, useState } from 'react'
import { Button } from '../ui/button.jsx'
import { Input } from '../ui/input.jsx'
import { CALM } from '../adminHomeClasses.js'
import { STATE_PILL } from '../comicClasses.js'
import { ACTION_ERROR } from '../../content/status.js'
import {
  episodeWords,
  minutesBlocker,
  slotWords,
} from '../../lib/watchQueue.js'
import FilmPoster from './FilmPoster.jsx'
import {
  DIARY_META,
  FIELD_PHONE,
  FILM_TITLE,
  MINUTES_ROW,
  MONO,
  QUEUE_ACTS,
  QUEUE_BODY,
  QUEUE_DONE,
  QUEUE_EP,
  QUEUE_GONE,
  QUEUE_ON,
  QUEUE_PIP,
  QUEUE_PIPS,
  QUEUE_POSTER_WRAP,
  QUEUE_REASON,
  QUEUE_ROW,
  QUEUE_SLOTS,
  QUEUE_STOP,
  QUEUE_TOP,
  REASON_PLAIN,
  WATCH_HINT,
  WATCH_LABEL,
  WATCH_LINE,
  YEAR,
} from '../watchLogClasses.js'

/**
 * Three small squares, the filled ones the slots an entry takes. Decorative:
 * "2 slots" beside it says the same in words.
 *
 * @param {{n: number}} props
 */
function Pips({ n }) {
  return (
    <span className={QUEUE_PIPS} aria-hidden="true">
      {[1, 2, 3].map((i) => (
        <i key={i} className={`${QUEUE_PIP}${i <= n ? ` ${QUEUE_ON}` : ''}`} />
      ))}
    </span>
  )
}

/**
 * "Stopped here": the minutes in, asked inline under the row. Save stays off
 * with its reason beside it until the number is a whole count of minutes.
 */
function StopForm({ entry, onSave, onCancel }) {
  const uid = useId()
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const blocker = minutesBlocker(value)

  async function submit(event) {
    event.preventDefault()
    if (blocker || busy) return
    setBusy(true)
    setError(null)
    try {
      await onSave(entry, Number(value))
    } catch (failure) {
      setError(failure.message || ACTION_ERROR)
      setBusy(false)
    }
  }

  return (
    <form className={QUEUE_STOP} onSubmit={submit} noValidate>
      <label className={WATCH_LABEL} htmlFor={`${uid}-minutes`}>
        Stopped here <span className={WATCH_HINT}>minutes in</span>
      </label>
      <div className={MINUTES_ROW}>
        <Input
          id={`${uid}-minutes`}
          onKeyDown={(event) => event.key === 'Escape' && onCancel()}
          ref={(node) => node?.focus()}
          className={FIELD_PHONE}
          type="number"
          inputMode="numeric"
          min="1"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <span className={MONO}>min</span>
      </div>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      <div className={QUEUE_ACTS}>
        <Button
          type="submit"
          className={`tap-tablet ${CALM}`}
          disabled={Boolean(blocker) || busy}
        >
          Save
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="tap-tablet"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
      <p className={REASON_PLAIN} role="status">
        {value && blocker ? blocker : ''}
      </p>
    </form>
  )
}

/**
 * Whether the entry's log title is public, and the one control that changes
 * it. Nothing here changes visibility without a click. A public title that a
 * private disc still hides says so, in the words the Film log uses.
 */
function TitleVisibility({ entry, onTogglePublic }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [hidden, setHidden] = useState(false)
  const isPublic = entry.title_public === true
  const next = !isPublic

  async function toggle() {
    setBusy(true)
    setError(null)
    try {
      const answer = await onTogglePublic(entry, next)
      setHidden(answer?.is_public === true && answer?.hidden_by_item === true)
    } catch (failure) {
      setError(failure.message || ACTION_ERROR)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <div className={QUEUE_ACTS}>
        <span className={REASON_PLAIN}>{isPublic ? 'Public' : 'Private'}</span>
        <Button
          type="button"
          variant="ghost"
          className="tap-tablet"
          disabled={busy}
          aria-label={`${next ? 'Make public' : 'Make private'}, ${entry.title}`}
          onClick={toggle}
        >
          {next ? 'Make public' : 'Make private'}
        </Button>
      </div>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {isPublic && hidden && (
        <p className={REASON_PLAIN}>Still hidden: its disc is private.</p>
      )}
    </div>
  )
}

/**
 * One queue entry: poster, title and year, its slots, why it was picked,
 * the plan, then either its actions or, once logged, how it ended.
 *
 * An open entry that a re-check found off the user's services says so, with
 * Swap as the primary action; its progress is kept, Watched stays, and
 * Stopped here goes.
 *
 * @param {object} props
 * @param {import('../../lib/watchQueue.js').QueueEntry} props.entry
 * @param {boolean} props.busy A request for this entry is in flight.
 * @param {string | null} props.swapOff Why Swap is off (the API's 409 words), or null.
 * @param {(entry: object) => void} props.onWatched Opens the Wrap up sheet.
 * @param {(entry: object, minutes: number) => Promise<void>} props.onStopped
 * @param {(entry: object) => void} props.onSwap
 * @param {(entry: object) => void} props.onSkip
 * @param {(entry: object, isPublic: boolean) => Promise<{is_public: boolean, hidden_by_item?: boolean}>} props.onTogglePublic
 *   Sets the entry's log title public or private; shown once it has one.
 */
export default function QueueRow({
  entry,
  busy,
  swapOff,
  onWatched,
  onStopped,
  onSwap,
  onSkip,
  onTogglePublic,
}) {
  const [stopping, setStopping] = useState(false)
  const gone = entry.status === 'open' && entry.available === false
  const episodes = episodeWords(entry)
  const swap = (
    <Button
      key="swap"
      variant={gone ? 'default' : 'outline'}
      className="tap-tablet"
      disabled={busy || Boolean(swapOff)}
      aria-label={`Swap ${entry.title}`}
      onClick={() => onSwap(entry)}
    >
      Swap
    </Button>
  )
  const watched = (
    <Button
      key="watched"
      variant={gone ? 'outline' : 'default'}
      className="tap-tablet"
      disabled={busy}
      aria-label={`Watched ${entry.title}`}
      onClick={() => onWatched(entry)}
    >
      Watched
    </Button>
  )
  return (
    <li className={QUEUE_ROW}>
      <div className={QUEUE_POSTER_WRAP}>
        <FilmPoster film={entry} size="md" />
      </div>
      <div className={QUEUE_BODY}>
        <div className={QUEUE_TOP}>
          <p className={WATCH_LINE}>
            <span className={FILM_TITLE}>{entry.title}</span>{' '}
            {entry.year && <span className={YEAR}>{entry.year}</span>}
          </p>
          <span className={QUEUE_SLOTS}>
            <Pips n={entry.slots_used} />
            {slotWords(entry.slots_used)}
          </span>
        </div>
        <p className={QUEUE_REASON}>{entry.reason}</p>
        <p className={DIARY_META}>
          {episodes && <span className={QUEUE_EP}>{episodes}</span>}
          <span>{entry.minutes} min planned</span>
        </p>
        {gone && (
          <div className={QUEUE_GONE}>
            <strong>No longer on your services</strong>
            <span>
              It was not on any of your services when checked just now. Your
              progress is kept.
            </span>
          </div>
        )}
        {entry.status !== 'open' ? (
          <p className={QUEUE_DONE}>
            <span
              className={
                entry.status === 'stopped'
                  ? STATE_PILL.skipped
                  : STATE_PILL.read
              }
            >
              {entry.status === 'stopped' ? 'Stopped' : 'Watched'}
            </span>
          </p>
        ) : stopping ? (
          <StopForm
            entry={entry}
            onSave={async (target, minutes) => {
              await onStopped(target, minutes)
              setStopping(false)
            }}
            onCancel={() => setStopping(false)}
          />
        ) : (
          <>
            <div className={QUEUE_ACTS}>
              {gone ? (
                <>
                  {swap}
                  {watched}
                </>
              ) : (
                <>
                  {watched}
                  {entry.media_type === 'movie' && (
                    <Button
                      variant="outline"
                      className="tap-tablet"
                      disabled={busy}
                      aria-label={`Stopped here, ${entry.title}`}
                      onClick={() => setStopping(true)}
                    >
                      Stopped here
                    </Button>
                  )}
                  {swap}
                </>
              )}
              <Button
                variant="ghost"
                className="tap-tablet"
                disabled={busy}
                aria-label={`Not this week, ${entry.title}`}
                onClick={() => onSkip(entry)}
              >
                Not this week
              </Button>
            </div>
            {swapOff && <p className={REASON_PLAIN}>Swap is off: {swapOff}</p>}
          </>
        )}
        {entry.title_id && (
          <TitleVisibility entry={entry} onTogglePublic={onTogglePublic} />
        )}
      </div>
    </li>
  )
}
