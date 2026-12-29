import { useCallback, useEffect, useState } from 'react'
import { useOutletContext } from 'react-router'
import { useCanonicalKey } from '../../lib/useCanonicalKey.js'
import { spine } from '../../content/spine.js'
import { apiFetch } from '../../lib/api.js'
import { expandRanges } from '../../lib/comics.js'
import { restoreSeries, setMark, skipIssue } from '../../lib/comicEdits.js'
import { readSnapshot } from '../../lib/snapshot.js'
import { usePageTitle } from '../../lib/usePageTitle.js'
import { isItemId, itemPath } from '../../lib/spinePaths.js'
import { useLiveRead } from '../../lib/useLiveRead.js'
import { useRefreshAfterWrite } from '../../lib/useRefreshAfterWrite.js'

export function useItemPage(id) {
  const { signedIn = false } = useOutletContext() ?? {}
  const [preview, setPreview] = useState(null)
  const [expanded, setExpanded] = useState(false)
  const [runs, setRuns] = useState(null)
  // The owner's skipped issues, from the same row as the playthroughs.
  const [skipped, setSkipped] = useState(null)
  const [wall, setWall] = useState(null)

  const read = useLiveRead(
    async (signal) => {
      const response = await apiFetch(
        `/api/public/items/${encodeURIComponent(id)}`,
        { signal },
      )
      // 404: unknown or private. 422: the id is not even shaped like one
      // (/shelf/daily), so it can never name an item either.
      if (response.status === 404 || response.status === 422) {
        return { missing: true }
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    },
    [id],
  )
  const { failed, retry } = read
  const { refresh, tryAgain, afterWrite } = useRefreshAfterWrite(retry)
  const missing = read.data?.missing === true
  const loaded = missing ? null : read.data

  // The card-level fields from the build-time snapshot, painted while the
  // API wakes. The API stays authoritative: its 404 wins over a snapshot
  // taken before the item was unpublished.
  useEffect(() => {
    let cancelled = false
    readSnapshot('items').then((items) => {
      const match = items?.find((entry) => entry.id === id || entry.slug === id)
      if (!cancelled && match) setPreview(match)
    })
    return () => {
      cancelled = true
    }
  }, [id])

  // The owner's playthroughs and skips come from the admin read, which a
  // visitor cannot make; the public item carries only the dates. Quiet on
  // failure: the table is an aside, and the edit page is where it matters.
  // The owner's reads and writes are by id; the URL may carry the slug.
  const itemId = loaded?.id ?? (isItemId(id) ? id : (preview?.id ?? null))
  const fetchOwner = useCallback(async () => {
    if (!itemId) return null
    try {
      const response = await apiFetch(
        `/api/items/${encodeURIComponent(itemId)}`,
      )
      return response.ok ? await response.json() : null
    } catch {
      return null
    }
  }, [itemId])
  const applyOwner = useCallback((body) => {
    if (!body) return // The aside stays as it was.
    setRuns(body.playthroughs ?? null)
    setSkipped(new Set(expandRanges(body.issues_skipped)))
  }, [])
  const loadOwner = useCallback(
    async () => applyOwner(await fetchOwner()),
    [fetchOwner, applyOwner],
  )
  useEffect(() => {
    if (!signedIn) return undefined
    let cancelled = false
    fetchOwner().then((body) => {
      if (!cancelled) applyOwner(body)
    })
    return () => {
      cancelled = true
    }
  }, [signedIn, fetchOwner, applyOwner])

  // A comic's issue rows and editions, for the cover wall. Quiet on failure
  // (and while the series has no issue rows): the page draws without it.
  const comicReady = loaded?.type === 'comic'
  const fetchWall = useCallback(async () => {
    try {
      const response = await apiFetch(
        `/api/public/items/${encodeURIComponent(id)}/issues`,
      )
      const body = response.ok ? await response.json() : null
      return Array.isArray(body?.issues) ? body : null
    } catch {
      return null
    }
  }, [id])
  const loadWall = useCallback(async () => {
    // A failed background read keeps the last good wall, as applyOwner does.
    const body = await fetchWall()
    if (body) setWall(body)
  }, [fetchWall])
  useEffect(() => {
    if (!comicReady) return undefined
    let cancelled = false
    fetchWall().then((body) => {
      if (!cancelled) setWall(body)
    })
    return () => {
      cancelled = true
    }
  }, [comicReady, fetchWall])

  /**
   * Sets one book (a tap on a cover): the one mark route, then the public
   * detail, the wall and the owner's skips are read again, so every count on
   * the page follows. A refusal throws its own words to the wall's status line.
   */
  const markIssue = useCallback(
    async (n, state, undo = {}) => {
      try {
        const result = await setMark(itemId, n, state, undefined, undo.dates)
        // Undo puts back what the first tap moved, and a skip the tap cleared.
        if (undo.skip) await skipIssue(itemId, n)
        if (undo.restore) await restoreSeries(itemId, undo.restore)
        return result
      } finally {
        // Whichever step failed, an earlier one may have written.
        await Promise.all([refresh(), loadWall(), loadOwner()])
      }
    },
    [itemId, refresh, loadWall, loadOwner],
  )
  const shown = loaded ?? preview
  // Null on a 404, so NotFound's own title stands (see usePageTitle).
  usePageTitle(
    missing
      ? null
      : shown
        ? `${shown.title} · ${spine.name}`
        : `${spine.name} · Joey Haas`,
  )

  // An old /shelf/<uuid>/ link, or a stale key, becomes /shelf/<slug>/ (#479),
  // from the snapshot's slug when it has one, else the API's.
  useCanonicalKey(id, missing ? null : shown?.slug, itemPath)

  return {
    signedIn,
    preview,
    expanded,
    setExpanded,
    runs,
    skipped,
    wall,
    read,
    failed,
    retry,
    tryAgain,
    afterWrite,
    missing,
    loaded,
    markIssue,
  }
}
