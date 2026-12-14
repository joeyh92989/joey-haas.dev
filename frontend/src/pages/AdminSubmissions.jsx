import { useCallback, useEffect, useRef, useState } from 'react'
import { useOutletContext } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import { btn } from '../components/closetClasses.js'
import {
  CLOSET_TOAST,
  CLOSET_TOAST_ACTS,
} from '../components/closetReviewClasses.js'
import { box } from '../components/adminShellClasses.js'
import { adminCopy } from '../content/adminCopy.js'
import { EMPTY } from '../content/emptyStates.js'
import { apiFetch } from '../lib/api.js'
import { DAY } from '../lib/formatDate.js'
import { READ_DEADLINE_MS, withDeadline } from '../lib/waits.js'

const JSON_HEADERS = { 'Content-Type': 'application/json' }

/** Whether a failed read was refused for the session (401 or 403). */
const refused = (response) =>
  response?.status === 401 || response?.status === 403

/** The route's order, kept after a local change: pending first, then newest. */
function ordered(rows) {
  return [...rows].sort((a, b) => {
    const pendingFirst =
      (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1)
    if (pendingFirst) return pendingFirst
    return String(b.created_at).localeCompare(String(a.created_at))
  })
}

/** The day a row arrived, "Dec 10", in UTC like the stored stamp. */
function day(stamp) {
  const date = new Date(stamp)
  return Number.isNaN(date.getTime()) ? '' : DAY.format(date)
}

/** The undo toast after a decision. Only the words are announced. */
function UndoToast({ toast, busy, undoRef, onUndo, onDismiss }) {
  return (
    <div className={`closet-toast ${CLOSET_TOAST}`}>
      <span role="status">{toast.words}</span>
      <span className={`closet-toast-acts ${CLOSET_TOAST_ACTS}`}>
        {toast.id != null && (
          <button
            ref={undoRef}
            type="button"
            className={btn('plain', 'sm')}
            disabled={busy}
            onClick={onUndo}
          >
            {adminCopy.submissions.undo}
          </button>
        )}
        <button
          type="button"
          className={btn('ghost', 'sm')}
          onClick={onDismiss}
        >
          {adminCopy.submissions.dismiss}
        </button>
      </span>
    </div>
  )
}

/**
 * `/admin/site/submissions`: what visitors suggested from the Shelf form,
 * from `GET /api/submissions` (pending first). Approve and Reject are one
 * POST each; the toast's Undo posts `pending`. Submitted text is a
 * stranger's: it is only ever rendered as text. The Site area's badge
 * follows each change through `setSubmissionsPending`.
 */
