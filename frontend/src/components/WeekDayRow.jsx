import { Link } from 'react-router'
import { adminCopy } from '../content/adminCopy.js'
import { OCCASION_LABELS, relaxedLines } from '../lib/closet.js'
import {
  dayKind,
  queueLine,
  shownTiles,
  staleLine,
  stateWord,
  weatherFor,
} from '../lib/closetWeek.js'
import { DAY, MONTH_LONG, WEEKDAY_SHORT } from '../lib/formatDate.js'
import {
  closetCard,
  WEEK_ACTIONS,
  WEEK_BODY,
  WEEK_CARET,
  WEEK_DATE,
  WEEK_DATE_SUB,
  WEEK_DATE_TEXT,
  WEEK_DAY,
  WEEK_DAY_BUTTON,
  WEEK_LOOK,
  WEEK_MARK,
  WEEK_NAMES,
  WEEK_NOTE_ITEM,
  WEEK_NOTES,
  WEEK_OCC,
  WEEK_SRC,
  WEEK_SRC_CHANGED,
  WEEK_ST,
  WEEK_STATE,
  WEEK_TODAY_MARK,
  WEEK_WHAT,
} from './closetClasses.js'
import OutfitSwatches from './OutfitSwatches.jsx'

const copy = adminCopy.closetWeek

/** "Office, by bike". */
export function occasionWords(entry) {
  const label = OCCASION_LABELS[entry.occasion] ?? entry.occasion
  return `${label}${entry.bike ? copy.bikeSuffix : ''}`
}

/** "34° to 51°, forecast" or "34° to 51°, December normals: no forecast...". */
export function weatherWords(entry) {
  const weather = weatherFor(entry)
  if (weather.forecast) return copy.weatherForecast(weather.low, weather.high)
  return copy.weatherNormals(
    weather.low,
    weather.high,
    MONTH_LONG.format(new Date(entry.day)),
  )
}

/** The glyph key of a day: its stored state, or none. */
const glyphOf = (entry) => entry.state ?? 'none'

/**
 * One day of the ledger: an `h2` holding the disclosure button (date, what,
 * look, state), the notes under it, and the open body. `actions` is the
 * empty slot #563's buttons go in.
 *
 * @param {object} props
 * @param {object} props.entry One day of `GET /api/closet/week`.
 * @param {string} props.today The server's today.
 * @param {boolean} props.open
 * @param {string} props.panelId The body's id (`aria-controls`).
 * @param {() => void} props.onToggle
 * @param {(el: HTMLButtonElement|null) => void} [props.buttonRef]
 * @param {Array<{kind: string, text: string}>} [props.extraNotes] Notes the
 *   page adds until the next action ("Being planned again…", "Moved so ...").
 * @param {import('react').ReactNode} [props.actions]
 * @param {import('react').ReactNode} [props.children] The open body.
 */
export default function WeekDayRow({
  entry,
  today,
  open,
  panelId,
  onToggle,
  buttonRef,
  extraNotes = [],
  actions,
  children,
}) {
  const kind = dayKind(entry, today)
  const tiles = shownTiles(entry)
  const changed = Boolean(entry.override)
  const queue = queueLine(entry, today)
  const notes = [
    queue && { kind: 'queue', text: queue },
    ...extraNotes,
    ...entry.notes.map((text) => ({ kind: 'note', text })),
    ...(entry.plan ? relaxedLines(entry.plan) : []).map((text) => ({
      kind: 'note',
      text,
    })),
    staleLine(entry) && { kind: 'stale', text: staleLine(entry) },
  ].filter(Boolean)
  return (
    <li
      className={`${closetCard} ${WEEK_DAY}`}
      data-state={entry.state ?? 'none'}
      data-dashed={
        entry.state === 'projected' && kind !== 'past' ? 'true' : undefined
      }
      data-today={kind === 'today' ? 'true' : undefined}
      aria-current={kind === 'today' ? 'date' : undefined}
    >
      <h2>
        <button
          type="button"
          className={WEEK_DAY_BUTTON}
          ref={buttonRef}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
        >
          <span className={WEEK_DATE}>
            <span className={WEEK_DATE_TEXT}>
              {WEEKDAY_SHORT.format(new Date(entry.day))}
            </span>
            <span className="sr-only">, </span>
            <span className={WEEK_DATE_SUB}>
              {DAY.format(new Date(entry.day))}
            </span>
          </span>
          <span className={WEEK_WHAT}>
            <span>
              <span className={WEEK_OCC}>{occasionWords(entry)}</span>{' '}
              <span className={changed ? WEEK_SRC_CHANGED : WEEK_SRC}>
                {changed ? copy.sourceChanged : copy.sourceUsual}
              </span>
            </span>
            <span className={WEEK_SRC}>{weatherWords(entry)}</span>
          </span>
          {tiles.length > 0 && (
            <span className={WEEK_LOOK}>
              <OutfitSwatches garments={tiles} />
              <span className={WEEK_NAMES}>
                {tiles.map((tile) => tile.name).join(', ')}
              </span>
            </span>
          )}
          <span className={WEEK_ST}>
            {kind === 'today' && (
              <span className={WEEK_TODAY_MARK}>{copy.todayMark}</span>
            )}
            {kind === 'tomorrow' && (
              <span className={WEEK_MARK}>{copy.tomorrowMark}</span>
            )}
            <span className={WEEK_STATE} data-state={entry.state ?? 'none'}>
              <span aria-hidden="true">{copy.glyph[glyphOf(entry)]}</span>
              {stateWord(entry, today)}
            </span>
            <span className={WEEK_CARET} aria-hidden="true">
              ▸
            </span>
          </span>
        </button>
      </h2>
      {notes.length > 0 && (
        <ul className={WEEK_NOTES}>
          {notes.map((note) => (
            <li
              key={`${note.kind}-${note.text}`}
              className={WEEK_NOTE_ITEM}
              data-kind={note.kind}
            >
              {note.text}
              {note.kind === 'queue' && kind === 'today' && (
                <>
                  {' '}
                  <Link to="/admin/closet/today" className="underline">
                    {copy.openToday}
                  </Link>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <div id={panelId} hidden={!open} className={open ? WEEK_BODY : undefined}>
        {open && children}
        {open && <div className={WEEK_ACTIONS}>{actions}</div>}
      </div>
    </li>
  )
}
