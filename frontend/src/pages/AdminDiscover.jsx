import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { RADAR } from '../components/adminPageClasses.js'
import { Link, useOutletContext } from 'react-router'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import RateAFew from '../components/RateAFew.jsx'
import RecommendationCard, {
  DISCOVER_ACTIONS,
} from '../components/RecommendationCard.jsx'
import { apiFetch, errorMessage } from '../lib/api.js'
import { refreshItems } from '../lib/refreshItems.js'
import { READ_DEADLINE_MS, withDeadline } from '../lib/waits.js'
import { ACTION_ERROR, LOAD_ERROR } from '../content/status.js'
import { adminCopy } from '../content/adminCopy.js'
import { chipBtn } from '../components/closetClasses.js'
import {
  SHELF_CHECKBOX,
  CHECK_ROW,
  headBtn,
  PHONE_LINK,
} from '../components/addClasses.js'
import {
  DISCOVER_CHOICE,
  DISCOVER_CONTROLS,
  RADAR_CARDS,
  RADAR_HEADER,
} from '../components/playNextClasses.js'

const copy = adminCopy.discover

const POPULARITY = [
  ['safe', 'Safe'],
  ['balanced', 'Balanced'],
  ['deep', 'Deep'],
]
const WINDOW = [
  ['recent', 'Recent'],
  ['any', 'Any'],
]
// The catalogue's platforms. None chosen means the collection's own.
const PLATFORMS = [
  [508, 'Switch 2'],
  [130, 'Switch'],
  [4, 'N64'],
]

async function fetchDiscover() {
  try {
    return await withDeadline(
      async (signal) => {
        const [discover, items] = await Promise.all([
          apiFetch('/api/recommendations?kind=discover', { signal }),
          apiFetch('/api/items?type=game&status=finished', { signal }),
        ])
        if (discover.status === 401 || items.status === 401)
          return { state: 'unauthorized' }
        if (!discover.ok) return { state: 'error', error: LOAD_ERROR }
        // Rate a few is an extra: the picks still show without it.
        return {
          state: 'ready',
          discover: await discover.json(),
          items: items.ok ? await items.json() : [],
        }
      },
      { ms: READ_DEADLINE_MS },
    )
  } catch {
    return { state: 'error', error: LOAD_ERROR }
  }
}

/** How the current picks were ranked, in words. */
export function rankingWords(discover) {
  if (!discover?.picks?.length) return null
  if (discover.ranked_by === 'model') {
    // A partial answer is topped up from the template and says so.
    return discover.model_note
      ? `Ranked by Gemini: ${discover.model_note}.`
      : 'Ranked by Gemini.'
  }
  return discover.model_note
    ? `Ranked by taste alone: ${discover.model_note}.`
    : 'Ranked by taste alone.'
}

/** What an empty Picks section says. */
export function emptyWords(discover, emptyNote) {
  if (emptyNote) return `Nothing to pick: ${emptyNote}.`
  if (discover?.generated_at)
    return 'Nothing left to answer. Generate for more.'
  return 'Nothing yet. Generate to read the sources.'
}

function Choice({ legend, name, options, value, onChange }) {
  return (
    <fieldset className={`discover-choice ${DISCOVER_CHOICE}`}>
      <legend>{legend}</legend>
      {options.map(([option, label]) => (
        <label key={option} className={CHECK_ROW}>
          <input
            className={SHELF_CHECKBOX}
            type="radio"
            name={name}
            value={option}
            checked={value === option}
            onChange={() => onChange(option)}
          />{' '}
          {label}
        </label>
      ))}
    </fieldset>
  )
}

/**
 * Discover: released physical games on the owner's platforms that they
 * would love and do not have, eight at a time, picked by one Gemini call
 * from the catalogue's best-scoring twenty.
 */
