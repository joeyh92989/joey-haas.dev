import { useCallback, useEffect, useId, useState } from 'react'
import { Link } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import ContinueCard from '../components/ContinueCard.jsx'
import CoverImage from '../components/CoverImage.jsx'
import SizePill from '../components/SizePill.jsx'
import WrapUpSheet from '../components/WrapUpSheet.jsx'
import { spine } from '../content/spine.js'
import { apiFetch } from '../lib/api.js'
import { localToday, pinPath } from '../lib/statusMoves.js'
import { ACTION_ERROR, LOAD_ERROR, WAKING } from '../content/status.js'
import LoadState from '../components/LoadState.jsx'
import EmptyState from '../components/EmptyState.jsx'
import { EMPTY } from '../content/emptyStates.js'
import { CHIP, CHIP_COUNT } from '../components/chipClasses.js'
import { CTL_LABEL, CTL_ROW } from '../components/shelf-classes.js'
import {
  PICK_ACTIONS,
  PICK_BODY,
  PICK_CARD,
  PICK_CARD_H2,
  PICK_COVER,
  ITEM_CHIP,
  ITEM_CHIPS,
  PICK_GRID,
  PICK_META,
  PICK_PLAY,
  PICK_PLAY_HINT,
  PICK_REASONS,
  PLAY_BTN,
  PLAY_NEXT_CONTROLS,
  SHELF_NUDGE,
  UP_NEXT,
  UP_NEXT_COVER,
  UP_NEXT_H2,
} from '../components/playNextClasses.js'
import { PICK_SLOT, TONIGHT_CONTINUING } from '../components/tonightClasses.js'

const SIZES = [
  ['any', 'Any'],
  ['short', 'Short'],
  ['medium', 'Medium'],
  ['long', 'Long'],
]

/** What the engine picks from (recommendation engine spec): each type has
 *  its own size bands, and moods and platforms are games' alone. */
const TYPES = [
  ['game', 'Game'],
  ['comic', 'Comic'],
  ['movie', 'Movie'],
]

const SIZE_HINTS = {
  game: { short: 'under 6 h', medium: '6–15 h', long: '15 h+' },
  comic: {
    short: '4 issues left or fewer',
    medium: '5–12 left',
    long: '13+ left',
  },
  movie: {
    short: '100 min or less',
    medium: 'up to 140 min',
    long: 'over 140 min',
  },
}

const MOODS = [
  ['cozy', 'Cozy'],
  ['story', 'Story'],
  ['action', 'Action'],
  ['creepy', 'Creepy'],
  ['brainy', 'Brainy'],
  ['chaotic', 'Chaotic'],
]

/** Below this many rated or favourited games, the picks have little to go on. */
const PROFILE_NUDGE_BELOW = 5

const GENRES_SHOWN = 3

/**
 * A chip that toggles; the pressed state is its whole meaning. A hint is shown
 * beside the label and read as the chip's description; the name is set to the
 * label alone, since a button's name would otherwise include every word in it.
 */
function Chip({ pressed, onClick, children, hint }) {
  const hintId = useId()
  return (
    <button
      type="button"
      className={`chip ${CHIP}`}
      aria-pressed={pressed}
      aria-label={hint ? children : undefined}
      aria-describedby={hint ? hintId : undefined}
      onClick={onClick}
    >
      <span>{children}</span>
      {hint && (
        <span className={`chip-count ${CHIP_COUNT}`} id={hintId}>
          {' '}
          {hint}
        </span>
      )}
    </button>
  )
}

/**
 * A labelled row of chips: the label is visible text and names the group
 * (design system: every chip row has a visible label).
 */
function ChipRow({ label, children }) {
  const id = useId()
  return (
    <div className={`ctl-row ${CTL_ROW}`}>
      <span className={`ctl-label ${CTL_LABEL}`} id={id}>
        {label}
      </span>
      <div className="chip-row" role="group" aria-labelledby={id}>
        {children}
      </div>
    </div>
  )
}

/** A comic or movie starts by its status, never the pin (spec, decisions). */
const START_LABELS = { comic: 'Start reading', movie: 'Start watching' }