export default function AdminSubmissions() {
  const context = useOutletContext() ?? {}
  const setSubmissionsPending = context.setSubmissionsPending
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)
  const [ended, setEnded] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState(null)
  const [toast, setToast] = useState(null)
  // Where focus goes after the next render: the clicked button unmounts, so
  // a decision lands on the toast's Undo and an Undo on its row's Approve.
  // Bumped, never set back, so one ask moves focus once.
  const [focusAsk, setFocusAsk] = useState({ n: 0, to: null })
  const undoRef = useRef(null)
  const approveRefs = useRef({})

  useEffect(() => {
    const controller = new AbortController()
    withDeadline(
      async (signal) => {
        const response = await apiFetch('/api/submissions', { signal })
        if (!response.ok) throw response
        return response.json()
      },
      { ms: READ_DEADLINE_MS, signal: controller.signal },
    )
      .then((body) => {
        if (controller.signal.aborted) return
        setRows(ordered(body.items))
        setError(null)
        setEnded(false)
      })
      .catch((failure) => {
        if (controller.signal.aborted) return
        setEnded(refused(failure))
        setError(adminCopy.submissions.readFailed)
      })
    return () => controller.abort()
  }, [attempt])

  useEffect(() => {
    if (!focusAsk.n) return
    if (focusAsk.to === 'undo') undoRef.current?.focus()
    else approveRefs.current[focusAsk.to]?.focus()
  }, [focusAsk])

  // The badge counts from the server, not from this page's list, which is
  // capped at 200 (the layout reads it once at sign-in). A failed read leaves the badge as it was.
  const refreshBadge = useCallback(async () => {
    try {
      const response = await apiFetch('/api/submissions/count')
      if (!response.ok) return
      const body = await response.json()
      if (typeof body?.pending === 'number')
        setSubmissionsPending?.(body.pending)
    } catch {
      // Keep the last count.
    }
  }, [setSubmissionsPending])

  // The layout reads the count once at sign-in; read it again with the list.
  useEffect(() => {
    if (rows) refreshBadge()
    // Once per loaded list, not per local change (decisions refresh it).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows === null, attempt])

  const retry = useCallback(() => {
    setError(null)
    setAttempt((n) => n + 1)
  }, [])

  async function decide(row, status, words) {
    if (busy) return
    setBusy(true)
    setActionError(null)
    try {
      const response = await apiFetch(`/api/submissions/${row.id}/decide`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ status }),
      })
      if (response.status === 404) {
        // Gone already: drop the row rather than leave a dead button.
        setRows((current) => current.filter((r) => r.id !== row.id))
        setToast(null)
        refreshBadge()
        return
      }
      if (refused(response)) {
        // The session ended: say so (as the list read does), not "couldn't be saved".
        setEnded(true)
        setToast(null)
        return
      }
      if (!response.ok) {
        setActionError(adminCopy.submissions.decideFailed)
        return
      }
      const updated = await response.json()
      setRows((current) =>
        ordered(current.map((r) => (r.id === updated.id ? updated : r))),
      )
      setToast(
        status === 'pending'
          ? { words: adminCopy.submissions.undone(row.title) }
          : { id: row.id, words },
      )
      setFocusAsk((ask) => ({
        n: ask.n + 1,
        to: status === 'pending' ? row.id : 'undo',
      }))
      refreshBadge()
    } catch {
      setActionError(adminCopy.submissions.decideFailed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="grid gap-4" aria-busy={!rows && !error}>
      <AdminPageHeader
        title={adminCopy.submissions.title}
        description={adminCopy.submissions.description}
      />

      <LoadState
        loading={!rows && !error}
        failed={!!error}
        ended={ended}
        message={error ?? undefined}
        onRetry={retry}
      />

      {actionError && (
        <p className="admin-error" role="alert">
          {actionError}
        </p>
      )}

      {toast && (
        <UndoToast
          toast={toast}
          busy={busy}
          undoRef={undoRef}
          onUndo={() => {
            const target = rows.find((r) => r.id === toast.id)
            if (!target) {
              setToast(null)
              return
            }
            decide(target, 'pending')
          }}
          onDismiss={() => setToast(null)}
        />
      )}

      {rows && rows.length === 0 && (
        <EmptyState
          title={EMPTY.submissions.none}
          line={EMPTY.submissions.line}
        />
      )}

      {rows && rows.length > 0 && (
        <ul
          aria-label={adminCopy.submissions.list}
          className="m-0 grid list-none gap-3 p-0"
        >
          {rows.map((row) => (
            <li key={row.id} className={`${box} grid gap-2 p-4`}>
              <h2 className="m-0 font-sans text-[1rem] font-semibold">
                {row.title}
              </h2>
              <p className="muted m-0 text-[0.875rem]">
                {[
                  row.by_name && adminCopy.submissions.from(row.by_name),
                  day(row.created_at),
                  row.status !== 'pending' &&
                    adminCopy.submissions.decided[row.status],
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {row.message && (
                <blockquote className="m-0 border-l-2 border-border pl-3 whitespace-pre-wrap">
                  {row.message}
                </blockquote>
              )}
              {row.status === 'pending' && (
                <div className="flex flex-wrap gap-2">
                  <button
                    ref={(node) => {
                      if (node) approveRefs.current[row.id] = node
                      else delete approveRefs.current[row.id]
                    }}
                    type="button"
                    className={btn('plain', 'sm')}
                    disabled={busy}
                    onClick={() =>
                      decide(
                        row,
                        'approved',
                        adminCopy.submissions.toast('approved', row.title),
                      )
                    }
                  >
                    {adminCopy.submissions.approve}
                  </button>
                  <button
                    type="button"
                    className={btn('ghost', 'sm')}
                    disabled={busy}
                    onClick={() =>
                      decide(
                        row,
                        'rejected',
                        adminCopy.submissions.toast('rejected', row.title),
                      )
                    }
                  >
                    {adminCopy.submissions.reject}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
