import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ADMIN_KEYS, onSessionEnded, readQuery } from '../lib/adminQueries.js'
import { useLocation } from 'react-router'
import { adminCopy } from '../content/adminCopy.js'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import FilterChips from '../components/FilterChips.jsx'
import GarmentTable from '../components/GarmentTable.jsx'
import GarmentTile from '../components/GarmentTile.jsx'
import AddSection from '../components/intake/AddSection.jsx'
import {
  LOAD_ERROR,
  SESSION_ENDED,
  STILL_TAGGING,
  TAGGING_TIMEOUT,
  WAKING,
  taggingWait,
} from '../content/status.js'
import { apiFetch, errorMessage } from '../lib/api.js'
import {
  CATEGORIES,
  DEFAULT_FILTER,
  MAX_ATTEMPTS,
  STATUSES,
  TAG_BATCH_SIZE,
  VIEW_PREF,
  chipCounts,
  countsLine,
  filterGarments,
  settleFilter,
  lacksDetails,
  needsDetailsLabel,
  NEEDS_DETAILS_FILTER,
  CHECK_WARMTH_FILTER,
  HAMPER_FILTER,
  checkWarmthLabel,
  hamperLabel,
  warmthFlagged,
  warmthToCheck,
  tagResult,
} from '../lib/closet.js'
import {
  doLaundry,
  laundryRefusal,
  refreshGarments,
  undoLaundry,
  undoneWords,
  washedWords,
} from '../lib/closetLaundry.js'
import { readShelfPref, writeShelfPref } from '../lib/shelf.js'
import { useElapsed } from '../lib/useElapsed.js'
import {
  SLOW_LOAD_AFTER_S,
  STILL_WORKING_AFTER_S,
  WaitTimeout,
  withDeadline,
} from '../lib/waits.js'
import {
  btn,
  chipBtn,
  CLOSET_TOOLBAR,
  CLOSET_TOOLBAR_END,
  GARMENT_GRID,
  PHONE_ROW,
} from '../components/closetClasses.js'
import {
  CLOSET_TOAST,
  CLOSET_TOAST_ACTS,
} from '../components/closetReviewClasses.js'
import {
  INTAKE_WAITING,
  INTAKE_WAITING_ACTIONS,
} from '../components/intakeClasses.js'

/** The words for a failed garments read: a lost session or a plain failure. */
function readError(error) {
  const status = error?.status
  return status === 401 || status === 403 ? SESSION_ENDED : LOAD_ERROR
}

/** A piece the tag queue will still take: untagged, never saved by hand. */
function queued(garment) {
  return (
    garment.status === 'untagged' &&
    garment.tag_source == null &&
    garment.tag_attempts < MAX_ATTEMPTS
  )
}

/**
 * The Closet, at /admin/closet: every garment as a grid of 4:5 tiles or a
 * table with wear meters, filtered by status (Active by default), slot and
 * the Warm and Smart attributes. The add bar types a piece by hand, and its
 * ▤ Photos opens a clothes sitting straight at Shoot, where each photo is
 * an untagged garment at once (intake, AC 7). "N photos waiting · Tag now"
 * runs one batch of the tag queue; Show them, or arriving from a sitting
 * (`state.closetStatus`), shows the untagged pieces.
 *
 * The grid/list choice is kept per browser under `shelf.admin.closet.view`.
 */