/** One pick: its slot, the item, why, and what to do about it. */
function PickCard({ pick, onPlay, onSkip, onNever, busy }) {
  const { item } = pick
  const startLabel = START_LABELS[item.type]
  // The pin route also moves the game to Playing, which the bare label hid.
  const playHintId = useId()
  return (
    <article className={`pick-card ${PICK_CARD}`}>
      <p className={`pick-slot ${PICK_SLOT}`}>{pick.slot_label}</p>
      <div className={`pick-body ${PICK_BODY}`}>
        <div className={`pick-cover ${PICK_COVER}`}>
          <CoverImage src={item.cover_url} type={item.type} alt="" />
        </div>
        <div>
          <h2 className={PICK_CARD_H2}>{item.title}</h2>
          <p className={`muted pick-meta ${PICK_META}`}>
            {item.year && <span>{item.year}</span>}
            <SizePill hours={item.time_to_beat_hours} />
          </p>
          {item.genres.length > 0 && (
            <ul className={`item-chips ${ITEM_CHIPS}`}>
              {item.genres.slice(0, GENRES_SHOWN).map((genre) => (
                <li key={genre} className={`item-chip ${ITEM_CHIP}`}>
                  {genre}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <ul className={`pick-reasons ${PICK_REASONS}`}>
        {pick.reasons.map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
      <div className={`pick-actions ${PICK_ACTIONS}`}>
        {startLabel ? (
          <button
            type="button"
            className={PLAY_BTN}
            disabled={busy}
            onClick={onPlay}
          >
            {startLabel}
          </button>
        ) : (
          <span className={`pick-play ${PICK_PLAY}`}>
            <button
              type="button"
              className={PLAY_BTN}
              disabled={busy}
              onClick={onPlay}
              aria-describedby={playHintId}
            >
              Play this
            </button>
            <span
              id={playHintId}
              className={`pick-play-hint ${PICK_PLAY_HINT}`}
            >
              Up next · starts playing
            </span>
          </span>
        )}
        <button
          type="button"
          className={PLAY_BTN}
          disabled={busy}
          onClick={onSkip}
        >
          Not tonight
        </button>
        <button
          type="button"
          className={PLAY_BTN}
          disabled={busy}
          onClick={onNever}
        >
          Never suggest
        </button>
      </div>
    </article>
  )
}

/**
 * Play next: three named picks from the owned backlog.
 *
 * Every change to the controls asks again from scratch; Reroll and Not tonight
 * ask again without the games already shown. Admin-only, like the collection:
 * both the API and the database sleep when idle, so a first load can wake two
 * services, and the slow message says so rather than looking broken.
 */
export default function PlayNext() {
  const [status, setStatus] = useState('loading')
  const [slow, setSlow] = useState(false)
  const [items, setItems] = useState([])
  // The games in hand (GET /api/picker/continuing), less today's skips: the
  // Continue card(s) above the controls while a game is Playing.
  const [continuing, setContinuing] = useState([])
  const [skippedToday, setSkippedToday] = useState([])
  // The Wrap up sheet's subject and preselected outcome, or null.
  const [wrap, setWrap] = useState(null)
  const [type, setType] = useState('game')
  const [size, setSize] = useState('any')
  const [moods, setMoods] = useState([])
  const [platforms, setPlatforms] = useState([])
  const [exclude, setExclude] = useState([])
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  // Bumped to ask again with the same controls, after a pin or a Never.
  const [round, setRound] = useState(0)
  // Bumped to re-read the games in hand alone. Log tonight and a wrap-up
  // change the cards, not the picks, and re-asking the picker would both
  // reshuffle the grid under the cursor and record new games as shown.
  const [cardRound, setCardRound] = useState(0)

  const fetchItems = useCallback(async () => {
    try {
      const response = await apiFetch('/api/items')
      if (response.status === 401) return { status: 'unauthorized', items: [] }
      if (!response.ok) return { status: 'error', items: [] }
      return { status: 'ready', items: await response.json() }
    } catch {
      return { status: 'error', items: [] }
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 3000)
    // A read that is no longer the latest (a newer round, or the page gone)
    // must not overwrite the list.
    let cancelled = false
    fetchItems()
      .then((loaded) => {
        if (cancelled) return
        setItems(loaded.items)
        setStatus(loaded.status)
      })
      .finally(() => clearTimeout(timer))
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [fetchItems, round])

  function retryLoad() {
    setStatus('loading')
    setRound((current) => current + 1)
  }

  useEffect(() => {
    if (status !== 'ready') return undefined
    let cancelled = false
    async function readList(path, key) {
      try {
        const response = await apiFetch(path)
        if (!response.ok) return []
        const body = await response.json()
        return Array.isArray(body?.[key]) ? body[key] : []
      } catch {
        return []
      }
    }
    Promise.all([
      readList('/api/picker/continuing', 'cards'),
      readList('/api/picker/skipped-today', 'item_ids'),
    ]).then(([cards, skipped]) => {
      if (cancelled) return
      setContinuing(cards)
      setSkippedToday(skipped)
    })
    return () => {
      cancelled = true
    }
  }, [status, round, cardRound])

  useEffect(() => {
    if (status !== 'ready') return undefined
    let cancelled = false
    apiFetch('/api/picker/next', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        type === 'game'
          ? { type, size, moods, platforms, exclude }
          : { type, size, moods: [], platforms: [], exclude },
      ),
    })
      .then(async (response) => {
        if (cancelled) return
        if (!response.ok) {
          setError('Couldn’t get picks. Try again shortly.')
          return
        }
        setError(null)
        setResult(await response.json())
      })
      .catch(() => {
        if (!cancelled) setError(LOAD_ERROR)
      })
    return () => {
      cancelled = true
    }
  }, [status, type, size, moods, platforms, exclude, round])

  /** A control changed: the reroll's exclusions no longer apply. */
  function change(setter) {
    return (next) => {
      setter(next)
      setExclude([])
    }
  }

  /** Adds ids to the exclusions once each; the server caps the list at 200. */
  function excludeMore(ids) {
    setExclude((current) => [...new Set([...current, ...ids])])
  }

  function toggle(list, value) {
    return list.includes(value)
      ? list.filter((entry) => entry !== value)
      : [...list, value]
  }

  async function send(path, options, failure) {
    setError(null)
    setBusy(true)
    try {
      const response = await apiFetch(path, options)
      if (!response.ok) {
        setError(failure)
        return false
      }
      return true
    } catch {
      setError(ACTION_ERROR)
      return false
    } finally {
      setBusy(false)
    }
  }

  function recordEvent(itemId, action) {
    return send(
      '/api/picker/events',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item_id: itemId, action }),
      },
      'Couldn’t save that.',
    )
  }

  async function playThis(item) {
    // Only a game is pinned: the pin is Up next, and a comic or movie would
    // take it from the pinned game. Those move to Active instead.
    const ok =
      item.type === 'game'
        ? await send(
            pinPath(item.id),
            { method: 'POST' },
            'Couldn’t pin that game.',
          )
        : await send(
            `/api/items/${item.id}/status`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: 'active', today: localToday() }),
            },
            'Couldn’t start that.',
          )
    if (ok) setRound((current) => current + 1)
  }

  async function unpin(itemId) {
    const ok = await send(
      `/api/items/${itemId}/pin`,
      { method: 'DELETE' },
      'Couldn’t unpin that game.',
    )
    if (ok) setRound((current) => current + 1)
  }

  async function notTonight(itemId) {
    if (await recordEvent(itemId, 'skipped')) excludeMore([itemId])
  }

  async function never(itemId) {
    if (await recordEvent(itemId, 'never')) setRound((current) => current + 1)
  }

  function reroll() {
    excludeMore((result?.picks ?? []).map((pick) => pick.item.id))
  }

  /** "Not tonight" on a Continue card: a skip, so the card is back tomorrow. */
  async function skipCard(card) {
    if (await recordEvent(card.item_id, 'skipped')) {
      setSkippedToday((current) => [...current, card.item_id])
    }
  }

  /** The sheet saved: reload the cards and the picks. */
  function wrapDone({ ratingFailed }) {
    setWrap(null)
    if (ratingFailed) setError(spine.next.tonight.sheet.ratingFailed)
    // The game left the shelf's active list, so the picks are worth
    // asking for again; the card read follows with them.
    setRound((current) => current + 1)
  }

  async function logTonight(card) {
    const ok = await send(
      `/api/items/${card.item_id}/sessions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ played_on: localToday() }),
      },
      'Couldn’t log tonight.',
    )
    if (ok) setCardRound((current) => current + 1)
  }

  // One header for every state, so the page never re-titles as it loads.
  const header = (
    <AdminPageHeader
      title="Play next"
      description="Three picks from the backlog, scored against what you’ve rated, loved, and finished."
    />
  )

  if (status === 'loading') {
    return (
      <section>
        {header}
        <p className="muted" role="status">
          {slow ? WAKING : 'Loading…'}
        </p>
      </section>
    )
  }

  if (status === 'unauthorized') {
    return (
      <section>
        {header}
        <p className="admin-error" role="alert">
          Not signed in. <Link to="/admin">Go to admin</Link>.
        </p>
      </section>
    )
  }

  if (status === 'error') {
    return (
      <section>
        {header}
        <LoadState failed onRetry={retryLoad} />
      </section>
    )
  }

  const cards = continuing.filter(
    (card) => !skippedToday.includes(card.item_id),
  )
  // A pinned game that is being played is a Continue card, not a band --
  // whether or not tonight's card was answered, since the game is still
  // the one in hand.
  const pinned = items.find(
    (item) =>
      item.pinned_at && !continuing.some((card) => card.item_id === item.id),
  )
  const today = localToday()
  const platformChoices = [
    ...new Map(
      items
        .filter((item) => item.platform_id != null && item.platform)
        .map((item) => [item.platform_id, item.platform]),
    ),
  ]
  const picks = result?.picks ?? []
  // A type with no rows gets no chip (design system); the pressed one stays.
  const types = TYPES.filter(
    ([value]) => value === type || items.some((item) => item.type === value),
  )

  return (
    <section>
      {header}

      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}

      {cards.length > 0 && (
        <ul
          className={`tonight-continuing play-next-continuing ${TONIGHT_CONTINUING}`}
        >
          {cards.map((card) => (
            <ContinueCard
              key={card.item_id}
              card={card}
              to={`/admin/collection/${card.item_id}`}
              signedIn
              loggedToday={card.last_played_on === today}
              onWrapUp={(subject, preselect) =>
                setWrap({
                  item: {
                    id: subject.item_id,
                    title: subject.title,
                    cover_url: subject.cover_url,
                    type: subject.type,
                  },
                  preselect,
                })
              }
              onLogTonight={logTonight}
              onSkip={skipCard}
            />
          ))}
        </ul>
      )}

      <WrapUpSheet
        subject={wrap}
        onClose={() => setWrap(null)}
        onDone={wrapDone}
      />

      {pinned && (
        <section className={`up-next ${UP_NEXT}`} aria-label="Up next">
          <div className={`up-next-cover ${UP_NEXT_COVER}`}>
            <CoverImage src={pinned.cover_url} type={pinned.type} alt="" />
          </div>
          <div>
            <p className={`pick-slot ${PICK_SLOT}`}>Up next</p>
            <h2 className={UP_NEXT_H2}>{pinned.title}</h2>
            <button
              type="button"
              className={PLAY_BTN}
              disabled={busy}
              onClick={() => unpin(pinned.id)}
            >
              Unpin
            </button>
          </div>
        </section>
      )}

      <div className={`play-next-controls ${PLAY_NEXT_CONTROLS}`}>
        {types.length > 1 && (
          <ChipRow label="Type">
            {types.map(([value, label]) => (
              <Chip
                key={value}
                pressed={type === value}
                onClick={() => change(setType)(value)}
              >
                {label}
              </Chip>
            ))}
          </ChipRow>
        )}
        <ChipRow label="Size">
          {SIZES.map(([value, label]) => (
            <Chip
              key={value}
              pressed={size === value}
              hint={SIZE_HINTS[type][value]}
              onClick={() => change(setSize)(value)}
            >
              {label}
            </Chip>
          ))}
        </ChipRow>
        {type === 'game' && (
          <ChipRow label="Vibe">
            {MOODS.map(([value, label]) => (
              <Chip
                key={value}
                pressed={moods.includes(value)}
                onClick={() => change(setMoods)(toggle(moods, value))}
              >
                {label}
              </Chip>
            ))}
          </ChipRow>
        )}
        {type === 'game' && platformChoices.length > 1 && (
          <ChipRow label="Platform">
            {platformChoices.map(([id, name]) => (
              <Chip
                key={id}
                pressed={platforms.includes(id)}
                onClick={() => change(setPlatforms)(toggle(platforms, id))}
              >
                {name}
              </Chip>
            ))}
          </ChipRow>
        )}
      </div>

      {result && result.profile_size < PROFILE_NUDGE_BELOW && (
        <p className={`shelf-nudge ${SHELF_NUDGE}`}>
          These picks have little to go on yet.{' '}
          <Link to="/admin/shelf/games">Rate a few finished games</Link>, and
          they’ll get sharper.
        </p>
      )}

      {result && picks.length === 0 ? (
        moods.length > 0 ? (
          <EmptyState
            title={EMPTY.playNext.vibes}
            action={{
              label: EMPTY.playNext.withoutVibes,
              onClick: () => change(setMoods)([]),
            }}
          />
        ) : (
          <EmptyState title={EMPTY.playNext.backlog} />
        )
      ) : (
        <>
          <div className={`pick-grid ${PICK_GRID}`}>
            {picks.map((pick) => (
              <PickCard
                key={pick.item.id}
                pick={pick}
                busy={busy}
                onPlay={() => playThis(pick.item)}
                onSkip={() => notTonight(pick.item.id)}
                onNever={() => never(pick.item.id)}
              />
            ))}
          </div>
          {picks.length > 0 && (
            <p className="play-next-reroll">
              <button
                type="button"
                className={PLAY_BTN}
                disabled={busy}
                onClick={reroll}
              >
                Reroll
              </button>
            </p>
          )}
        </>
      )}
    </section>
  )
}
