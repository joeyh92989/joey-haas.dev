import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import EmptyState from '../components/EmptyState.jsx'
import HistoryEditorSheet from '../components/HistoryEditorSheet.jsx'
import LoadState from '../components/LoadState.jsx'
import OutfitSwatches from '../components/OutfitSwatches.jsx'
import {
  btn,
  closetCard,
  HISTORY_ACT,
  HISTORY_CUTOFF,
  HISTORY_DAY,
  HISTORY_MORE,
  WEEK_DATE,
  WEEK_DATE_SUB,
  WEEK_DATE_TEXT,
  WEEK_LEDGER,
  WEEK_LOOK,
  WEEK_NAMES,
  WEEK_OCC,
  WEEK_SRC,
  WEEK_STATUS_LINE,
  WEEK_WHAT,
} from '../components/closetClasses.js'
import { adminCopy } from '../content/adminCopy.js'
import {
  HISTORY_PAGE,
  OCCASION_LABELS,
  loadHistory,
  longDate,
} from '../lib/closet.js'
import { DAY, WEEKDAY_SHORT, ownerDay } from '../lib/formatDate.js'
import { ADMIN_KEYS, readQuery } from '../lib/adminQueries.js'
import { useLiveRead } from '../lib/useLiveRead.js'

const copy = adminCopy.closetHistory

/** "Office, by bike". */
function occasionWords(entry) {
  const label = OCCASION_LABELS[entry.occasion] ?? entry.occasion
  return `${label}${entry.bike ? adminCopy.closetWeek.bikeSuffix : ''}`
}

/**
 * A worn day's garments with what the closet list knows of each: the history
 * route sends only slot and id.
 *
 * @param {{slot: string, id: string}[]} garments
 * @param {Map<string, object>|null} closet The closet list by id; null until read.
 */
function looks(garments, closet) {
  if (!closet) return []
  return garments.map(({ slot, id }) => {
    const known = closet.get(id)
    return {
      slot,
      id,
      name: known?.name ?? copy.unknownPiece,
      primary_hex: known?.primary_hex ?? null,
      image: known?.image ?? null,
    }
  })
}

/**
 * The closet's worn days, at /admin/closet/history: newest first, an Edit on
 * each day that can still change, and "Add a missed day" in the header. The
 * editor itself is `HistoryEditorSheet`.
 */