export default function AdminCloset() {
  const location = useLocation()
  const queryClient = useQueryClient()
  // A lost session purges the cache; the page must not read again into it.
  const [ended, setEnded] = useState(false)
  useEffect(
    () => onSessionEnded(queryClient, () => setEnded(true)),
    [queryClient],
  )
  const garmentsRead = useQuery({
    ...readQuery(ADMIN_KEYS.closetGarments),
    enabled: !ended,
  })
  const closet = garmentsRead.data ?? null
  const error = ended
    ? SESSION_ENDED
    : garmentsRead.isError && garmentsRead.data === undefined
      ? readError(garmentsRead.error)
      : null
  const [slow, setSlow] = useState(false)
  const [filter, setFilter] = useState(() =>
    location.state?.closetStatus === 'untagged'
      ? { ...DEFAULT_FILTER, status: 'untagged', untaggedToo: false }
      : DEFAULT_FILTER,
  )
  const [view, setView] = useState(() => {
    const stored = readShelfPref(VIEW_PREF, 'grid')
    return stored === 'list' ? 'list' : 'grid'
  })
  // {state: 'tagging', count} or {state: 'done', result, failed}, or null
  // before Tag now. `count` is how many queued photos the call was sent.
  const [tagging, setTagging] = useState(null)
  const elapsed = useElapsed(tagging?.state === 'tagging')
  // The laundry's toast: {words, undo: {ids, token} | null}; null when none.
  const [toast, setToast] = useState(null)
  // The laundry's own error, in the route's words (a 409 is not the lock).
  const [laundryError, setLaundryError] = useState(null)
  const [washing, setWashing] = useState(false)
  // The toast's words are the page's stable focus target (tabIndex -1).
  const noteRef = useRef(null)
  const [focusTick, setFocusTick] = useState(0)
  useEffect(() => {
    if (focusTick > 0) noteRef.current?.focus()
  }, [focusTick])
  // Aborts Tag now's wait on unmount, so nothing is set after it.
  const unmounted = useRef(null)
  useEffect(() => {
    const controller = new AbortController()
    unmounted.current = controller
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!garmentsRead.isPending) return undefined
    const timer = setTimeout(() => setSlow(true), SLOW_LOAD_AFTER_S * 1000)
    return () => clearTimeout(timer)
  }, [garmentsRead.isPending])

  // The garments just read may disagree with the badge's cached counts (a
  // tagged batch, a laundry run): then have the counts read again. Equal or
  // not cached yet (the layout's own read is on its way) asks for nothing, so
  // a plain visit costs no second request. This page reads no counts key
  // through a query, so the invalidation cannot retrigger it.
  useEffect(() => {
    if (!closet) return
    const cached = queryClient.getQueryData(ADMIN_KEYS.closetCounts)
    if (cached && cached.untagged !== closet.counts.untagged)
      queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.closetCounts })
  }, [closet, queryClient])

  const garments = useMemo(() => closet?.garments ?? [], [closet])
  const counts = useMemo(() => chipCounts(garments), [garments])
  const needDetails = useMemo(
    () => garments.filter(lacksDetails).length,
    [garments],
  )
  const flagged = useMemo(() => warmthFlagged(closet), [closet])
  const warmthCount = useMemo(
    () => warmthToCheck(garments, flagged).length,
    [garments, flagged],
  )
  const hamperCount = closet?.counts.in_hamper ?? 0
  const waiting = useMemo(() => garments.filter(queued).length, [garments])
  const shown = useMemo(
    () => filterGarments(garments, filter, flagged),
    [garments, filter, flagged],
  )

  function changeView(next) {
    setView(next)
    writeShelfPref(VIEW_PREF, next)
  }

  /** Reads the garments again through the cache: every write here (and the
   * add bar's) ends in it. */
  async function reread() {
    await refreshGarments(queryClient)
  }

  async function tagNow() {
    setTagging({
      state: 'tagging',
      count: Math.min(waiting, TAG_BATCH_SIZE),
    })
    const stop = unmounted.current.signal
    let result
    let failed = false
    try {
      result = await withDeadline(
        async (signal) => {
          const response = await apiFetch('/api/closet/tag', {
            method: 'POST',
            signal,
          })
          if (response.status === 409) return 'tagging is already running'
          if (!response.ok) return await errorMessage(response)
          return tagResult(await response.json())
        },
        { signal: stop },
      )
    } catch (failure) {
      // The page may be gone but the server may have tagged: always re-read.
      if (stop.aborted) {
        void reread()
        return
      }
      if (failure instanceof WaitTimeout) {
        result = TAGGING_TIMEOUT
        failed = true
      } else result = 'tagging did not start. Check your connection'
    }
    if (stop.aborted) {
      void reread()
      return
    }
    setTagging({ state: 'done', result, failed })
    await reread()
  }

  /** Moves focus to the toast's words once the next render lands: a control
   * that unmounts while focused would drop focus to the page body. */
  function focusNote() {
    setFocusTick((n) => n + 1)
  }

  /** Marks the washed ids clean in the list on screen, so a lost re-read
   * cannot leave a stale "Did laundry (N)" behind. */
  function markWashed(ids) {
    const washed = new Set(ids)
    queryClient.setQueryData(
      ADMIN_KEYS.closetGarments,
      (was) =>
        was && {
          ...was,
          garments: was.garments.map((g) =>
            washed.has(g.id)
              ? { ...g, in_hamper_since: null, in_hamper: false }
              : g,
          ),
          counts: { ...was.counts, in_hamper: 0 },
        },
    )
  }

  /** Did laundry: one tap, no confirm; the toast's Undo is the net (D6). */
  async function washHamper() {
    if (washing) return
    setWashing(true)
    setLaundryError(null)
    const live = toast?.undo ?? null
    const stop = unmounted.current.signal
    try {
      const response = await doLaundry({ signal: stop })
      if (!response.ok) {
        setLaundryError(await laundryRefusal(response))
        return
      }
      const answer = await response.json()
      markWashed(answer.ids)
      if (answer.token) {
        setToast({
          words: washedWords(answer.ids),
          undo: { ids: answer.ids, token: answer.token },
        })
      } else {
        // An empty run offers no Undo, and must not take a live one away.
        setToast({ words: washedWords(answer.ids), undo: live })
      }
      await reread()
      focusNote()
    } catch {
      // The reply may have been lost after the wash, or the page left mid-write:
      // the server may have changed either way, so always read the truth.
      if (stop.aborted) void reread()
      else {
        setLaundryError(adminCopy.closetLaundry.failed)
        await reread()
      }
    } finally {
      if (!stop.aborted) setWashing(false)
    }
  }

  async function undoWash() {
    if (washing || !toast?.undo) return
    setWashing(true)
    setLaundryError(null)
    const stop = unmounted.current.signal
    try {
      const response = await undoLaundry(toast.undo, { signal: stop })
      if (!response.ok) {
        // The undo is gone (spent, replaced or stale): the toast offering it
        // goes too, and the route's own words stay on the page.
        setLaundryError(await laundryRefusal(response))
        if (response.status === 409) {
          setToast(null)
          focusNote()
        }
        return
      }
      setToast({ words: undoneWords(await response.json()), undo: null })
      await reread()
      focusNote()
    } catch {
      if (stop.aborted) void reread()
      else {
        setLaundryError(adminCopy.closetLaundry.failed)
        await reread()
      }
    } finally {
      if (!stop.aborted) setWashing(false)
    }
  }

  const header = (
    <AdminPageHeader
      title={adminCopy.closet.title}
      description={countsLine(closet?.counts)}
    />
  )

  if (!closet) {
    return (
      <section>
        {header}
        {error ? (
          <p className="admin-error" role="alert">
            {error}
          </p>
        ) : (
          <p className="muted" role="status">
            {slow ? WAKING : 'Loading…'}
          </p>
        )}
      </section>
    )
  }

  return (
    <section className="closet">
      {header}
      <AddSection area="closet" onAdded={reread}>
        {(waiting > 0 || tagging) && (
          <div className={`intake-waiting ${INTAKE_WAITING}`}>
            <span>
              {tagging?.state === 'tagging' ? (
                <>
                  <span role="status">{taggingWait(tagging.count)}</span>
                  {/* The counter ticks every second: outside the live region. */}
                  {' · '}
                  {elapsed} s
                  {elapsed >= STILL_WORKING_AFTER_S && (
                    <span role="status"> {STILL_TAGGING}</span>
                  )}
                </>
              ) : tagging?.state === 'done' ? (
                !tagging.failed && (
                  <span role="status">Tag now: {tagging.result}</span>
                )
              ) : (
                <span role="status">
                  <b>
                    {waiting} {waiting === 1 ? 'photo' : 'photos'} waiting
                  </b>{' '}
                  for tags
                </span>
              )}
            </span>
            {tagging?.state === 'done' && tagging.failed && (
              <p className="admin-error" role="alert">
                {tagging.result}
              </p>
            )}
            <span
              className={`intake-waiting-actions ${INTAKE_WAITING_ACTIONS}`}
            >
              <button
                type="button"
                className={`${btn()} ${PHONE_ROW}`}
                onClick={() =>
                  setFilter({
                    ...DEFAULT_FILTER,
                    status: 'untagged',
                    untaggedToo: false,
                  })
                }
              >
                {adminCopy.closet.showThem}
              </button>
              {waiting > 0 && (
                <button
                  type="button"
                  className={`${btn('primary')} ${PHONE_ROW}`}
                  disabled={tagging?.state === 'tagging'}
                  onClick={tagNow}
                >
                  {adminCopy.closet.tagNow}
                </button>
              )}
            </span>
          </div>
        )}
        <div className={`closet-toolbar ${CLOSET_TOOLBAR}`}>
          <FilterChips
            labelled
            groups={[
              {
                key: 'status',
                label: 'Status',
                options: STATUSES.map((s) => ({
                  ...s,
                  count: counts.status[s.value],
                })),
              },
              {
                key: 'category',
                label: 'Slot',
                options: CATEGORIES.map((c) => ({
                  value: c.value,
                  label: c.plural,
                  count: counts.category[c.value],
                })),
              },
            ]}
            toggles={[
              { key: 'warm', label: 'Warm', count: counts.warm },
              { key: 'smart', label: 'Smart', count: counts.smart },
            ]}
            togglesRow
            togglesLabel="Show only"
            extraToggles={
              <>
                {(needDetails > 0 || filter.needsDetails) && (
                  <button
                    type="button"
                    className={chipBtn}
                    aria-pressed={filter.needsDetails}
                    onClick={() =>
                      setFilter(
                        filter.needsDetails
                          ? DEFAULT_FILTER
                          : NEEDS_DETAILS_FILTER,
                      )
                    }
                  >
                    {needsDetailsLabel(needDetails)}
                  </button>
                )}
                {(warmthCount > 0 || filter.checkWarmth) && (
                  <button
                    type="button"
                    className={chipBtn}
                    aria-pressed={filter.checkWarmth}
                    onClick={() =>
                      setFilter(
                        filter.checkWarmth
                          ? DEFAULT_FILTER
                          : CHECK_WARMTH_FILTER,
                      )
                    }
                  >
                    {checkWarmthLabel(warmthCount)}
                  </button>
                )}
                {(hamperCount > 0 || filter.inHamper) && (
                  <button
                    type="button"
                    className={chipBtn}
                    aria-pressed={filter.inHamper}
                    onClick={() => {
                      setFilter(
                        filter.inHamper ? DEFAULT_FILTER : HAMPER_FILTER,
                      )
                      // At 0 the chip goes once it is released.
                      if (hamperCount === 0) focusNote()
                    }}
                  >
                    {hamperLabel(hamperCount)}
                  </button>
                )}
              </>
            }
            value={filter}
            onChange={(next) => setFilter((prev) => settleFilter(prev, next))}
          />
          <div className={`closet-toolbar-end ${CLOSET_TOOLBAR_END}`}>
            {hamperCount > 0 && (
              <button
                type="button"
                className={btn('primary', 'sm')}
                disabled={washing}
                onClick={washHamper}
              >
                {adminCopy.closetLaundry.didLaundry(hamperCount)}
              </button>
            )}
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label={adminCopy.closet.view}
            >
              {[
                ['grid', 'Grid'],
                ['list', 'List'],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={chipBtn}
                  aria-pressed={view === value}
                  onClick={() => changeView(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Always mounted, so a screen reader hears each change of words;
            drawn as the toast while there is one. */}
        <div className={toast ? `closet-toast ${CLOSET_TOAST}` : 'sr-only'}>
          <span role="status" tabIndex={-1} ref={noteRef}>
            {toast?.words ?? ''}
          </span>
          {toast && (
            <span className={`closet-toast-acts ${CLOSET_TOAST_ACTS}`}>
              {toast.undo && (
                <button
                  type="button"
                  className={btn('plain', 'sm')}
                  disabled={washing}
                  onClick={undoWash}
                >
                  {adminCopy.closetLaundry.undo}
                </button>
              )}
              <button
                type="button"
                className={btn('ghost', 'sm')}
                disabled={washing}
                onClick={() => {
                  setToast(null)
                  focusNote()
                }}
              >
                {adminCopy.closetLaundry.dismiss}
              </button>
            </span>
          )}
        </div>
        {laundryError && (
          <p className="admin-error" role="alert">
            {laundryError}
          </p>
        )}

        {error && (
          <p className="admin-error" role="alert">
            {error}
          </p>
        )}

        {garments.length === 0 ? (
          <p className="muted">{adminCopy.closet.nothingYet}</p>
        ) : shown.length === 0 ? (
          <p className="muted">{adminCopy.closet.nothingMatches}</p>
        ) : view === 'list' ? (
          <GarmentTable garments={shown} />
        ) : (
          <ul className={`garment-grid ${GARMENT_GRID}`}>
            {shown.map((garment) => (
              <li key={garment.id}>
                <GarmentTile garment={garment} />
              </li>
            ))}
          </ul>
        )}
      </AddSection>
    </section>
  )
}
