import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import LoadState from '../../../components/LoadState.jsx'
import MetadataPicker from '../../../components/MetadataPicker.jsx'
import { NEEDS_MATCH_ROW } from '../../../components/adminPageClasses.js'
import {
  FIELD_AUTO,
  MUTED,
  SMALL,
} from '../../../components/adminDataClasses.js'
import { ACTION_ERROR } from '../../../content/status.js'
import { adminCopy } from '../../../content/adminCopy.js'
import { apiFetch, errorMessage } from '../../../lib/api.js'
import { refreshItems } from '../../../lib/refreshItems.js'
import { useLiveRead } from '../../../lib/useLiveRead.js'
import {
  CANDIDATE,
  PLATFORM_CHOICES,
  candidateLabel,
  showingWords,
} from './catalogueLib.js'

const copy = adminCopy.catalogue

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

export default function NeedsMatch({ onChange, noPlatform = 0 }) {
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
