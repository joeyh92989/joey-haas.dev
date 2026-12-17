import { useId } from 'react'
import CoverImage from '../../../components/CoverImage.jsx'
import SizePill from '../../../components/SizePill.jsx'
import { CHIP, CHIP_COUNT } from '../../../components/chipClasses.js'
import { CTL_LABEL, CTL_ROW } from '../../../components/shelfClasses.js'
import {
  PICK_ACTIONS,
  PICK_BODY,
  PICK_CARD,
  PICK_CARD_H2,
  PICK_COVER,
  ITEM_CHIP,
  ITEM_CHIPS,
  PICK_META,
  PICK_PLAY,
  PICK_PLAY_HINT,
  PICK_REASONS,
  PLAY_BTN,
} from '../../../components/playNextClasses.js'
import { PICK_SLOT } from '../../../components/tonightClasses.js'
import { GENRES_SHOWN, START_LABELS } from './playNextLib.js'

/**
 * A chip that toggles; the pressed state is its whole meaning. A hint is shown
 * beside the label and read as the chip's description; the name is set to the
 * label alone, since a button's name would otherwise include every word in it.
 */
export function Chip({ pressed, onClick, children, hint }) {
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
export function ChipRow({ label, children }) {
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

/** One pick: its slot, the item, why, and what to do about it. */
export function PickCard({ pick, onPlay, onSkip, onNever, busy }) {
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