export default function AdminDiscover() {
  // Captured while mounted: a write that ends after the page is gone still
  // marks the shared items read stale.
  const queryClient = useQueryClient()
  const { signedIn = false } = useOutletContext() ?? {}
  const [state, setState] = useState('loading')
  const [discover, setDiscover] = useState(null)
  const [items, setItems] = useState([])
  const [busy, setBusy] = useState(false)
  const [popularity, setPopularity] = useState('balanced')
  const [released, setReleased] = useState('any')
  const [platforms, setPlatforms] = useState([])
  const [keyCards, setKeyCards] = useState(false)
  const [message, setMessage] = useState(null)
  // Why this session's last generate found nothing: with no rows stored,
  // the list cannot say.
  const [emptyNote, setEmptyNote] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)
  // Generate reads the list again after it settles; a page that has gone
  // reads nothing.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const apply = useCallback((result) => {
    setState(result.state)
    if (result.discover) setDiscover(result.discover)
    if (result.items) setItems(result.items)
    if (result.error) setError(result.error)
  }, [])

  useEffect(() => {
    let live = true
    fetchDiscover().then((result) => {
      if (live) apply(result)
    })
    return () => {
      live = false
    }
  }, [apply, signedIn, attempt])

  function togglePlatform(id) {
    setPlatforms((current) =>
      current.includes(id)
        ? current.filter((entry) => entry !== id)
        : [...current, id],
    )
  }

  async function generate() {
    setBusy(true)
    let failed = false
    setError(null)
    setMessage(null)
    try {
      const response = await apiFetch('/api/recommendations/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'discover',
          popularity,
          window: released,
          platforms: platforms.length ? platforms : null,
          include_key_cards: keyCards,
        }),
      })
      if (!response.ok) {
        setError(await errorMessage(response))
        failed = true
        return
      }
      const result = await response.json()
      setMessage(result.count === 1 ? '1 pick' : `${result.count} picks`)
      setEmptyNote(result.count ? null : result.model_note)
    } catch {
      setError(ACTION_ERROR)
      failed = true
    } finally {
      // Read the list before the buttons come back, so an answer pressed
      // now is not undone by an older list arriving after it. A reload that
      // fails after a failed generate must not replace its error.
      if (mounted.current) {
        const result = await fetchDiscover()
        if (mounted.current && !(failed && result.state === 'error'))
          apply(result)
      }
      setBusy(false)
    }
  }

  // After a rating, only the personalisation note is re-read: a list that
  // arrives after an answer pressed meanwhile must not bring its card back.
  async function refreshPersonalised() {
    const result = await fetchDiscover()
    if (result.discover)
      setDiscover(
        (current) =>
          current && {
            ...current,
            personalised: result.discover.personalised,
          },
      )
  }

  function drop(row) {
    setDiscover((current) => ({
      ...current,
      picks: current.picks.filter((entry) => entry.id !== row.id),
    }))
  }

  async function answer(row, action) {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const response = await apiFetch(
        `/api/recommendations/${row.id}/${action}`,
        { method: 'POST' },
      )
      if (response.status === 409) {
        // The suggestion's own answer ("Already on your shelf"), not the lock.
        const why = await errorMessage(response, {
          conflictFallback: 'already answered',
        })
        setError(`${row.title}: ${why}`)
        drop(row)
        return
      }
      if (!response.ok) {
        setError(await errorMessage(response))
        return
      }
      drop(row)
      // Own adds an item to the shelf and want files one as wanted; a
      // dismissal touches no item.
      if (action !== 'dismiss') await refreshItems(queryClient)
      if (action === 'want') setMessage(`Wanted ${row.title}`)
      if (action === 'own') setMessage(`Added ${row.title} to the collection`)
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the write: read the truth.
      if (action !== 'dismiss') await refreshItems(queryClient)
    } finally {
      setBusy(false)
    }
  }

  if (state === 'unauthorized') {
    return (
      <section>
        <AdminPageHeader title={copy.title} />
        <p>
          <Link to="/admin">{copy.signIn}</Link> {copy.toSeeDiscover}
        </p>
      </section>
    )
  }

  const picks = discover?.picks ?? []
  const ranking = rankingWords(discover)

  return (
    <section className={`radar ${RADAR} discover`}>
      <AdminPageHeader
        title={copy.title}
        description="Released physical games on your platforms that fit your taste and aren’t on your shelf, picked from the sources."
      >
        <button
          type="button"
          className={headBtn('primary')}
          disabled={busy}
          onClick={generate}
        >
          {busy ? 'Working…' : "Generate — uses one of today's Gemini requests"}
        </button>
      </AdminPageHeader>

      <div className={`discover-controls ${DISCOVER_CONTROLS}`}>
        <Choice
          legend="Popularity"
          name="popularity"
          options={POPULARITY}
          value={popularity}
          onChange={setPopularity}
        />
        <Choice
          legend="Released"
          name="window"
          options={WINDOW}
          value={released}
          onChange={setReleased}
        />
        <fieldset className={`discover-choice ${DISCOVER_CHOICE}`}>
          <legend>{copy.platforms}</legend>
          <div className="chip-row">
            {PLATFORMS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={chipBtn}
                aria-pressed={platforms.includes(id)}
                onClick={() => togglePlatform(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {!platforms.length && <p className="muted">{copy.noPlatforms}</p>}
        </fieldset>
      </div>

      <div className={`radar-header ${RADAR_HEADER}`}>
        <label className={CHECK_ROW}>
          <input
            className={SHELF_CHECKBOX}
            type="checkbox"
            checked={keyCards}
            onChange={(event) => setKeyCards(event.target.checked)}
          />{' '}
          Include Game-Key Cards
        </label>
        <Link to="/admin/catalogue" className={PHONE_LINK}>
          {copy.needsMatch}
        </Link>
      </div>

      {ranking && <p className="muted">{ranking}</p>}
      {discover && discover.personalised === false && (
        <p className="muted">{copy.notPersonalised}</p>
      )}
      {message && <p role="status">{message}</p>}
      {error && state !== 'error' && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      <LoadState
        loading={state === 'loading'}
        failed={state === 'error'}
        message={error ?? undefined}
        onRetry={() => {
          setState('loading')
          setError(null)
          setAttempt((n) => n + 1)
        }}
      />

      <RateAFew
        items={items}
        onRated={() => {
          void refreshPersonalised()
        }}
      />

      <h2>{copy.picks}</h2>
      {discover && !picks.length ? (
        <EmptyState title={emptyWords(discover, emptyNote)} />
      ) : (
        <div className={`radar-cards ${RADAR_CARDS}`}>
          {picks.map((row) => (
            <RecommendationCard
              key={row.id}
              row={row}
              when={row.release_date?.slice(0, 4) ?? null}
              busy={busy}
              onAnswer={answer}
              actions={DISCOVER_ACTIONS}
            />
          ))}
        </div>
      )}
    </section>
  )
}
