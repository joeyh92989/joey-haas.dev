import { Button } from '../ui/button.jsx'
import { optionLabel } from '../../lib/intake.js'
import { cardKey } from '../../lib/watch.js'
import FilmPoster from './FilmPoster.jsx'
import RatingScale from './RatingScale.jsx'
import {
  RATE_ALERT,
  RATE_BADGE,
  RATE_CTL,
  RATE_FIG,
  RATE_FIG_N,
  RATE_FIG_OF,
  RATE_META,
  RATE_ROW,
  RATE_ROW_DONE,
  RATE_SKIP,
  RATE_TOP,
} from '../watchRateClasses.js'
import { FILM_TITLE, MONO, YEAR } from '../watchLogClasses.js'

const SERVICES = { prime: 'Prime', hbo_max: 'HBO Max', disney_plus: 'Disney+' }

/** "On Prime and HBO Max", or '' when no service holds the title. */
function servicesLine(services) {
  const names = services.map((key) => SERVICES[key] ?? key)
  return names.length ? `On ${names.join(' and ')}` : ''
}

/**
 * One title to rate. `state` is the page's word for it: undefined (open),
 * `{status: 'saving' | 'rated' | 'changing' | 'error', rating, undoable?}`. Number keys 1 to 9 and 0
 * (ten) rate and S skips, while focus is anywhere in the row.
 *
 * @param {object} props
 * @param {any} props.card
 * @param {{status: string, rating: number} | undefined} props.state
 * @param {(card: any, rating: number) => void} props.onRate
 * @param {(card: any) => void} props.onSkip
 * @param {(card: any) => void} props.onUndo
 * @param {(card: any) => void} props.onChange  Opens a rated row's scale again.
 */
export default function RateRow({
  card,
  state,
  onRate,
  onSkip,
  onUndo,
  onChange,
}) {
  const key = cardKey(card)
  const status = state?.status ?? 'open'
  const rated = status === 'rated'
  const meta = [
    card.source === 'disc' ? 'My disc' : null,
    servicesLine(card.services ?? []),
  ].filter(Boolean)

  function onKeyDown(event) {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (status !== 'open' && status !== 'error' && status !== 'changing') return
    if (/^[0-9]$/.test(event.key)) {
      event.preventDefault()
      onRate(card, event.key === '0' ? 10 : Number(event.key))
    } else if (event.key.toLowerCase() === 's' && status === 'open') {
      event.preventDefault()
      onSkip(card)
    }
  }

  return (
    // The row only observes the digit and S keys its controls bubble.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <li
      className={`${RATE_ROW}${rated ? ` ${RATE_ROW_DONE}` : ''}`}
      data-card={key}
      onKeyDown={onKeyDown}
    >
      <FilmPoster film={card} size="md" />
      <div className="min-w-0">
        <p className={`m-0 ${RATE_TOP}`}>
          <span className={FILM_TITLE}>{card.title}</span>
          {card.year && <span className={YEAR}>{card.year}</span>}
        </p>
        <p className={`m-0 ${RATE_META}`}>
          <span className={RATE_BADGE}>
            {card.media_type === 'tv' ? 'Show' : 'Film'}
          </span>
          {card.disc_format && (
            <span className={RATE_BADGE}>
              {optionLabel('disc_format', card.disc_format)}
            </span>
          )}
          {meta.map((word) => (
            <span key={word}>{word}</span>
          ))}
        </p>
      </div>
      <div className={RATE_CTL}>
        {rated ? (
          <>
            <span className={RATE_FIG}>
              <span className={RATE_FIG_N}>{state.rating}</span>
              <span className={RATE_FIG_OF}> of 10</span>
            </span>
            <span className={MONO}>Seen before</span>
            <Button
              variant="link"
              size="sm"
              className="tap-phone"
              aria-label={`Change rating for ${card.title}`}
              data-k={`chg-${key}`}
              onClick={() => onChange(card)}
            >
              Change
            </Button>
            {state.undoable !== false && (
              <Button
                variant="link"
                size="sm"
                className="tap-phone"
                aria-label={`Undo rating for ${card.title}`}
                onClick={() => onUndo(card)}
              >
                Undo
              </Button>
            )}
          </>
        ) : (
          <>
            <RatingScale
              label={card.title}
              value={state?.rating ?? null}
              busy={status === 'saving'}
              onRate={(n) => onRate(card, n)}
            />
            {status === 'saving' && (
              <span className={MONO}>Saving {state.rating}…</span>
            )}
            {status === 'error' && (
              <p className={RATE_ALERT} role="alert">
                <span>
                  {state.message ?? 'Could not save.'} Nothing was stored.
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  className="tap-phone"
                  onClick={() => onRate(card, state.rating)}
                >
                  Try again
                </Button>
              </p>
            )}
            {status === 'open' && (
              <Button
                variant="ghost"
                size="sm"
                className={`${RATE_SKIP} tap-phone`}
                aria-label={`Not seen: ${card.title}`}
                onClick={() => onSkip(card)}
              >
                Not seen
              </Button>
            )}
          </>
        )}
      </div>
    </li>
  )
}
