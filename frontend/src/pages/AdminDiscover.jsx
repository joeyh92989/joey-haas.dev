import { useState } from 'react'
import { RADAR } from '../components/adminPageClasses.js'
import { Link, useOutletContext } from 'react-router'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import RateAFew from '../components/RateAFew.jsx'
import RecommendationCard, {
  DISCOVER_ACTIONS,
} from '../components/RecommendationCard.jsx'
import { useAdminRecommendations } from '../features/recs/admin/useAdminRecommendations.js'
import { adminCopy } from '../content/adminCopy.js'
import { chipBtn } from '../components/closetClasses.js'
import {
  SHELF_CHECKBOX,
  CHECK_ROW,
  headBtn,
  PHONE_LINK,
} from '../components/addClasses.js'
import {
  DISCOVER_CHOICE,
  DISCOVER_CONTROLS,
  RADAR_CARDS,
  RADAR_HEADER,
} from '../components/playNextClasses.js'

const copy = adminCopy.discover

const POPULARITY = [
  ['safe', 'Safe'],
  ['balanced', 'Balanced'],
  ['deep', 'Deep'],
]
const WINDOW = [
  ['recent', 'Recent'],
  ['any', 'Any'],
]
// The catalogue's platforms. None chosen means the collection's own.
const PLATFORMS = [
  [508, 'Switch 2'],
  [130, 'Switch'],
  [4, 'N64'],
]

/** How the current picks were ranked, in words. */
export function rankingWords(discover) {
  if (!discover?.picks?.length) return null
  if (discover.ranked_by === 'model') {
    // A partial answer is topped up from the template and says so.
    return discover.model_note
      ? `Ranked by Gemini: ${discover.model_note}.`
      : 'Ranked by Gemini.'
  }
  return discover.model_note
    ? `Ranked by taste alone: ${discover.model_note}.`
    : 'Ranked by taste alone.'
}

/** What an empty Picks section says. */
export function emptyWords(discover, emptyNote) {
  if (emptyNote) return `Nothing to pick: ${emptyNote}.`
  if (discover?.generated_at)
    return 'Nothing left to answer. Generate for more.'
  return 'Nothing yet. Generate to read the sources.'
}

function Choice({ legend, name, options, value, onChange }) {
  return (
    <fieldset className={`discover-choice ${DISCOVER_CHOICE}`}>
      <legend>{legend}</legend>
      {options.map(([option, label]) => (
        <label key={option} className={CHECK_ROW}>
          <input
            className={SHELF_CHECKBOX}
            type="radio"
            name={name}
            value={option}
            checked={value === option}
            onChange={() => onChange(option)}
          />{' '}
          {label}
        </label>
      ))}
    </fieldset>
  )
}

/**
 * Discover: released physical games on the owner's platforms that they
 * would love and do not have, eight at a time, picked by one Gemini call
 * from the catalogue's best-scoring twenty.
 */
export default function AdminDiscover() {
  const { signedIn = false } = useOutletContext() ?? {}
  // Signing in on another tab flips signedIn: start the reads over then.
  return <DiscoverPage key={String(signedIn)} />
}

function DiscoverPage() {
  const recs = useAdminRecommendations('discover')
  const {
    status: state,
    data: discover,
    extra: items,
    busy,
    error,
    message,
    setMessage,
  } = recs
  const [popularity, setPopularity] = useState('balanced')
  const [released, setReleased] = useState('any')
  const [platforms, setPlatforms] = useState([])
  const [keyCards, setKeyCards] = useState(false)
  // Why this session's last generate found nothing: with no rows stored,
  // the list cannot say.
  const [emptyNote, setEmptyNote] = useState(null)

  function togglePlatform(id) {
    setPlatforms((current) =>
      current.includes(id)
        ? current.filter((entry) => entry !== id)
        : [...current, id],
    )
  }

  function generate() {
    return recs.generate(
      {
        kind: 'discover',
        popularity,
        window: released,
        platforms: platforms.length ? platforms : null,
        include_key_cards: keyCards,
      },
      (result) => {
        setMessage(result.count === 1 ? '1 pick' : `${result.count} picks`)
        setEmptyNote(result.count ? null : result.model_note)
      },
    )
  }

  function answer(row, action) {
    return recs.answer(row, action, () => {
      if (action === 'want') setMessage(`Wanted ${row.title}`)
      if (action === 'own') setMessage(`Added ${row.title} to the collection`)
    })
  }

  if (state === 'unauthorized') {
    return (
      <section>
        <AdminPageHeader title={copy.title} />
        <p>
          <Link to="/admin">{copy.signIn}</Link> {copy.toSeeDiscover}
        </p>
      </section>
    )
  }

  const picks = discover?.picks ?? []
  const ranking = rankingWords(discover)

  return (
    <section className={`radar ${RADAR} discover`}>
      <AdminPageHeader
        title={copy.title}
        description="Released physical games on your platforms that fit your taste and aren’t on your shelf, picked from the sources."
      >
        <button
          type="button"
          className={headBtn('primary')}
          disabled={busy}
          onClick={generate}
        >
          {busy ? 'Working…' : "Generate — uses one of today's Gemini requests"}
        </button>
      </AdminPageHeader>

      <div className={`discover-controls ${DISCOVER_CONTROLS}`}>
        <Choice
          legend="Popularity"
          name="popularity"
          options={POPULARITY}
          value={popularity}
          onChange={setPopularity}
        />
        <Choice
          legend="Released"
          name="window"
          options={WINDOW}
          value={released}
          onChange={setReleased}
        />
        <fieldset className={`discover-choice ${DISCOVER_CHOICE}`}>
          <legend>{copy.platforms}</legend>
          <div className="chip-row">
            {PLATFORMS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={chipBtn}
                aria-pressed={platforms.includes(id)}
                onClick={() => togglePlatform(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {!platforms.length && <p className="muted">{copy.noPlatforms}</p>}
        </fieldset>
      </div>

      <div className={`radar-header ${RADAR_HEADER}`}>
        <label className={CHECK_ROW}>
          <input
            className={SHELF_CHECKBOX}
            type="checkbox"
            checked={keyCards}
            onChange={(event) => setKeyCards(event.target.checked)}
          />{' '}
          Include Game-Key Cards
        </label>
        <Link to="/admin/catalogue" className={PHONE_LINK}>
          {copy.needsMatch}
        </Link>
      </div>

      {ranking && <p className="muted">{ranking}</p>}
      {discover && discover.personalised === false && (
        <p className="muted">{copy.notPersonalised}</p>
      )}
      {message && <p role="status">{message}</p>}
      {error && state !== 'error' && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      <LoadState
        loading={state === 'loading'}
        failed={state === 'error'}
        message={error ?? undefined}
        onRetry={recs.retry}
      />

      <RateAFew
        items={items}
        onRated={() => {
          void recs.refreshPersonalised()
        }}
      />

      <h2>{copy.picks}</h2>
      {discover && !picks.length ? (
        <EmptyState title={emptyWords(discover, emptyNote)} />
      ) : (
        <div className={`radar-cards ${RADAR_CARDS}`}>
          {picks.map((row) => (
            <RecommendationCard
              key={row.id}
              row={row}
              when={row.release_date?.slice(0, 4) ?? null}
              busy={busy}
              onAnswer={answer}
              actions={DISCOVER_ACTIONS}
            />
          ))}
        </div>
      )}
    </section>
  )
}
