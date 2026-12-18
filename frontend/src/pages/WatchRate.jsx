import { Link } from 'react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import EmptyState from '../components/EmptyState.jsx'
import FilterChips from '../components/FilterChips.jsx'
import LoadState from '../components/LoadState.jsx'
import TmdbCredit from '../components/TmdbCredit.jsx'
import RateRow from '../components/watch/RateRow.jsx'
import { Button } from '../components/ui/button.jsx'
import { Card } from '../components/ui/card.jsx'
import { ACTION_ERROR } from '../content/status.js'
import { cardKey, fetchRateList, rateTitle, RATE_KINDS } from '../lib/watch.js'
import {
  RATE_FILTERS,
  RATE_LIST,
  RATE_MORE,
  RATE_SKEL,
  RATE_STATUS,
  RATE_TALLY,
  RATE_TALLY_N,
  RATE_WRAP,
} from '../components/watchRateClasses.js'
import { CREDIT, MONO } from '../components/watchLogClasses.js'

/** The API's page size; More asks from the page the unrated cards reach. */
const PAGE_SIZE = 24

const KIND_GROUP = {
  key: 'kind',
  label: 'Show',
  options: RATE_KINDS.map(([value, label]) => ({ value, label, count: null })),
}

const EMPTY_POOL = {
  title: 'Nothing to rate yet.',
  line: 'The nightly job has not run, so the streaming pool is empty and no discs are listed.',
  action: { label: 'Open Jobs', to: '/admin/jobs' },
}
const EMPTY_DONE = {
  title: 'Nothing left to rate here.',
  line: 'Every title in this list is rated or already in the log.',
}

/**
 * Rate a few (`/admin/watching/rate`): popular titles on the streaming
 * services and the discs on the shelf, each with a 1 to 10 scale. A pick saves
 * at once as "seen before" (no date), so the taste profile has something to
 * weigh. "Not seen" hides a title for this visit only; nothing is stored.
 */
