import { useCallback, useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { NEEDS_MATCH_ROW } from '../components/adminPageClasses.js'
import { Link, useOutletContext } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import LoadState from '../components/LoadState.jsx'
import MetadataPicker from '../components/MetadataPicker.jsx'
import StatTile, { StatTiles } from '../components/StatTile.jsx'
import { apiFetch, errorMessage } from '../lib/api.js'
import { refreshItems } from '../lib/refreshItems.js'
import { ACTION_ERROR } from '../content/status.js'
import { useLiveRead } from '../lib/useLiveRead.js'
import { READ_DEADLINE_MS, withDeadline } from '../lib/waits.js'
import { DAY_YEAR_TIME } from '../lib/formatDate.js'
import { adminCopy } from '../content/adminCopy.js'
import {
  ATTENTION,
  FIELD_AUTO,
  MUTED,
  SMALL,
  DATA_TABLE,
  TABLE_WRAP,
  DATA_TD,
  DATA_TH,
  TH_ROW,
} from '../components/adminDataClasses.js'
import { RUNNING_TEXT_LINK } from '../components/detailClasses.js'

const copy = adminCopy.catalogue

// A candidate's button wraps: a title can be longer than the screen.
const CANDIDATE = `${SMALL} h-auto! max-w-full py-1 text-left whitespace-normal! [overflow-wrap:anywhere]`

const KIND_ORDER = ['registry', 'store', 'platform', 'resolve']

// Mirrors FORMAT_WORDS in backend/physical_sources/limits.py.
const FORMAT_WORDS = {
  game_card: 'full game on cartridge',
  game_key_card: 'Game-Key Card',
  code_in_box: 'code in a box',
  disc: 'disc',
}

// The catalogue's platforms; a platform-less key is given one of these.
const PLATFORM_CHOICES = [
  [508, 'Nintendo Switch 2'],
  [130, 'Nintendo Switch'],
  [4, 'Nintendo 64'],
]

const TOTAL_LABELS = [
  ['live_editions', 'Registry editions'],
  ['live_listings', 'Store listings'],
  ['cached_games', 'Games cached'],
  ['unresolved_keys', 'Not yet searched'],
  ['pending_keys', 'Needs match'],
  ['keys_without_platform', 'No platform'],
  ['disagreements', 'Disagreements'],
]

/** GET /status as {state, status, error}; the caller decides what to set. */
async function fetchStatus() {
  try {
    // The deadline covers the body too.
    return await withDeadline(
      async (signal) => {
        const response = await apiFetch('/api/physical/status', { signal })
        if (response.status === 401) return { state: 'unauthorized' }
        if (!response.ok) return { state: 'error' }
        return { state: 'ready', status: await response.json() }
      },
      { ms: READ_DEADLINE_MS },
    )
  } catch {
    return { state: 'error' }
  }
}

function when(timestamp) {
  if (!timestamp) return 'never'
  const date = new Date(timestamp)
  return DAY_YEAR_TIME.format(date)
}

/** A run's outcome in words, never a colour alone. */
export function runState(run) {
  if (!run) return 'never run'
  if (run.ok === null) return run.interrupted ? 'interrupted' : 'running'
  const errors = run.errors.filter((entry) => entry.code !== 'info').length
  const parts = [run.ok ? 'ok' : 'failed']
  if (run.short_run) parts.push('short run — nothing retired')
  if (errors) parts.push(`${errors} ${errors === 1 ? 'error' : 'errors'}`)
  return parts.join(', ')
}

/** The Switch 1 registry titles IGDB could not name, in words. */
export function unmatchedWords(count) {
  return `${count} Switch 1 ${count === 1 ? 'title' : 'titles'} unmatched`
}

function SourceRow({ source, busy, onRefreshStore }) {
  const run = source.last_run
  return (
    <tr>
      <th scope="row" className={TH_ROW}>
        {source.name}
        {source.needs_attention && (
          <span
            className={ATTENTION}
            role="img"
            aria-label={`Needs attention: ${source.consecutive_failures} failed runs in a row`}
          >
            !
          </span>
        )}
      </th>
      <td className={DATA_TD}>{when(run?.finished_at ?? run?.started_at)}</td>
      <td className={DATA_TD}>{run ? run.rows_seen : '—'}</td>
      <td className={DATA_TD}>
        {runState(run)}
        {source.needs_attention &&
          ` — ${source.consecutive_failures} failed runs in a row`}
        {run?.errors?.length > 0 && (
          <ul className="m-0 mt-1 list-none p-0 text-[0.8125rem] text-muted-foreground [overflow-wrap:anywhere]">
            {run.errors.map((entry, index) => (
              <li key={index}>
                <code className="[font-family:var(--font-mono)]">
                  {entry.code}
                </code>{' '}
                {entry.detail}
              </li>
            ))}
          </ul>
        )}
      </td>
      <td className={DATA_TD}>
        {source.kind === 'store' && (
          <button
            type="button"
            className={SMALL}
            disabled={busy}
            onClick={() => onRefreshStore(source.source)}
            aria-label={`Refresh ${source.name}`}
          >
            {copy.refresh}
          </button>
        )}
      </td>
    </tr>
  )
}

function candidateLabel(candidate) {
  return candidate.year
    ? `${candidate.title} (${candidate.year})`
    : candidate.title
}

/** One key a human has to decide: link, ignore, or give it a platform. */
function NeedsMatchRow({ entry, onDecide }) {
  const [platform, setPlatform] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const where = entry.platform ?? 'No platform'

  async function decide(action) {
    setBusy(true)
    setError(null)
    const problem = await onDecide(entry, action)
    if (problem) {
      setError(problem)
      setBusy(false)
    }
  }

  return (
    <li className={`needs-match-row ${NEEDS_MATCH_ROW}`}>
      <p className="m-0">
        <strong>{entry.title}</strong>{' '}
        <span className={MUTED}>
          {where} · {entry.sources.join(', ')} · {entry.rows}{' '}
          {entry.rows === 1 ? 'row' : 'rows'}
        </span>
      </p>
      {entry.platform_id === 0 ? (
        <p className="my-2 flex flex-wrap items-center gap-2">
          <label className="flex flex-wrap items-center gap-2 text-sm">
            Platform{' '}
            <select
              className={FIELD_AUTO}
              value={platform}
              onChange={(event) => setPlatform(event.target.value)}
              aria-label={`Platform for ${entry.title}`}
            >
              <option value="">{copy.choose}</option>
              {PLATFORM_CHOICES.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={SMALL}
            disabled={busy || !platform}
            onClick={() => decide({ new_platform_id: Number(platform) })}
          >
            {copy.setPlatform}
          </button>
        </p>
      ) : (
        <>
          {entry.candidates.length > 0 && (
            <ul className="m-0 my-2 flex list-none flex-wrap gap-2 p-0">
              {entry.candidates.map((candidate) => (
                <li key={candidate.external_id}>
                  <button
                    type="button"
                    className={CANDIDATE}
                    disabled={busy}
                    onClick={() =>
                      decide({ igdb_id: Number(candidate.external_id) })
                    }
                  >
                    Link {candidateLabel(candidate)}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <MetadataPicker
            type="game"
            onSelect={(candidate) =>
              decide({ igdb_id: Number(candidate.external_id) })
            }
          />
        </>
      )}
      <p className="my-2">
        <button
          type="button"
          className={SMALL}
          disabled={busy}
          onClick={() => decide({ ignored: true })}
          aria-label={`Ignore ${entry.title}`}
        >
          {copy.ignore}
        </button>
      </p>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
    </li>
  )
}

/** Keys searched without a sure match, or sold with no platform. */
/**
 * The list holds the keys both tiles count: Needs match (searched, no sure
 * match) and No platform (a store listing with no platform to search on).
 * Its total is their sum, so the sentence says so (#127).
 */
export function showingWords(shown, total, noPlatform) {
  const base = `Showing ${shown} of ${total}`
  if (!noPlatform) return `${base}.`
  return `${base}: ${total - noPlatform} to match and ${noPlatform} with no platform.`
}

function NeedsMatch({ onChange, noPlatform = 0 }) {
  const queryClient = useQueryClient()
  const { data, failed, retry } = useLiveRead('/api/physical/needs-match')
  // Rows decided here leave the list; nothing is reloaded.
  const [decided, setDecided] = useState([])
  const keys = (data?.keys ?? []).filter(
    (key) =>
      !decided.some(
        (gone) =>
          gone.title_normalized === key.title_normalized &&
          gone.platform_id === key.platform_id,
      ),
  )
  const total = (data?.total ?? 0) - decided.length

  async function decide(entry, action) {
    try {
      const response = await apiFetch('/api/physical/matches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title_normalized: entry.title_normalized,
          platform_id: entry.platform_id,
          ...action,
        }),
      })
      if (!response.ok) return await errorMessage(response)
    } catch {
      // The reply may have been lost after the match landed: read again.
      await refreshItems(queryClient)
      return ACTION_ERROR
    }
    setDecided((current) => [...current, entry])
    onChange()
    // A decided match sets the copies' physical format on the shelf.
    await refreshItems(queryClient)
    return null
  }

  return (
    <section className="mt-8" aria-labelledby="needs-match-heading">
      <h2 id="needs-match-heading">{copy.needsMatch}</h2>
      <LoadState loading={!data && !failed} failed={failed} onRetry={retry} />
      {data && keys.length === 0 && (
        <p className={MUTED}>{copy.nothingNeedsMatch}</p>
      )}
      {data && total > keys.length && (
        <p className={MUTED}>{showingWords(keys.length, total, noPlatform)}</p>
      )}
      <ul className="m-0 list-none p-0">
        {keys.map((entry) => (
          <NeedsMatchRow
            key={`${entry.title_normalized}:${entry.platform_id}`}
            entry={entry}
            onDecide={decide}
          />
        ))}
      </ul>
    </section>
  )
}

/** Copies whose recorded format the registry contradicts. */
function Disagreements() {
  const { data, failed, retry } = useLiveRead('/api/physical/disagreements')
  const items = data?.items ?? []

  return (
    <section className="mt-8" aria-labelledby="disagreements-heading">
      <h2 id="disagreements-heading">{copy.disagreements}</h2>
      <LoadState loading={!data && !failed} failed={failed} onRetry={retry} />
      {data && items.length === 0 && (
        <p className={MUTED}>{copy.noDisagreements}</p>
      )}
      <ul className="m-0 list-none p-0">
        {items.map((item) => (
          <li
            key={item.item_id}
            className="border-b border-border py-3 [overflow-wrap:anywhere]"
          >
            <Link
              className={RUNNING_TEXT_LINK}
              to={`/admin/collection/${item.item_id}`}
            >
              {item.title}
            </Link>{' '}
            <span className={MUTED}>({item.region})</span>
            <p className="m-0">
              Yours: {FORMAT_WORDS[item.yours] ?? 'not recorded'}
              {item.yours_source && ` (${item.yours_source})`} · Registry:{' '}
              {FORMAT_WORDS[item.registry] ?? item.registry}
              {item.cart_id && ` (${item.cart_id})`}
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * The physical catalogue: where each source stands, and the presses that
 * refresh it. Every refresh is synchronous on the server, so a press can take
 * a minute; the buttons say what is running and stay disabled until it ends.
 * Resolve loops by itself until nothing is left to search, and stops on the
 * first error rather than hammering IGDB.
 */
export default function AdminCatalogue() {
  // Captured while mounted: a write that ends after the page is gone still
  // marks the shared items read stale.
  const queryClient = useQueryClient()
  const { signedIn = false } = useOutletContext() ?? {}
  const [state, setState] = useState('loading')
  const [status, setStatus] = useState(null)
  const [running, setRunning] = useState(null)
  const [message, setMessage] = useState(null)
  const [error, setError] = useState(null)
  // Bumped after every press, so the panels below read their lists again.
  const [round, setRound] = useState(0)

  const apply = useCallback((result) => {
    setState(result.state)
    if (result.status) setStatus(result.status)
  }, [])

  const load = useCallback(async () => apply(await fetchStatus()), [apply])
  const retryStatus = () => {
    setState('loading')
    load()
  }

  // Signing in on another tab flips signedIn; read the status again then.
  useEffect(() => {
    let live = true
    fetchStatus().then((result) => {
      if (live) apply(result)
    })
    return () => {
      live = false
    }
  }, [apply, signedIn])

  async function press(label, path, options = {}) {
    setRunning(label)
    setError(null)
    setMessage(null)
    try {
      const response = await apiFetch(path, { method: 'POST', ...options })
      if (!response.ok) {
        setError(await errorMessage(response))
        return null
      }
      return await response.json()
    } catch {
      setError(ACTION_ERROR)
      return null
    } finally {
      // A press may have changed any copy, so the shelf reads again.
      await refreshItems(queryClient)
      setRunning(null)
      setRound((current) => current + 1)
      await load()
    }
  }

  async function refreshStores(stores) {
    const body = stores ? { stores } : {}
    const result = await press(
      stores ? `Refreshing ${stores.join(', ')}…` : 'Refreshing stores…',
      '/api/physical/refresh',
      {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    )
    if (result) setMessage(`${result.unresolved_remaining} left to resolve`)
  }

  async function refreshRegistry() {
    const result = await press(
      'Refreshing the registry…',
      '/api/physical/refresh-registry',
    )
    if (result) {
      const synced = result.runs[0]?.items_synced ?? 0
      setMessage(
        `${synced} ${synced === 1 ? 'copy' : 'copies'} synced; ` +
          `${result.unresolved_remaining} left to resolve`,
      )
    }
  }

  async function refreshN64() {
    const run = await press(
      'Refreshing N64…',
      '/api/physical/refresh-platform?platform_id=4',
    )
    if (run) setMessage(`N64: ${run.rows_seen} games`)
  }

  async function refreshSwitch1() {
    const run = await press(
      'Refreshing Switch 1…',
      '/api/physical/refresh-switch1',
    )
    if (!run) return
    if (run.ok) {
      setMessage(`Switch 1: ${run.rows_seen} editions`)
      return
    }
    // A failed run is still HTTP 200; its first real error says why.
    const failure =
      run.errors.find((entry) => entry.code !== 'info') ?? run.errors[0]
    setError(
      failure
        ? `Switch 1 refresh failed: ${failure.detail}`
        : 'Switch 1 refresh failed',
    )
  }

  async function resolveAll() {
    setError(null)
    setMessage(null)
    let remaining = null
    try {
      for (;;) {
        setRunning(
          remaining === null ? 'Resolving…' : `${remaining} remaining…`,
        )
        const response = await apiFetch('/api/physical/resolve', {
          method: 'POST',
        })
        if (!response.ok) {
          setError(await errorMessage(response))
          return
        }
        const batch = await response.json()
        remaining = batch.unresolved_remaining
        if (batch.errors.length > 0) {
          setError(batch.errors.map((entry) => entry.detail).join('; '))
          return
        }
        if (remaining === 0) {
          setMessage('Everything is resolved')
          return
        }
        if (batch.resolved + batch.pending === 0) {
          setError(`Stopped with ${remaining} left: a batch changed nothing`)
          return
        }
      }
    } catch {
      setError(ACTION_ERROR)
    } finally {
      // A batch may have resolved copies before it stopped.
      await refreshItems(queryClient)
      setRunning(null)
      setRound((current) => current + 1)
      await load()
    }
  }

  if (state === 'unauthorized') {
    return (
      <section>
        <AdminPageHeader title={copy.sources} />
        <p>
          <Link className={RUNNING_TEXT_LINK} to="/admin">
            {copy.signIn}
          </Link>{' '}
          {copy.toSeeSources}
        </p>
      </section>
    )
  }

  const busy = running !== null
  const sources = status
    ? [...status.sources].sort(
        (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind),
      )
    : []

  return (
    <section>
      <AdminPageHeader
        title={copy.sources}
        description="What exists physically, and in which format: the r/NSCollectors registries for Switch 2 and Switch 1, the boutique stores, and IGDB’s N64 list."
      >
        <button
          type="button"
          className={SMALL}
          disabled={busy}
          onClick={() => refreshStores()}
        >
          {copy.refreshStores}
        </button>
        <button
          type="button"
          className={SMALL}
          disabled={busy}
          onClick={refreshRegistry}
        >
          {copy.refreshRegistry}
        </button>
        <button
          type="button"
          className={SMALL}
          disabled={busy}
          onClick={refreshN64}
        >
          {copy.refreshN64}
        </button>
        <button
          type="button"
          className={SMALL}
          disabled={busy}
          onClick={refreshSwitch1}
        >
          {copy.refreshSwitch1}
        </button>
        <button
          type="button"
          className={SMALL}
          disabled={busy}
          onClick={resolveAll}
        >
          {copy.resolve}
        </button>
      </AdminPageHeader>

      <p
        className="min-h-6 text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        {running ?? message ?? ''}
      </p>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}

      <LoadState
        loading={state === 'loading'}
        failed={state === 'error'}
        stale={!!status}
        onRetry={retryStatus}
      />

      {status && (
        <>
          <StatTiles label="Source totals">
            {TOTAL_LABELS.map(([key, label]) => (
              <StatTile
                key={key}
                label={label}
                value={status.totals[key] ?? 0}
              />
            ))}
          </StatTiles>
          {status.totals.switch1_unmatched > 0 && (
            <p className={MUTED}>
              {unmatchedWords(status.totals.switch1_unmatched)}
            </p>
          )}

          <div className={TABLE_WRAP}>
            <table className={DATA_TABLE}>
              <caption className="visually-hidden">{copy.sources}</caption>
              <thead>
                <tr>
                  <th scope="col" className={DATA_TH}>
                    {copy.source}
                  </th>
                  <th scope="col" className={DATA_TH}>
                    {copy.lastRefreshed}
                  </th>
                  <th scope="col" className={DATA_TH}>
                    {copy.rows}
                  </th>
                  <th scope="col" className={DATA_TH}>
                    {copy.state}
                  </th>
                  <th scope="col" className={DATA_TH}>
                    <span className="visually-hidden">{copy.actions}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sources.map((source) => (
                  <SourceRow
                    key={source.source}
                    source={source}
                    busy={busy}
                    onRefreshStore={(key) => refreshStores([key])}
                  />
                ))}
              </tbody>
            </table>
          </div>

          <NeedsMatch
            key={`needs-${round}`}
            onChange={load}
            noPlatform={status.totals.keys_without_platform ?? 0}
          />
          <Disagreements key={`disagreements-${round}`} />
        </>
      )}
    </section>
  )
}
