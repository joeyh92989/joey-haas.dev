import { useEffect, useRef, useState } from 'react'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import EmptyState from '../components/EmptyState.jsx'
import JustWatchCredit from '../components/JustWatchCredit.jsx'
import LoadState from '../components/LoadState.jsx'
import Panel from '../components/Panel.jsx'
import TmdbCredit from '../components/TmdbCredit.jsx'
import QueueRow from '../components/watch/QueueRow.jsx'
import QueueWrapUp from '../components/watch/QueueWrapUp.jsx'
import { ACTION_ERROR } from '../content/status.js'
import { DAY } from '../lib/formatDate.js'
import { setTitlePublic } from '../lib/watch.js'
import {
  SLOTS_TOTAL,
  buildWatchedBody,
  builtWords,
  fetchQueue,
  markStopped,
  markWatched,
  recheckQueue,
  skipEntry,
  slotWords,
  swapEntry,
} from '../lib/watchQueue.js'
import {
  CREDIT,
  MONO,
  QUEUE_HEAD_END,
  QUEUE_LIST,
  QUEUE_METER,
  QUEUE_METER_SEG,
  QUEUE_ON,
  QUEUE_PANEL,
  QUEUE_ROW_OPEN,
  QUEUE_USED,
  SAVED,
  WRAP,
} from '../components/watchLogClasses.js'

const EMPTY = {
  title: 'The queue builds Monday night.',
  line: 'Nothing is queued for this week yet.',
}

/** "Michael Clayton (2007)", or the bare title. */
function named(entry) {
  return entry.year ? `${entry.title} (${entry.year})` : entry.title
}

/** The slot meter: three segments, the used ones filled, read out in words. */
function Meter({ used, total }) {
  return (
    <span className={QUEUE_USED}>
      <span
        className={QUEUE_METER}
        role="img"
        aria-label={`${used} of ${total} slots used`}
      >
        {Array.from({ length: total }, (_, i) => (
          <i
            key={i}
            className={`${QUEUE_METER_SEG}${i < used ? ` ${QUEUE_ON}` : ''}`}
          />
        ))}
      </span>
      {used} of {total} used
    </span>
  )
}

/**
 * Queue (`/admin/watching/queue`): this week's slots, one row per entry,
 * every action on the row. On open it asks the API to re-check where each
 * open entry streams, silently: a skipped or failed re-check changes
 * nothing. The Film log's row, poster, pills and status line carry over.
 */
