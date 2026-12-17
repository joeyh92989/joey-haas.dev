import { useCallback, useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  STORE_LINES,
  STORE_LIST_SECTION,
} from '../components/adminPageClasses.js'
import { Link, useOutletContext } from 'react-router'
import { apiFetch, errorMessage } from '../lib/api.js'
import { refreshItems } from '../lib/refreshItems.js'
import { refreshRecs } from '../lib/refreshRecs.js'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import NextRow from '../components/NextRow.jsx'
import { spine } from '../content/spine.js'
import { groupByPlatform } from '../lib/next.js'
import { ACTION_ERROR, LOAD_ERROR } from '../content/status.js'
import { storeLabel } from '../lib/storeLines.js'
import { adminCopy } from '../content/adminCopy.js'
import {
  ANSWER,
  MUTED,
  NOTE_BOX,
  DATA_STATUS_LINE,
} from '../components/adminDataClasses.js'
import { RUNNING_TEXT_LINK } from '../components/detailClasses.js'
import { NEXT_GROUP_H3, NEXT_ROWS } from '../components/tonightClasses.js'

/** The server's sections, in the order a store visit reads them. */
const SECTION_ORDER = ['buy_now', 'preorders', 'later', 'not_on_cartridge']

const copy = spine.storeList
const pageCopy = adminCopy.storeList

const CURRENCY_SIGNS = { USD: '$', EUR: '€', GBP: '£' }

/** A listing's price as a store shows it: "$59.99", else "59.99 CAD". */
function money(line) {
  const amount = Number(line.price).toFixed(2)
  const sign = CURRENCY_SIGNS[line.currency]
  if (sign) return `${sign}${amount}`
  return line.currency ? `${amount} ${line.currency}` : amount
}

/** One store's listing as a line: store · price · pre-order. */
function storeWords(line, lines) {
  const price = line.price != null ? ` · ${money(line)}` : ''
  const preorder = line.availability === 'preorder' ? ' · pre-order' : ''
  return `${storeLabel(line, lines)}${price}${preorder}`
}

/** Where a game is listed; a line with a URL links to the store's page. */
function StoreLines({ lines }) {
  if (!lines?.length) return null
  return (
    <ul className={`store-lines ${STORE_LINES}`}>
      {lines.map((line, index) => (
        <li key={`${line.store}-${index}`}>
          {line.url ? (
            <a
              className={RUNNING_TEXT_LINK}
              href={line.url}
              rel="noreferrer noopener"
            >
              {storeWords(line, lines)}
            </a>
          ) : (
            storeWords(line, lines)
          )}
        </li>
      ))}
    </ul>
  )
}

async function fetchList() {
  try {
    const response = await apiFetch('/api/recommendations/store-list')
    if (response.status === 401) return { state: 'unauthorized' }
    if (!response.ok)
      return { state: 'error', error: await errorMessage(response) }
    return { state: 'ready', list: await response.json() }
  } catch {
    return { state: 'error', error: LOAD_ERROR }
  }
}

/**
 * Where focus should go when `button`'s row is answered and leaves: the first
 * action of the row after it, else the row before it, else the status line.
 * Read from the DOM before the row is hidden.
 */
function focusAfter(button) {
  const list = button.closest('.store-list')
  const status = list?.querySelector('[role="status"]')
  const rows = [...(list?.querySelectorAll('.next-row') ?? [])]
  const index = rows.indexOf(button.closest('.next-row'))
  const neighbour = rows[index + 1] ?? (index > 0 ? rows[index - 1] : null)
  const element = neighbour?.querySelector('button') ?? status
  return element ? { element, fallback: status } : null
}

/**
 * What to look for in a store, read from the server's sections (the same
 * ones What's next shows, with the admin fields): one column, large tap
 * targets, nothing on hover, for a phone held in an aisle. Got it is Already
 * own, Want adds the game to my list, Not interested drops it for
 * good. The row goes at once and comes back if the server refuses.
 */
