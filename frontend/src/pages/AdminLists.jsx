import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import {
  FIELD,
  FORM_ACTIONS,
  LABEL,
  MUTED,
  FORM_PRIMARY,
} from '../components/adminDataClasses.js'
import { RUNNING_TEXT_LINK } from '../components/detailClasses.js'
import { PHONE_LINK } from '../components/sharedClasses.js'
import { adminCopy } from '../content/adminCopy.js'
import { ACTION_ERROR } from '../content/status.js'
import { apiFetch, errorMessage } from '../lib/api.js'
import { useLiveRead } from '../lib/useLiveRead.js'

const copy = adminCopy.lists

/**
 * /admin/lists: every list, private ones too, and a title to start a new one.
 * Creating goes straight to the editor, where the details, the games and
 * their order are set.
 */
export default function AdminLists() {
  const navigate = useNavigate()
  const read = useLiveRead('/api/lists')
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function create(event) {
    event.preventDefault()
    if (!title.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      const response = await apiFetch('/api/lists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: title.trim() }),
      })
      if (!response.ok) {
        setError(await errorMessage(response, { ownConflicts: true }))
        return
      }
      const made = await response.json()
      navigate(`/admin/lists/${made.id}`)
    } catch {
      setError(ACTION_ERROR)
    } finally {
      setBusy(false)
    }
  }

  const lists = read.data
  return (
    <section className="admin-lists">
      <AdminPageHeader title={copy.title} description={copy.description} />
      <form
        className="mb-6 grid max-w-xl gap-2"
        onSubmit={create}
        aria-label={copy.newTitle}
      >
        <label htmlFor="new-list-title" className={LABEL}>
          {copy.titleLabel}
        </label>
        <input
          id="new-list-title"
          className={FIELD}
          value={title}
          maxLength={200}
          onChange={(event) => setTitle(event.target.value)}
        />
        <div className={FORM_ACTIONS}>
          <button
            type="submit"
            className={FORM_PRIMARY}
            disabled={busy || !title.trim()}
          >
            {busy ? copy.creating : copy.create}
          </button>
        </div>
        {error && (
          <p role="alert" className="admin-error m-0 text-sm">
            {error}
          </p>
        )}
      </form>
      <LoadState
        loading={!lists && !read.failed}
        failed={read.failed}
        stale={!!lists}
        live={read.live}
        onRetry={read.retry}
      />
      {lists &&
        (lists.length === 0 ? (
          <EmptyState title={copy.empty} />
        ) : (
          <ul className="m-0 grid list-none gap-2 p-0">
            {lists.map((list) => (
              <li
                key={list.id}
                className="admin-list-row flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-md border border-border bg-card px-4 py-3 tap-phone"
              >
                <Link
                  className={`${RUNNING_TEXT_LINK} font-medium ${PHONE_LINK}`}
                  to={`/admin/lists/${list.id}`}
                >
                  {list.title}
                </Link>
                <span className={`${MUTED} font-mono text-xs`}>
                  {copy.countOf(list.count)} ·{' '}
                  {list.is_public ? copy.isPublic : copy.isPrivate}
                </span>
              </li>
            ))}
          </ul>
        ))}
    </section>
  )
}
