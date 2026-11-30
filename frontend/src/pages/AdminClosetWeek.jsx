import { useEffect, useId, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import {
  WEEK_DAY_BUTTON,
  WEEK_LEDGER,
  WEEK_MARK,
  WEEK_NOTE,
  btn,
  closetCard,
} from '../components/closetClasses.js'
import { adminCopy } from '../content/adminCopy.js'
import { addDays, dayKind, loadWeek, stateWord } from '../lib/closetWeek.js'
import { WEEKDAY_DAY } from '../lib/formatDate.js'

const copy = adminCopy.closetWeek

/**
 * Closet → Week (#562): the seven days holding `?day=` (this week when left
 * out), read from `GET /api/closet/week`, which plans and stores nothing.
 * "Today" is the server's, never the browser's. One day is open at a time,
 * and Tomorrow opens tomorrow's row, or loads next week on a Saturday.
 */
export default function AdminClosetWeek() {
  const [params, setParams] = useSearchParams()
  const dayParam = params.get('day')
  const [week, setWeek] = useState(null)
  const [status, setStatus] = useState('loading')
  const [open, setOpen] = useState(null)
  const [note, setNote] = useState(null)
  const [alert, setAlert] = useState(null)
  const [attempt, setAttempt] = useState(0)
  // The row whose button takes focus once it is on screen.
  const [focusDay, setFocusDay] = useState(null)
  const held = useRef(null)
  const loadedAttempt = useRef(-1)
  const buttons = useRef({})
  const panelId = useId()

  useEffect(() => {
    const shown = held.current
    const want = dayParam ?? shown?.today
    // A day already on screen opens in place; only another week is read.
    if (
      shown &&
      loadedAttempt.current === attempt &&
      shown.days.some((entry) => entry.day === want)
    ) {
      setOpen(want)
      setStatus('ok')
      return undefined
    }
    loadedAttempt.current = attempt
    const controller = new AbortController()
    setStatus('loading')
    loadWeek(dayParam, { signal: controller.signal })
      .then(({ ok, status: code, body }) => {
        if (code === 401 || code === 403) {
          setStatus('ended')
        } else if (code === 422 && dayParam) {
          // Out of the server's window: back to this week, with a line.
          setNote(copy.outOfRange)
          setParams({}, { replace: true })
        } else if (!ok) {
          if (held.current) {
            setAlert(copy.moveFailed)
            setStatus('ok')
          } else setStatus('error')
        } else {
          held.current = body
          setWeek(body)
          setAlert(null)
          const days = body.days.map((entry) => entry.day)
          setOpen(
            dayParam && days.includes(dayParam)
              ? dayParam
              : days.includes(body.today)
                ? body.today
                : null,
          )
          setStatus('ok')
        }
      })
      .catch((error) => {
        if (error?.name === 'AbortError') return
        if (held.current) {
          setAlert(copy.moveFailed)
          setStatus('ok')
        } else setStatus('error')
      })
    return () => controller.abort()
  }, [dayParam, attempt, setParams])

  useEffect(() => {
    if (!focusDay) return
    const button = buttons.current[focusDay]
    if (!button) return
    button.focus()
    button.scrollIntoView?.({ block: 'nearest' })
    setFocusDay(null)
  }, [focusDay, week])

  const days = week?.days ?? []

  function tomorrow() {
    const day = addDays(week.today, 1)
    setFocusDay(day)
    setAlert(null)
    setNote(null)
    // Reopen it when the user collapsed it and ?day= already names it.
    if (days.some((entry) => entry.day === day)) setOpen(day)
    setParams({ day })
  }

  const last = days.at(-1)?.day
  const away = week ? !days.some((entry) => entry.day === week.today) : false
  const empty = week && days.every((entry) => entry.state === null)
  const range = week
    ? copy.range(
        WEEKDAY_DAY.format(new Date(week.start)),
        WEEKDAY_DAY.format(new Date(last)),
      )
    : undefined

  return (
    <>
      <AdminPageHeader title={copy.title} description={range}>
        {week && (
          <>
            {away && (
              <button
                type="button"
                className={btn('plain', 'sm')}
                onClick={() => {
                  setNote(null)
                  setAlert(null)
                  setParams({})
                }}
              >
                {copy.backToWeek}
              </button>
            )}
            <button
              type="button"
              className={btn('plain', 'sm')}
              onClick={tomorrow}
            >
              {copy.tomorrow}
            </button>
          </>
        )}
      </AdminPageHeader>
      <LoadState
        loading={status === 'loading'}
        failed={status === 'error'}
        ended={status === 'ended'}
        onRetry={() => setAttempt((n) => n + 1)}
      />
      {note && <p className={WEEK_NOTE}>{note}</p>}
      {alert && (
        <p className="admin-error" role="alert">
          {alert}
        </p>
      )}
      {week && empty && (
        <EmptyState
          title={copy.emptyTitle}
          line={copy.emptyLine}
          action={{ label: copy.emptyAction, to: '/admin/closet/today' }}
        />
      )}
      {week && !empty && (
        <ol className={WEEK_LEDGER}>
          {days.map((entry) => {
            const kind = dayKind(entry, week.today)
            const shown = open === entry.day
            const id = `${panelId}-${entry.day}`
            return (
              <li
                key={entry.day}
                className={closetCard}
                aria-current={kind === 'today' ? 'date' : undefined}
              >
                <h2>
                  <button
                    type="button"
                    className={WEEK_DAY_BUTTON}
                    ref={(el) => {
                      buttons.current[entry.day] = el
                    }}
                    aria-expanded={shown}
                    aria-controls={id}
                    onClick={() => setOpen(shown ? null : entry.day)}
                  >
                    <span>{WEEKDAY_DAY.format(new Date(entry.day))}</span>
                    {(kind === 'today' || kind === 'tomorrow') && (
                      <span className={WEEK_MARK}>
                        {kind === 'today' ? copy.todayMark : copy.tomorrowMark}
                      </span>
                    )}
                    <span className={WEEK_MARK}>
                      {stateWord(entry, week.today)}
                    </span>
                  </button>
                </h2>
                <div id={id} hidden={!shown} />
              </li>
            )
          })}
        </ol>
      )}
    </>
  )
}
