import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import DailyResult from '../components/DailyResult.jsx'
import GuessCombobox from '../components/GuessCombobox.jsx'
import PageHeader from '../components/PageHeader.jsx'
import ShareSheet from '../components/ShareSheet.jsx'
import ShelfleBoard from '../components/ShelfleBoard.jsx'
import SpineHeader from '../components/SpineHeader.jsx'
import { Button } from '../components/ui/button.jsx'
import { Badge } from '../components/ui/badge.jsx'
import { Card } from '../components/ui/card.jsx'
import { daily } from '../content/daily.js'
import {
  DAILY_EPOCH,
  MAX_GUESSES,
  dailyPool,
  dayNumber,
  dayKicker,
  dayLabel,
  grade,
  isPracticeDay,
  picksThrough,
  practiceDays,
  shareText,
  shareWords,
} from '../lib/daily.js'
import { DAILY_SALT } from '../lib/dailyConfig.js'
import {
  archiveRecord,
  readArchive,
  recordArchiveGuess,
  recordArchiveOutcome,
  writeArchive,
} from '../lib/dailyArchive.js'
import {
  dayRecord,
  readDaily,
  recordGuess,
  recordOutcome,
  statsFor,
  writeDaily,
} from '../lib/dailyStorage.js'
import { formatDate, ownerDay } from '../lib/formatDate.js'
import { readSnapshot } from '../lib/snapshot.js'
import { itemPath } from '../lib/spinePaths.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import {
  DAILY,
  DAILY_HINT,
  DAILY_LEDE,
  DAILY_LEGEND,
  DAILY_PAST,
  DAILY_PAST_INPUT,
  DAILY_PRACTICE_NOTE,
  DAILY_STATS,
  DAILY_YESTERDAY,
} from '../components/dailyClasses.js'

const copy = daily
const LEGEND_STATES = ['match', 'close', 'no']
/** Days listed under a finished board before the date picker. */
const PAST_LISTED = 7

/**
 * /daily, Shelfle (daily puzzle spec): guess the game on the shelf in six,
 * each guess graded on platform, year, genre and size. One answer per
 * Denver calendar day, the same for everyone, picked from the public
 * snapshot in the browser; the page never calls the API, so it plays while
 * the backend sleeps. Streak and today's guesses live in localStorage and
 * the page renders fully without it.
 */
