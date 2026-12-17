import { useCallback, useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useOutletContext } from 'react-router'
import { ACTION_ERROR } from '../../../content/status.js'
import { apiFetch, errorMessage } from '../../../lib/api.js'
import { refreshItems } from '../../../lib/refreshItems.js'
import { fetchStatus } from './catalogueLib.js'

/**
 * The physical catalogue page's state and writes. Every refresh is
 * synchronous on the server, so a press can take a minute; `running` names
 * what is in flight. Resolve loops by itself until nothing is left to search.
 */
export function useAdminCatalogue() {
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

  return {
    state,
    status,
    running,
    message,
    error,
    round,
    load,
    retryStatus,
    refreshStores,
    refreshRegistry,
    refreshN64,
    refreshSwitch1,
    resolveAll,
  }
}