export default function AdminClosetHistory() {
  const first = useLiveRead(
    () => loadHistory({ limit: HISTORY_PAGE }),
    [HISTORY_PAGE],
  )
  const closetRead = useQuery(readQuery(ADMIN_KEYS.closetGarments))
  const [more, setMore] = useState({ days: [], loading: false, failed: false })
  const [editor, setEditor] = useState({
    open: false,
    day: null,
    initial: null,
  })
  const [status, setStatus] = useState('')
  const statusRef = useRef(null)

  const closet = closetRead.data
    ? new Map(closetRead.data.garments.map((g) => [g.id, g]))
    : null
  const days = first.data ? [...first.data.days, ...more.days] : []
  const total = first.data?.total ?? 0

  async function loadMore() {
    setMore((m) => ({ ...m, loading: true, failed: false }))
    try {
      const page = await loadHistory({
        limit: HISTORY_PAGE,
        offset: days.length,
      })
      setMore((m) => ({
        days: [...m.days, ...page.days],
        loading: false,
        failed: false,
      }))
    } catch {
      setMore((m) => ({ ...m, loading: false, failed: true }))
    }
  }

  function open(day) {
    setEditor({
      open: true,
      day: day?.day ?? null,
      initial: day ?? null,
    })
  }

  function saved(result) {
    setEditor((e) => ({ ...e, open: false }))
    setStatus(result?.text ?? '')
    // Reset first, so a page loaded before the save cannot repeat a day.
    setMore({ days: [], loading: false, failed: false })
    first.retry()
    // The sheet closes and its focus return target may be gone (the Edit
    // button of a day that just left): the status line says what happened.
    setTimeout(() => statusRef.current?.focus(), 0)
  }

  const header = (
    <AdminPageHeader title={copy.title} description={copy.description}>
      <button
        type="button"
        className={btn('primary')}
        onClick={() => open(null)}
      >
        {copy.add}
      </button>
    </AdminPageHeader>
  )

  const sheet = (
    <HistoryEditorSheet
      open={editor.open}
      day={editor.day}
      initial={editor.initial}
      onClose={() => setEditor((e) => ({ ...e, open: false }))}
      onSaved={saved}
    />
  )

  if (!first.data) {
    return (
      <section>
        {header}
        <LoadState
          loading={!first.failed}
          failed={first.failed}
          onRetry={first.retry}
        />
        {sheet}
      </section>
    )
  }

  const today = ownerDay()
  let cutoffShown = false
  const rows = days.map((entry) => {
    const line = []
    if (!entry.editable && !cutoffShown) {
      cutoffShown = true
      line.push(
        <li
          key={`cutoff-${entry.day}`}
          role="separator"
          className={HISTORY_CUTOFF}
        >
          {copy.cutoff}
        </li>,
      )
    }
    const tiles = looks(entry.garments, closet)
    line.push(
      <li key={entry.day} className={`${closetCard} ${HISTORY_DAY}`}>
        <h2 className={`m-0 ${WEEK_DATE}`}>
          <span className={WEEK_DATE_TEXT}>
            {WEEKDAY_SHORT.format(new Date(entry.day))}
          </span>
          <span className="sr-only">, </span>
          <span className={WEEK_DATE_SUB}>
            {DAY.format(new Date(entry.day))}
          </span>
        </h2>
        <div className={WEEK_WHAT}>
          <span className={WEEK_OCC}>{occasionWords(entry)}</span>
          <span className={WEEK_SRC}>{copy.pieces(entry.garments.length)}</span>
        </div>
        {tiles.length > 0 && (
          <div className={WEEK_LOOK}>
            <OutfitSwatches garments={tiles} />
            <span className={WEEK_NAMES}>
              {tiles.map((tile) => tile.name).join(', ')}
            </span>
          </div>
        )}
        {entry.editable && entry.day !== today && (
          <div className={HISTORY_ACT}>
            <button
              type="button"
              className={btn('plain', 'sm')}
              aria-label={copy.editDay(longDate(entry.day))}
              onClick={() => open(entry)}
            >
              {copy.edit}
            </button>
          </div>
        )}
      </li>,
    )
    return line
  })

  return (
    <section>
      {header}
      <p
        ref={statusRef}
        tabIndex={-1}
        role="status"
        className={status ? `${WEEK_STATUS_LINE} mb-4` : 'sr-only'}
      >
        {status}
      </p>
      {days.length === 0 ? (
        <EmptyState
          title={copy.emptyTitle}
          line={copy.emptyLine}
          action={{ label: copy.add, onClick: () => open(null) }}
        />
      ) : (
        <>
          <ol className={WEEK_LEDGER}>{rows}</ol>
          <div className={HISTORY_MORE}>
            {days.length < total ? (
              <>
                <button
                  type="button"
                  className={btn()}
                  disabled={more.loading}
                  onClick={loadMore}
                >
                  {more.loading ? copy.loadingMore : copy.loadMore}
                </button>
                <span className={WEEK_SRC}>
                  {copy.shown(days.length, total)}
                </span>
              </>
            ) : (
              <p className={`m-0 ${WEEK_SRC}`}>{copy.allShown(total)}</p>
            )}
          </div>
          {first.failed && (
            <p className="admin-error" role="alert">
              {copy.rereadFailed}
            </p>
          )}
          {more.failed && (
            <p className="admin-error" role="alert">
              {copy.loadMoreFailed}
            </p>
          )}
        </>
      )}
      {sheet}
    </section>
  )
}