export default function AdminStoreList() {
  // Captured while mounted: a write that ends after the page is gone still
  // marks the shared items and recommendation reads stale.
  const queryClient = useQueryClient()
  const { signedIn = false } = useOutletContext() ?? {}
  const [state, setState] = useState('loading')
  const [sections, setSections] = useState(null)
  const [hidden, setHidden] = useState(() => new Set())
  const [message, setMessage] = useState(null)
  const [error, setError] = useState(null)
  // Where focus goes once an answered row has left the DOM.
  const [focusTarget, setFocusTarget] = useState(null)

  const apply = useCallback((result) => {
    setState(result.state)
    if (result.state === 'ready') setSections(result.list.sections ?? {})
    if (result.error) setError(result.error)
  }, [])

  // A change of session refetches: drop the last answer (a stale "Sign in"
  // line) until the new one lands. Adjusted during render, as React advises,
  // because react-hooks/set-state-in-effect forbids it in the effect body.
  const [fetchedFor, setFetchedFor] = useState(signedIn)
  if (fetchedFor !== signedIn) {
    setFetchedFor(signedIn)
    setState('loading')
  }

  useEffect(() => {
    let live = true
    fetchList().then((result) => {
      if (live) apply(result)
    })
    return () => {
      live = false
    }
  }, [apply, signedIn])

  // An answered row unmounts the button that held focus, which would drop it
  // to the page. After the render that hides the row, hand it on instead.
  // The target is state (not a ref) so it is set in the same batch as the
  // hide; the status line is the fallback if the target left the DOM too.
  useEffect(() => {
    if (!focusTarget) return
    const { element, fallback } = focusTarget
    ;(element.isConnected ? element : fallback)?.focus()
  }, [focusTarget])

  function show(id, shown) {
    setHidden((current) => {
      const next = new Set(current)
      if (shown) next.delete(id)
      else next.add(id)
      return next
    })
  }

  /**
   * Reads again what an answer that reached the server changed: always the
   * recommendation reads (a dismissal changes the row too), and the shared
   * items read when the answer put a game on the shelf or the list.
   */
  function refreshAfter(action) {
    return Promise.all([
      refreshRecs(queryClient),
      // Own adds an item to the shelf and want files one as wanted; a
      // dismissal touches no item.
      action !== 'dismiss' ? refreshItems(queryClient) : undefined,
    ])
  }

  /** Answers a suggestion: `action` is 'own', 'want' or 'dismiss'. */
  async function answer(entry, action, button) {
    setFocusTarget(focusAfter(button))
    setError(null)
    setMessage(null)
    show(entry.id, false)
    try {
      const response = await apiFetch(
        `/api/recommendations/${entry.id}/${action}`,
        { method: 'POST' },
      )
      if (response.status === 409) {
        // The suggestion's own answer ("Already on your shelf"), not the lock.
        const why = await errorMessage(response, {
          conflictFallback: 'already answered',
        })
        setError(`${entry.title}: ${why}`)
        // A 409 may mean the row was answered elsewhere; read the lists again.
        await refreshRecs(queryClient)
        return
      }
      if (!response.ok) {
        show(entry.id, true)
        setError(await errorMessage(response))
        return
      }
      await refreshAfter(action)
      setMessage(copy.answered[action](entry.title))
    } catch {
      show(entry.id, true)
      setError(ACTION_ERROR)
      // The reply may have been lost after the write: read the truth.
      await refreshAfter(action)
    }
  }

  function actions(entry, key) {
    const choices =
      key === 'not_on_cartridge' ? ['dismiss'] : ['own', 'want', 'dismiss']
    return choices.map((action) => {
      const label = copy.answers[action]
      return (
        <button
          key={action}
          type="button"
          className={ANSWER}
          onClick={(event) => answer(entry, action, event.currentTarget)}
          aria-label={`${label}: ${entry.title}`}
        >
          {label}
        </button>
      )
    })
  }

  if (state === 'unauthorized') {
    return (
      <section>
        <AdminPageHeader title={copy.title} />
        <p>
          <Link className={RUNNING_TEXT_LINK} to="/admin">
            {pageCopy.signInLink}
          </Link>{' '}
          {copy.signIn}
        </p>
      </section>
    )
  }

  const visible = (key) =>
    (sections?.[key] ?? []).filter((entry) => !hidden.has(entry.id))
  const empty =
    sections && SECTION_ORDER.every((key) => visible(key).length === 0)

  function rows(entries, key) {
    return (
      <ul className={`next-rows ${NEXT_ROWS}`}>
        {entries.map((entry) => (
          <NextRow
            key={entry.id}
            row={entry}
            section={key}
            actions={actions(entry, key)}
            extra={
              <>
                {entry.format_note && (
                  <span className="muted">{entry.format_note}</span>
                )}
                <StoreLines lines={entry.store_lines} />
              </>
            }
          />
        ))}
      </ul>
    )
  }

  return (
    <section className="store-list">
      <AdminPageHeader title={copy.title} />
      {!empty && <p className={NOTE_BOX}>{copy.note}</p>}
      <p
        className={DATA_STATUS_LINE}
        role="status"
        aria-live="polite"
        tabIndex={-1}
      >
        {message ?? ''}
      </p>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {state === 'loading' && <p className={MUTED}>{copy.loading}</p>}
      {empty && (
        <p className={MUTED}>
          {copy.empty.before}{' '}
          <Link className={RUNNING_TEXT_LINK} to="/admin/discover">
            {pageCopy.discover}
          </Link>{' '}
          {copy.empty.and}{' '}
          <Link className={RUNNING_TEXT_LINK} to="/admin/radar">
            {pageCopy.radar}
          </Link>{' '}
          {copy.empty.after}
        </p>
      )}
      {sections &&
        SECTION_ORDER.map((key) => {
          const entries = visible(key)
          if (entries.length === 0) return null
          return (
            <section
              key={key}
              className={`store-list-section ${STORE_LIST_SECTION}`}
              aria-labelledby={`store-list-${key}`}
            >
              <h2 id={`store-list-${key}`}>{spine.next.sections[key]}</h2>
              {key === 'buy_now'
                ? groupByPlatform(entries).map((group) => (
                    <div key={group.platform} className="next-group">
                      <h3 className={NEXT_GROUP_H3}>{group.platform}</h3>
                      {rows(group.rows, key)}
                    </div>
                  ))
                : rows(entries, key)}
            </section>
          )
        })}
    </section>
  )
}