export default function Daily() {
  usePageTitle(copy.headTitle)
  // undefined while the snapshot loads, null when there is none.
  const [items, setItems] = useState(undefined)
  const [today, setToday] = useState(() => ownerDay())
  const [stored, setStored] = useState(() => readDaily())
  // Past days live in their own store, so a practice game never reaches the
  // streak in `stored` (#864).
  const [archive, setArchive] = useState(() => readArchive())
  const [searchParams] = useSearchParams()
  const requestedDay = searchParams.get('day')
  const practiceIso = isPracticeDay(requestedDay, today) ? requestedDay : null
  const [status, setStatusText] = useState('')
  // A rejected guess ("Not on the shelf.") is for everyone, so it is drawn;
  // the graded announcement repeats the board and is read aloud only.
  const [statusShown, setStatusShown] = useState(false)
  const setStatus = (text, shown = false) => {
    setStatusText(text)
    setStatusShown(shown)
  }
  const [sharing, setSharing] = useState(false)
  // True once this visit ends the game, so the result takes focus from the
  // input it replaces; a day restored finished leaves focus alone.
  const [endedHere, setEndedHere] = useState(false)
  // The status line and the focus move belong to one day: a tab that rolls
  // over at Denver midnight starts the new day without the old one's line.
  // So does a switch between today and a practice day: the same page
  // instance serves every `?day=`, so the game key (not `today` alone) scopes
  // the status line, the focus move and the typed guess.
  const gameKey = practiceIso ?? today
  const [shownDay, setShownDay] = useState(gameKey)
  if (shownDay !== gameKey) {
    setShownDay(gameKey)
    setStatus('')
    setEndedHere(false)
    setSharing(false)
  }
  // A link to another game keeps this component mounted but unmounts the
  // element that had focus, which would drop it to <body> mid-page: move it
  // to the page heading and scroll to the top. Not on the first render.
  const pageRef = useRef(null)
  const lastKey = useRef(gameKey)
  useEffect(() => {
    if (lastKey.current === gameKey) return
    lastKey.current = gameKey
    const heading = pageRef.current?.querySelector('h1')
    if (heading) {
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
    }
    window.scrollTo(0, 0)
  }, [gameKey])

  useEffect(() => {
    let cancelled = false
    readSnapshot('items').then((data) => {
      if (!cancelled) setItems(data)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // A tab left open past Denver midnight rolls over when it is looked at,
  // and re-reads storage, which another tab may have played meanwhile:
  // writing this tab's copy back would undo that tab's day.
  useEffect(() => {
    const refresh = () => {
      setToday(ownerDay())
      setStored(readDaily())
      setArchive(readArchive())
    }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  const pool = useMemo(() => dailyPool(items ?? []), [items])
  const byId = useMemo(
    () => new Map(pool.map((item) => [item.id, item])),
    [pool],
  )
  const pickDay = practiceIso ?? today
  const picks = useMemo(
    () => picksThrough(pickDay, pool, DAILY_SALT),
    [pickDay, pool],
  )
  const pick = picks.at(-1) ?? null
  const yesterday = practiceIso ? null : (picks.at(-2) ?? null)

  const record = !pick
    ? { guesses: [], won: null }
    : practiceIso
      ? archiveRecord(archive, practiceIso)
      : dayRecord(stored, pick.day)
  // A finished practice day shows the answer it recorded, so a later pool
  // change cannot rewrite it; null when that game has left the pool.
  const recordedAnswer =
    practiceIso && record.won !== null && record.answer_id != null
      ? (byId.get(record.answer_id) ?? null)
      : undefined
  const target = recordedAnswer === undefined ? pick?.item : recordedAnswer
  const answerItem = target ?? pick?.item ?? null
  const guessed = record.guesses
    .map((id) => byId.get(id))
    .filter((item) => item !== undefined)
  const rows = pick
    ? guessed.map((item) => ({
        title: item.title,
        // Accepted limitation: when the recorded answer has left the pool the
        // rows are re-graded against the current pick, not the vanished one.
        grades: grade(item, answerItem),
      }))
    : []
  const won =
    record.won ??
    (answerItem !== null && guessed.some((item) => item.id === answerItem.id))
  // A recorded outcome ends the day even if a guessed game has since left
  // the pool and its row with it.
  const over = won || record.won !== null || rows.length >= MAX_GUESSES
  const stats = practiceIso ? null : statsFor(stored)

  function submit(item) {
    if (practiceIso) {
      submitPractice(item)
      return
    }
    let next = recordGuess(stored, pick.day, item.id)
    const made = dayRecord(next, pick.day).guesses.length
    const solved = item.id === pick.item.id
    if (solved || made >= MAX_GUESSES) {
      next = recordOutcome(next, pick.day, solved)
      setEndedHere(true)
      setStatus(
        solved ? copy.announce.won(made) : copy.announce.lost(pick.item.title),
      )
    } else {
      setStatus(copy.announce.graded(made, item.title))
    }
    setStored(next)
    writeDaily(next)
  }

  function submitPractice(item) {
    let next = recordArchiveGuess(archive, practiceIso, item.id)
    const made = archiveRecord(next, practiceIso).guesses.length
    const solved = item.id === pick.item.id
    if (solved || made >= MAX_GUESSES) {
      next = recordArchiveOutcome(next, practiceIso, solved, pick.item.id)
      setEndedHere(true)
      setStatus(
        solved ? copy.announce.won(made) : copy.announce.lost(pick.item.title),
      )
    } else {
      setStatus(copy.announce.graded(made, item.title))
    }
    setArchive(next)
    writeArchive(next)
  }

  const grades = rows.map((row) => row.grades)

  return (
    <section ref={pageRef} className={`daily ${DAILY}`}>
      <SpineHeader />
      <PageHeader
        title={copy.name}
        // While the snapshot loads, a hidden non-breaking space holds the
        // line so the heading does not drop when the kicker arrives (#978).
        // aria-hidden: nothing is announced, and once the load ends with no
        // day (empty pool, before the epoch) the line is gone.
        kicker={
          pick ? (
            practiceIso ? (
              copy.practice.kicker(dayLabel(practiceIso))
            ) : (
              dayKicker(pick.day, pick.isoDay)
            )
          ) : items === undefined ? (
            <span aria-hidden="true" data-kicker-placeholder>
              {'\u00a0'}
            </span>
          ) : null
        }
        lede={copy.lede}
        ledeClassName={`daily-lede ${DAILY_LEDE}`}
      />

      {practiceIso && (
        <p className={`daily-practice ${DAILY_PRACTICE_NOTE}`}>
          {copy.practice.note} <Link to="/daily">{copy.practice.back}</Link>
        </p>
      )}

      {items === undefined ? null : dayNumber(today) < 1 ? (
        <p className="muted">{copy.soon(formatDate(DAILY_EPOCH))}</p>
      ) : pick === null ? (
        <p className="muted">{copy.empty}</p>
      ) : (
        <>
          {stats && (
            <p className={`daily-stats ${DAILY_STATS}`}>
              <Badge variant="outline">
                {copy.stats.streak} <b>{stats.streak}</b>
              </Badge>
              <Badge variant="outline">
                {copy.stats.played} <b>{stats.played}</b>
              </Badge>
              <Badge variant="outline">
                {copy.stats.average} <b>{stats.average ?? '—'}</b>
              </Badge>
            </p>
          )}

          {/* overflow-visible: the guess list drops below the input and must not
              be clipped by the card. Body size: a Card sets 14px. */}
          <Card className="daily-card gap-4 overflow-visible p-4 text-[1rem]">
            {rows.length === 0 && (
              <p id="daily-hint" className={`daily-hint muted ${DAILY_HINT}`}>
                {copy.hint}
              </p>
            )}
            {!over && (
              <GuessCombobox
                key={gameKey}
                pool={pool}
                excludedIds={record.guesses}
                guessNumber={rows.length + 1}
                disabled={over}
                describedBy={
                  rows.length === 0 ? 'daily-hint daily-legend' : 'daily-legend'
                }
                onSubmit={submit}
                onReject={(already) =>
                  setStatus(
                    already
                      ? copy.input.alreadyGuessed(already.title)
                      : copy.input.notOnShelf,
                    true,
                  )
                }
              />
            )}
            <p id="daily-legend" className={`daily-legend ${DAILY_LEGEND}`}>
              {LEGEND_STATES.map((state) => (
                <span key={state}>
                  <i data-state={state} aria-hidden="true" />
                  {copy.legend[state]}
                </span>
              ))}
              <span>{copy.arrows}</span>
            </p>
            <ShelfleBoard rows={rows} />
            <p
              className={`daily-status ${statusShown ? 'muted' : 'visually-hidden'}`}
              role="status"
              aria-live="polite"
            >
              {status}
            </p>
            {over && answerItem !== null && target !== null && (
              <DailyResult
                answer={answerItem}
                won={won}
                guesses={rows.length}
                onShare={practiceIso ? undefined : () => setSharing(true)}
                focusOnMount={endedHere}
              />
            )}
            {over && target === null && (
              <p className="daily-practice-finished muted">
                {copy.practice.finished}
              </p>
            )}
            {yesterday && (
              <p className={`daily-yesterday ${DAILY_YESTERDAY}`}>
                {copy.yesterday}{' '}
                <b>
                  <Link to={itemPath(yesterday.item)}>
                    {yesterday.item.title}
                  </Link>
                </b>
              </p>
            )}
          </Card>

          {over && !practiceIso && <PastDays today={today} archive={archive} />}

          {!practiceIso && (
            <ShareSheet
              open={sharing}
              onClose={() => setSharing(false)}
              text={shareText(pick.day, grades, won)}
              words={shareWords(grades)}
              onStatus={setStatus}
            />
          )}
        </>
      )}
    </section>
  )
}

/**
 * Under today's finished board: the last few days before today with whether
 * each was played, and a date picker for anything older. Both lead to
 * /daily?day=..., practice that never touches the streak.
 */
function PastDays({ today, archive }) {
  const navigate = useNavigate()
  const [picked, setPicked] = useState('')
  const days = practiceDays(today, PAST_LISTED)
  if (days.length === 0) return null
  const valid = isPracticeDay(picked, today)
  return (
    <section
      className={`daily-past ${DAILY_PAST}`}
      aria-labelledby="daily-past-title"
    >
      <h2 id="daily-past-title">{copy.practice.pastTitle}</h2>
      <ul>
        {days.map((day) => (
          <li key={day}>
            <Link to={`/daily?day=${day}`}>
              {copy.practice.pastDay(
                dayLabel(day),
                archiveRecord(archive, day),
              )}
            </Link>
          </li>
        ))}
      </ul>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (valid) navigate(`/daily?day=${picked}`)
        }}
      >
        <label htmlFor="daily-past-date">{copy.practice.pickLabel}</label>
        <input
          id="daily-past-date"
          type="date"
          className={DAILY_PAST_INPUT}
          min={DAILY_EPOCH}
          max={days[0]}
          aria-describedby="daily-past-range"
          value={picked}
          onChange={(event) => setPicked(event.target.value)}
        />
        <span id="daily-past-range" className="muted">
          {copy.practice.range(dayLabel(DAILY_EPOCH), dayLabel(days[0]))}
        </span>
        <Button
          type="submit"
          variant="outline"
          disabled={!valid}
          className="tap-phone"
        >
          {copy.practice.go}
        </Button>
      </form>
    </section>
  )
}