export default function WatchRate() {
  const [kind, setKind] = useState('all')
  const [cards, setCards] = useState(null)
  const [hasMore, setHasMore] = useState(false)
  const [poolEmpty, setPoolEmpty] = useState(false)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  const [more, setMore] = useState('idle')
  const [states, setStates] = useState({})
  const [skipped, setSkipped] = useState(() => new Set())
  const [status, setStatus] = useState(null)
  const focusFor = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    fetchRateList(kind, 0, controller.signal)
      .then((answer) => {
        setCards(answer.cards)
        setHasMore(answer.has_more)
        setPoolEmpty(answer.pool_empty)
      })
      .catch((error) => {
        if (error.name !== 'AbortError') setFailed(true)
      })
    return () => controller.abort()
  }, [kind, tries])

  // Moves focus after a render, once the row to land on is in the page.
  useEffect(() => {
    const target = focusFor.current
    if (!target) return
    focusFor.current = null
    document.querySelector(target)?.focus()
  })

  const setState = useCallback(
    (key, next) =>
      setStates((old) => {
        const copy = { ...old }
        if (next) copy[key] = next
        else delete copy[key]
        return copy
      }),
    [],
  )

  /** Back to the loading state for a new list or a retry. */
  function reset() {
    setCards(null)
    setFailed(false)
    setMore('idle')
  }

  const visible = (cards ?? []).filter((card) => !skipped.has(cardKey(card)))
  const rated = Object.values(states).filter((s) => s.saved).length

  /** The scale of the next card still open, else the More button. */
  function nextTarget(card) {
    const from = visible.findIndex((c) => cardKey(c) === cardKey(card))
    const next = [...visible.slice(from + 1), ...visible.slice(0, from)].find(
      (c) => {
        const status = states[cardKey(c)]?.status
        return !status || status === 'changing' || status === 'error'
      },
    )
    return next
      ? `[data-card="${cardKey(next)}"] button[tabindex="0"]`
      : '[data-more]'
  }

  async function rate(card, rating) {
    const key = cardKey(card)
    if (states[key]?.status === 'saving') return
    // `saved` stays true while a saved rating is changed: the API still holds it.
    const saved = Boolean(states[key]?.saved)
    setState(key, { status: 'saving', rating, saved })
    setStatus(null)
    try {
      const answer = await rateTitle(card, rating)
      const undoable = answer?.undoable !== false
      setState(key, { status: 'rated', rating, saved: true, undoable })
      focusFor.current = nextTarget(card)
      setStatus({
        text: `Rated ${card.title} ${rating}.`,
        undo: undoable ? { card } : undefined,
      })
    } catch (error) {
      setState(key, {
        status: 'error',
        rating,
        saved,
        message: `Could not save ${rating} for ${card.title}.${
          error.message && error.message !== ACTION_ERROR
            ? ` ${error.message}`
            : ''
        }`,
      })
    }
  }

  /** Clears a rating from this page's own save; the card returns to open. */
  async function undo(card) {
    const key = cardKey(card)
    const was = states[key]
    setState(key, { ...was, status: 'saving' })
    setStatus(null)
    try {
      await rateTitle(card, null)
      setState(key, null)
      focusFor.current = `[data-card="${key}"] button[tabindex="0"]`
      setStatus({ text: `Rating removed from ${card.title}.` })
    } catch (error) {
      setState(key, was)
      setStatus({ text: error.message || ACTION_ERROR })
    }
  }

  function change(card) {
    const key = cardKey(card)
    setState(key, { ...states[key], status: 'changing' })
    focusFor.current = `[data-card="${key}"] button[tabindex="0"]`
  }

  function skip(card) {
    focusFor.current = nextTarget(card)
    setSkipped((old) => new Set(old).add(cardKey(card)))
    setStatus({
      text: `${card.title} skipped for this visit.`,
      restore: card,
    })
  }

  function restore(card) {
    const key = cardKey(card)
    setSkipped((old) => {
      const next = new Set(old)
      next.delete(key)
      return next
    })
    focusFor.current = `[data-card="${key}"] button[tabindex="0"]`
    setStatus({ text: `${card.title} is back in the list.` })
  }

  async function loadMore() {
    if (more === 'loading') return
    setMore('loading')
    // Rated cards leave the API's list, so the next unseen card sits at the
    // count of cards still unrated; the page that holds it may overlap.
    const unrated = (cards ?? []).filter((c) => {
      const state = states[cardKey(c)]
      return !state?.saved && state?.status !== 'saving'
    }).length
    try {
      const answer = await fetchRateList(kind, Math.floor(unrated / PAGE_SIZE))
      const seen = new Set((cards ?? []).map(cardKey))
      const fresh = answer.cards.filter((c) => !seen.has(cardKey(c)))
      setCards((old) => [...(old ?? []), ...fresh])
      setHasMore(answer.has_more)
      setMore('idle')
      setStatus({
        text: fresh.length
          ? `${fresh.length} more titles loaded.`
          : 'No new titles on that page.',
      })
    } catch {
      setMore('failed')
    }
  }

  const loading = cards === null && !failed
  const none = cards !== null && visible.length === 0

  return (
    <div className={RATE_WRAP}>
      <AdminPageHeader title="Rate a few" description="to start the profile">
        <span className={RATE_TALLY}>
          <span className={RATE_TALLY_N}>{rated}</span> rated
        </span>
      </AdminPageHeader>
      <div className={RATE_FILTERS}>
        <FilterChips
          labelled
          groups={[KIND_GROUP]}
          value={{ kind }}
          onChange={(next) => {
            setKind(next.kind ?? 'all')
            reset()
            setStates({})
            setSkipped(new Set())
            setStatus(null)
          }}
        />
      </div>
      <p className={RATE_STATUS} role="status">
        {status && <span>{status.text}</span>}
        {status?.undo && (
          <Button
            variant="link"
            size="sm"
            className="tap-phone"
            onClick={() => undo(status.undo.card)}
          >
            Undo
          </Button>
        )}
        {status?.restore && (
          <Button
            variant="link"
            size="sm"
            className="tap-phone"
            onClick={() => restore(status.restore)}
          >
            Undo
          </Button>
        )}
      </p>
      {loading && <Skeleton />}
      {failed && (
        <LoadState
          failed
          onRetry={() => {
            reset()
            setTries((n) => n + 1)
          }}
        />
      )}
      {poolEmpty && cards !== null && visible.length > 0 && (
        <p className={MONO}>
          The streaming pool is empty. The weekly build has not run yet, so only
          your discs are listed. <Link to="/admin/jobs">Open Jobs</Link>
        </p>
      )}
      {none && <EmptyState {...(poolEmpty ? EMPTY_POOL : EMPTY_DONE)} />}
      {cards !== null && visible.length > 0 && (
        <Card className="gap-0 py-0">
          <ul className={RATE_LIST} aria-label="Titles to rate">
            {visible.map((card) => (
              <RateRow
                key={cardKey(card)}
                card={card}
                state={states[cardKey(card)]}
                onRate={rate}
                onSkip={skip}
                onUndo={undo}
                onChange={change}
              />
            ))}
          </ul>
        </Card>
      )}
      {cards !== null && (
        <div className={RATE_MORE}>
          {hasMore ? (
            <Button
              variant="outline"
              className="tap-phone"
              data-more=""
              aria-disabled={more === 'loading' || undefined}
              onClick={loadMore}
            >
              {more === 'loading' ? 'Loading…' : 'More titles'}
            </Button>
          ) : (
            <span className={MONO}>No more titles in the list.</span>
          )}
          {more === 'failed' && (
            <span className={MONO} role="alert">
              Could not load more. Try again.
            </span>
          )}
        </div>
      )}
      <TmdbCredit className={CREDIT} />
    </div>
  )
}

/** Six grey rows while the first page loads. */
function Skeleton() {
  return (
    <>
      <p className="sr-only" role="status">
        Loading titles…
      </p>
      <Card className="gap-0 py-0" aria-hidden="true">
        <ul className={RATE_LIST}>
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <li
              key={n}
              className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-3 border-t border-line-card px-4 py-3 first:border-t-0"
            >
              <span className={`${RATE_SKEL} aspect-[2/3] w-11`} />
              <span className="grid content-start gap-2">
                <span
                  className={`${RATE_SKEL} h-4`}
                  style={{ width: `${40 + n * 7}%` }}
                />
                <span className={`${RATE_SKEL} h-3 w-1/3`} />
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  )
}
