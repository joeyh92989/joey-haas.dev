import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { RADAR } from '../components/adminPageClasses.js'
import { Link, useOutletContext } from 'react-router'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import PosterCard from '../components/PosterCard.jsx'
import PosterGrid from '../components/PosterGrid.jsx'
import RecommendationCard from '../components/RecommendationCard.jsx'
import { apiFetch, errorMessage } from '../lib/api.js'
import { refreshItems } from '../lib/refreshItems.js'
import { READ_DEADLINE_MS, withDeadline } from '../lib/waits.js'
import { dayWords, MONTH, releaseWords, utc } from '../lib/releaseWords.js'
import { localToday } from '../lib/statusMoves.js'
import { ACTION_ERROR, LOAD_ERROR } from '../content/status.js'
import { adminCopy } from '../content/adminCopy.js'
import {
  SHELF_CHECKBOX,
  CHECK_ROW,
  headBtn,
  PHONE_LINK,
} from '../components/addClasses.js'
import {
  RADAR_CARDS,
  RADAR_DIGITAL,
  RADAR_HEADER,
  RADAR_MONTH,
  RADAR_SUMMARY_TITLE,
  RADAR_WATCH_NOTE,
} from '../components/playNextClasses.js'

const copy = adminCopy.radar

/** "2 hours ago", or "never". */
export function ago(timestamp, now = Date.now()) {
  if (!timestamp) return 'never'
  const minutes = Math.round((now - new Date(timestamp).getTime()) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} h ago`
  return `${Math.round(hours / 24)} d ago`
}

/** The soonest open pre-order window among a row's store lines, or null. */
export function soonestWindow(row, today) {
  const open = row.store_lines
    .filter(
      (line) =>
        line.availability === 'preorder' &&
        line.preorder_closes_at &&
        line.preorder_closes_at >= today,
    )
    .map((line) => line.preorder_closes_at)
    .sort()
  return open[0] ?? null
}

/**
 * Suggested rows in groups by release, soonest group first: a month when the
 * date is that precise, else the year or quarter as known ("2027"), "Out
 * now" for a pre-order of a game already out, or "Date not announced".
 * Within a group, open pre-orders come first, soonest-closing first.
 */
export function byMonth(rows, today) {
  const label = (row) => {
    if (!row.release_date) return 'Date not announced'
    if (row.release_date <= today) return 'Out now'
    if (['day', 'month'].includes(row.release_precision ?? 'day'))
      return MONTH.format(utc(row.release_date))
    return releaseWords(row)
  }
  const order = (row) =>
    !row.release_date
      ? '9999-12-31'
      : row.release_date <= today
        ? '0000-01-01'
        : row.release_date
  const groups = new Map()
  for (const row of rows) {
    const key = label(row)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  const closes = (row) => soonestWindow(row, today) ?? '9999-12-31'
  return [...groups.entries()]
    .sort(
      ([, a], [, b]) =>
        order(a[0]).localeCompare(order(b[0])) ||
        String(a[0].release_date).localeCompare(String(b[0].release_date)),
    )
    .map(([group, entries]) => [
      group,
      [...entries].sort((a, b) => closes(a).localeCompare(closes(b))),
    ])
}

async function fetchRadar() {
  try {
    return await withDeadline(
      async (signal) => {
        const [radar, watching] = await Promise.all([
          apiFetch('/api/recommendations?kind=radar', { signal }),
          apiFetch('/api/recommendations/watching', { signal }),
        ])
        if (radar.status === 401 || watching.status === 401)
          return { state: 'unauthorized' }
        if (!radar.ok) return { state: 'error', error: LOAD_ERROR }
        if (!watching.ok) return { state: 'error', error: LOAD_ERROR }
        return {
          state: 'ready',
          radar: await radar.json(),
          watching: await watching.json(),
        }
      },
      { ms: READ_DEADLINE_MS },
    )
  } catch {
    return { state: 'error', error: LOAD_ERROR }
  }
}

/** A wanted game's open pre-order, under its poster. */
function WantNote({ preorder }) {
  if (!preorder) return null
  const closes = preorder.closes_at
    ? `closes ${dayWords(preorder.closes_at)}`
    : 'open'
  return (
    <p className={`radar-watch-note ${RADAR_WATCH_NOTE}`}>
      <a href={preorder.url} target="_blank" rel="noreferrer">
        Pre-order at {preorder.store}
      </a>
      , {closes}
      {preorder.price ? ` · ${preorder.price} ${preorder.currency}` : ''}
    </p>
  )
}

function Cards({ rows, busy, onAnswer, level }) {
  return (
    <div className={`radar-cards ${RADAR_CARDS}`}>
      {rows.map((row) => (
        <RecommendationCard
          key={row.id}
          row={row}
          when={releaseWords(row)}
          busy={busy}
          onAnswer={onAnswer}
          level={level}
        />
      ))}
    </div>
  )
}

export default function AdminRadar() {
  // Captured while mounted: a write that ends after the page is gone still
  // marks the shared items read stale.
  const queryClient = useQueryClient()
  const { signedIn = false } = useOutletContext() ?? {}
  const [state, setState] = useState('loading')
  const [radar, setRadar] = useState(null)
  const [watching, setWatching] = useState([])
  const [busy, setBusy] = useState(false)
  const [keyCards, setKeyCards] = useState(false)
  const [message, setMessage] = useState(null)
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
    if (result.radar) setRadar(result.radar)
    if (result.watching) setWatching(result.watching)
    if (result.error) setError(result.error)
  }, [])

  useEffect(() => {
    let live = true
    fetchRadar().then((result) => {
      if (live) apply(result)
    })
    return () => {
      live = false
    }
  }, [apply, signedIn, attempt])

  async function generate() {
    setBusy(true)
    let failed = false
    setError(null)
    setMessage(null)
    try {
      const response = await apiFetch('/api/recommendations/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'radar', include_key_cards: keyCards }),
      })
      if (!response.ok) {
        setError(await errorMessage(response))
        failed = true
        return
      }
      const result = await response.json()
      const { suggested, dated_later: later, digital } = result.counts
      setMessage(
        `${suggested} suggested, ${later} dated later, ${digital} digital so far`,
      )
      if (result.digital_error)
        setError(`Digital so far is missing: ${result.digital_error}`)
    } catch {
      setError(ACTION_ERROR)
      failed = true
    } finally {
      // Read the list before the buttons come back, so an answer pressed
      // now is not undone by an older list arriving after it. A reload that
      // fails after a failed generate must not replace its error.
      if (mounted.current) {
        const result = await fetchRadar()
        if (mounted.current && !(failed && result.state === 'error'))
          apply(result)
      }
      setBusy(false)
    }
  }

  function drop(row) {
    setRadar((current) => ({
      ...current,
      sections: Object.fromEntries(
        Object.entries(current.sections).map(([name, rows]) => [
          name,
          rows.filter((entry) => entry.id !== row.id),
        ]),
      ),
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
        drop(row) // settled elsewhere: it has nothing left to answer here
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
      if (action === 'want') {
        setMessage(`Wanted ${row.title}`)
        apply(await fetchRadar())
      }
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
          <Link to="/admin">{copy.signIn}</Link> {copy.toSeeRadar}
        </p>
      </section>
    )
  }

  const sections = radar?.sections ?? {
    suggested: [],
    dated_later: [],
    digital: [],
  }
  const nothing =
    radar &&
    !sections.suggested.length &&
    !sections.dated_later.length &&
    !sections.digital.length

  return (
    <section className={`radar ${RADAR}`}>
      <AdminPageHeader
        title={copy.title}
        description="Upcoming physical releases and open pre-orders from the sources, ranked by your taste profile."
      >
        <button
          type="button"
          className={headBtn('primary')}
          disabled={busy}
          onClick={generate}
        >
          {busy ? 'Working…' : 'Generate'}
        </button>
      </AdminPageHeader>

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
        <span className="muted">
          Generated {ago(radar?.generated_at)} ·{' '}
          <Link to="/admin/catalogue" className={PHONE_LINK}>
            Sources refreshed {ago(radar?.catalogue?.stores_at)} →
          </Link>
        </span>
      </div>

      {radar && radar.personalised === false && (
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

      <h2>{copy.wantedStillToCome}</h2>
      {watching.length ? (
        <PosterGrid
          items={watching.map((row) => ({
            ...row.item,
            type: 'game',
            preorder: row.preorder,
          }))}
          size="compact"
          renderCard={(item) => (
            <PosterCard
              item={item}
              to={`/admin/collection/${item.id}`}
              actions={() => <WantNote preorder={item.preorder} />}
            />
          )}
        />
      ) : (
        <EmptyState title={copy.nothingWanted} />
      )}

      <h2>{copy.suggested}</h2>
      {nothing && <EmptyState title={copy.nothingYet} />}
      {byMonth(sections.suggested, localToday()).map(([group, rows]) => (
        <section key={group} aria-label={group}>
          <h3 className={`radar-month ${RADAR_MONTH}`}>{group}</h3>
          <Cards rows={rows} busy={busy} onAnswer={answer} level={4} />
        </section>
      ))}

      <h2>{copy.datedLater}</h2>
      {sections.dated_later.length ? (
        <Cards rows={sections.dated_later} busy={busy} onAnswer={answer} />
      ) : (
        <EmptyState title={copy.nothingDatedLater} />
      )}

      <details className={`radar-digital ${RADAR_DIGITAL}`}>
        <summary>
          <h2 className={`radar-summary-title ${RADAR_SUMMARY_TITLE}`}>
            Digital so far ({sections.digital.length})
          </h2>
        </summary>
        <p className="muted">{copy.digitalNote}</p>
        <Cards rows={sections.digital} busy={busy} onAnswer={answer} />
      </details>
    </section>
  )
}
