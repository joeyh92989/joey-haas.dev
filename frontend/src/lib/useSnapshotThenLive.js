// @ts-check
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiFetch } from './api.js'
import { READ_DEADLINE_MS, withDeadline } from './waits.js'
import { isValidSnapshot, readSnapshot } from './snapshot.js'

/**
 * The live API path for a snapshot whose name is not its path. `stats` is
 * the Games page's figures, so both the snapshot and the live read ask for
 * games only (`/api/public/stats?type=game`); keep `SNAPSHOTS.stats.path` in
 * scripts/fetch-snapshot.mjs the same.
 */
const LIVE_PATHS = { stats: '/api/public/stats?type=game' }

/**
 * In-flight live reads by name, so two components asking for the same name at
 * once (the room's want list and its strip both read `next`) share one
 * request. An entry is dropped when its read settles, or when its last
 * consumer lets go (which aborts the request); a later read starts fresh.
 */
const inflight = new Map()

function joinLive(name) {
  let entry = inflight.get(name)
  if (!entry) {
    const controller = new AbortController()
    entry = { count: 0, controller }
    entry.promise = withDeadline(
      async (signal) => {
        const response = await apiFetch(
          LIVE_PATHS[name] ?? `/api/public/${name}`,
          { signal },
        )
        return response.ok ? response.json() : null
      },
      { ms: READ_DEADLINE_MS, signal: controller.signal },
    )
    const mine = entry
    const forget = () => {
      if (inflight.get(name) === mine) inflight.delete(name)
    }
    mine.promise.then(forget, forget)
    inflight.set(name, entry)
  }
  entry.count += 1
  const joined = entry
  let released = false
  return {
    promise: joined.promise,
    release() {
      if (released) return
      released = true
      joined.count -= 1
      if (joined.count === 0) {
        if (inflight.get(name) === joined) inflight.delete(name)
        joined.controller.abort()
      }
    },
  }
}

const EMPTY = { data: null, live: false, failed: false }

/**
 * Paints the build-time snapshot, then swaps in the live API's answer
 * (Spine Next spec, C12). Live data wins whenever it arrives; a painted
 * snapshot outranks an error, since stale beats nothing.
 *
 * `failed: true` with `data` present means "stale but showing": the live call
 * failed, before or after the snapshot painted. Changing `name` forgets the
 * previous name's answer at once.
 *
 * @param {string} name A snapshot name; the live path is /api/public/{name}.
 * @param {{ enabled?: boolean }} [options] `enabled: false` makes no read at
 * all (no snapshot, no live call) and returns an empty answer; the hook's
 * place in the tree stays the same whether it is on or off.
 * The live read stops at `READ_DEADLINE_MS` (it then counts as failed).
 * `retry()` re-runs the live read, clears `failed` and keeps any painted data.
 * It returns a promise that resolves, never rejects, once the re-read has
 * landed or failed, with `{failed}`.
 *
 * @returns {{data: any|null, live: boolean, failed: boolean, retry: () => Promise<{failed: boolean}>}}
 */
export function useSnapshotThenLive(name, { enabled = true } = {}) {
  // The name travels with the answer, so an answer for another name is never
  // returned, and no state is reset inside the effect.
  const [state, setState] = useState({ name, ...EMPTY })
  const [attempt, setAttempt] = useState(0)
  const waiting = useRef([])

  // An update for this name starts from whatever this name has so far.
  const update = useCallback(
    (change) =>
      setState((s) => ({
        ...(s.name === name ? s : { name, ...EMPTY }),
        ...change,
      })),
    [name],
  )

  // The snapshot paints once per name; a retry does not re-read it.
  useEffect(() => {
    if (!enabled) return undefined
    let cancelled = false
    // readSnapshot never rejects (it resolves null on any failure), so it
    // needs no catch.
    readSnapshot(name).then((body) => {
      if (cancelled || !body) return
      // Live data that arrived first is never overwritten by a late snapshot.
      setState((s) => {
        const mine = s.name === name ? s : { name, ...EMPTY }
        return mine.live ? mine : { ...mine, data: body }
      })
    })
    return () => {
      cancelled = true
    }
  }, [name, enabled])

  useEffect(() => {
    if (!enabled) return undefined
    const controller = new AbortController()
    const settle = (failed) => {
      const list = waiting.current
      waiting.current = []
      list.forEach((resolve) => resolve({ failed }))
    }
    const live = joinLive(name)
    live.promise
      .then((body) => {
        if (controller.signal.aborted) return
        if (isValidSnapshot(name, body)) {
          update({ data: body, live: true, failed: false })
          settle(false)
        } else {
          update({ failed: true })
          settle(true)
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return
        update({ failed: true })
        settle(true)
      })
    return () => {
      controller.abort()
      live.release()
    }
  }, [name, attempt, update, enabled])

  // Nothing is left waiting on a read that will never land: a different name,
  // the hook switched off, or unmount supersedes the one a retry started. A
  // retry alone does not: its own attempt change is not in these deps.
  useEffect(
    () => () => {
      const list = waiting.current
      waiting.current = []
      list.forEach((resolve) => resolve({ failed: true }))
    },
    [name, enabled],
  )

  const retry = useCallback(() => {
    // Disabled makes no read, so nothing will ever land.
    if (!enabled) return Promise.resolve({ failed: true })
    setState((s) => (s.name === name ? { ...s, failed: false } : s))
    setAttempt((a) => a + 1)
    return new Promise((resolve) => waiting.current.push(resolve))
  }, [name, enabled])

  return { ...(enabled && state.name === name ? state : EMPTY), retry }
}