export default function WatchQueue() {
  const [queue, setQueue] = useState(null)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  const [busyId, setBusyId] = useState(null)
  const [swapOff, setSwapOff] = useState({})
  const [wrapping, setWrapping] = useState(null)
  const [saved, setSaved] = useState(null)
  const [actionError, setActionError] = useState(null)
  const savedRef = useRef(null)

  // Focus lands on the status line when a new one is set.
  useEffect(() => {
    if (saved) savedRef.current?.focus()
  }, [saved])

  // The queue, then one re-check that covers every open entry. The re-check
  // is silent: skipped (TMDB unset) or failed, the list stays as it was.
  useEffect(() => {
    let live = true
    fetchQueue()
      .then((answer) => {
        if (!live) return undefined
        setQueue(answer)
        setFailed(false)
        return recheckQueue()
          .then((result) =>
            live && result.ok && !result.skipped && result.checked
              ? fetchQueue().then((fresh) => live && setQueue(fresh))
              : undefined,
          )
          .catch(() => {})
      })
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [tries])

  /** Reads the queue again after an action, returning it. */
  async function reload() {
    const fresh = await fetchQueue()
    setQueue(fresh)
    return fresh
  }

  /** Runs one entry's action: busy while out, a refusal shown in words. */
  async function run(entry, work) {
    setBusyId(entry.id)
    setActionError(null)
    try {
      await work()
    } catch (error) {
      setActionError(error.message || ACTION_ERROR)
    } finally {
      setBusyId(null)
    }
  }

  function wrapUp(form) {
    const entry = wrapping
    return markWatched(entry.id, buildWatchedBody(form)).then(async () => {
      setWrapping(null)
      setSaved(
        `Saved. ${named(entry)}, watched ${DAY.format(new Date(form.date))}${
          form.rating ? `, ${form.rating}/10` : ''
        }.`,
      )
      await reload()
    })
  }

  async function stopped(entry, minutes) {
    await markStopped(entry.id, minutes)
    setSaved(`Saved. ${named(entry)}, stopped ${minutes} min in.`)
    await reload()
  }

  function swap(entry) {
    return run(entry, async () => {
      try {
        await swapEntry(entry.id)
      } catch (error) {
        if (error.status === 409 && /fits/i.test(error.message)) {
          // Nothing fits: the button says why and stays off.
          setSwapOff((old) => ({ ...old, [entry.id]: error.message }))
          return
        }
        // No longer open: show the words and read the queue again.
        if (error.status === 409) await reload().catch(() => {})
        throw error
      }
      const fresh = await reload()
      const next = fresh.entries.find((e) => e.position === entry.position)
      setSaved(
        `Swapped. ${entry.title} is out${next ? `, ${next.title} is in` : ''}.`,
      )
    })
  }

  function skip(entry) {
    return run(entry, async () => {
      await skipEntry(entry.id)
      const fresh = await reload()
      const open = SLOTS_TOTAL - fresh.slots_used
      setSaved(`Not this week: ${entry.title}. ${slotWords(open)} open.`)
    })
  }

  /** Sets an entry's log title public or private, on a click only. */
  async function togglePublic(entry, isPublic) {
    const answer = await setTitlePublic(entry.title_id, isPublic)
    setQueue(
      (old) =>
        old && {
          ...old,
          entries: old.entries.map((e) =>
            e.id === entry.id ? { ...e, title_public: answer.is_public } : e,
          ),
        },
    )
    return answer
  }

  const entries = queue?.entries ?? []
  const total = queue?.slots_total ?? SLOTS_TOTAL
  const used = queue?.slots_used ?? 0
  const open = total - used

  return (
    <div className={WRAP}>
      <AdminPageHeader
        title="Queue"
        description="this week, three 60-minute slots"
      >
        {queue && (
          <div className={QUEUE_HEAD_END}>
            <Meter used={used} total={total} />
            <span className={MONO}>{builtWords(queue.built_at)}</span>
          </div>
        )}
      </AdminPageHeader>
      <div role="status">
        {saved && (
          <p className={SAVED} ref={savedRef} tabIndex={-1}>
            <span>{saved}</span>
          </p>
        )}
      </div>
      {actionError && (
        <p className="admin-error" role="alert">
          {actionError}
        </p>
      )}
      {failed && (
        <LoadState
          failed
          stale={Boolean(queue)}
          onRetry={() => setTries((n) => n + 1)}
        />
      )}
      {!queue && !failed && <LoadState loading />}
      {queue && entries.length === 0 && <EmptyState {...EMPTY} />}
      {queue && entries.length > 0 && (
        <Panel title="This week" className={QUEUE_PANEL}>
          <ul className={QUEUE_LIST}>
            {entries.map((entry) => (
              <QueueRow
                key={entry.id}
                entry={entry}
                busy={busyId === entry.id}
                swapOff={swapOff[entry.id] ?? null}
                onWatched={setWrapping}
                onStopped={stopped}
                onSwap={swap}
                onSkip={skip}
                onTogglePublic={togglePublic}
              />
            ))}
            {open > 0 && (
              <li className={QUEUE_ROW_OPEN}>
                {slotWords(open)} open. The queue builds again Monday night.
              </li>
            )}
          </ul>
        </Panel>
      )}
      <QueueWrapUp
        entry={wrapping}
        what={wrapping ? named(wrapping) : ''}
        onClose={() => setWrapping(null)}
        onSave={wrapUp}
      />
      <TmdbCredit className={CREDIT} />
      <JustWatchCredit className="mt-1" />
    </div>
  )
}
