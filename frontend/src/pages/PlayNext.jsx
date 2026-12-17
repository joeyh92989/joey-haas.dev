import { Link } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import ContinueCard from '../components/ContinueCard.jsx'
import CoverImage from '../components/CoverImage.jsx'
import WrapUpSheet from '../components/WrapUpSheet.jsx'
import { localToday } from '../lib/statusMoves.js'
import { WAKING } from '../content/status.js'
import LoadState from '../components/LoadState.jsx'
import EmptyState from '../components/EmptyState.jsx'
import { EMPTY } from '../content/emptyStates.js'
import {
  PICK_GRID,
  PLAY_BTN,
  PLAY_NEXT_CONTROLS,
  SHELF_NUDGE,
  UP_NEXT,
  UP_NEXT_COVER,
  UP_NEXT_H2,
} from '../components/playNextClasses.js'
import { PICK_SLOT, TONIGHT_CONTINUING } from '../components/tonightClasses.js'
import {
  Chip,
  ChipRow,
  PickCard,
} from '../features/recs/admin/PlayNextParts.jsx'
import {
  MOODS,
  PROFILE_NUDGE_BELOW,
  SIZE_HINTS,
  SIZES,
  TYPES,
  toggle,
} from '../features/recs/admin/playNextLib.js'
import { usePlayNext } from '../features/recs/admin/usePlayNext.js'

/**
 * Play next: three named picks from the owned backlog. The state, effects and
 * writes live in `usePlayNext`; this is the page shell.
 */
export default function PlayNext() {
  const {
    items,
    status,
    slow,
    retry,
    continuing,
    skippedToday,
    wrap,
    setWrap,
    type,
    setType,
    size,
    setSize,
    moods,
    setMoods,
    platforms,
    setPlatforms,
    result,
    error,
    busy,
    change,
    unpin,
    playThis,
    notTonight,
    never,
    reroll,
    skipCard,
    wrapDone,
    logTonight,
  } = usePlayNext()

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
        <LoadState failed onRetry={retry} />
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
