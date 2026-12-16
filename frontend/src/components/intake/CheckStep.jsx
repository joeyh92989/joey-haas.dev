import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { apiFetch, errorMessage } from '../../lib/api.js'
import { comicIntake } from '../../content/comicIntake.js'
import { useSeedImages } from '../../lib/useSeedImages.js'
import { linkIntake } from '../../content/linkIntake.js'
import { seedIntake } from '../../content/seedIntake.js'
import { isBook, needsNumber, repeats } from '../../lib/comicBooks.js'
import { seriesGrowth } from '../../lib/comicRun.js'
import { withoutLegacyEditions } from '../../lib/comics.js'
import {
  CHECK_STATES,
  entryCover,
  isLinkEntry,
  isSeedEntry,
} from '../../lib/intake.js'
import { live, removeEntry } from '../../lib/intakeRemove.js'
import CheckOne from './CheckOne.jsx'
import ComicBooks from './ComicBooks.jsx'
import GarmentCheck from './GarmentCheck.jsx'
import LinkCheck from './LinkCheck.jsx'
import SeedCheck from './SeedCheck.jsx'
import SeriesGrewRow from './SeriesGrewRow.jsx'
import TypedBooksPreview from './TypedBooksPreview.jsx'
import SkimGrid, { inSkim } from './SkimGrid.jsx'
import { ibtn } from '../addClasses.js'
import {
  INTAKE_BAR,
  INTAKE_BAR_ACTIONS,
  INTAKE_GROW_LIST,
  INTAKE_SKIM_HEAD,
  INTAKE_STEP,
} from '../intakeClasses.js'

/**
 * The skim grid's heading follows what is in it: rows the owner typed are
 * not "matched" (#494).
 */
function skimHeading(entries) {
  const typed = entries.filter((e) => e.state === 'typed').length
  if (typed === 0) return 'Matched'
  return typed === entries.length ? 'Typed' : 'Ready to add'
}

/**
 * Whether an entry adds to a comic series already on the shelf: settled
 * (not asked one at a time, not still reading) and matched to a series
 * the API marked `on_shelf`. These leave the skim grid for their own
 * group, "Already on the shelf · adds issues".
 */
function addsToSeries(entry) {
  return Boolean(entry.on_shelf) && inSkim(entry) && entry.kind === 'comic'
}

/**
 * What each entry brings to its series, in sitting order. A series with
 * several rows counts them in turn, as the commit joins them: the second
 * row starts where the first, if ticked, leaves the run.
 */
function growths(entries) {
  const sofar = new Map()
  return new Map(
    entries.map((entry) => {
      const shelf = entry.on_shelf
      const earlier = sofar.get(shelf.item_id) ?? []
      const growth = seriesGrowth({
        ownedText: [shelf.owned_text, ...earlier].filter(Boolean).join(', '),
        issues: entry.payload?.issues_owned ?? '',
        released: shelf.released,
        ongoing: shelf.ongoing,
      })
      if (entry.state !== 'ignored')
        sofar.set(shelf.item_id, [...earlier, ...growth.added])
      return [entry.id, growth]
    }),
  )
}

/**
 * Sitting step 2: the uncertain entries one at a time, then the trusted
 * ones as a grid to skim. A comic matched to a series already on the shelf
 * is not a new title, so it leaves the grid for "Already on the shelf ·
 * adds issues": a row saying what it adds, with Edit issues to type them
 * (photos never carry issue numbers). Only `check` and `probable` entries are asked; Skip keeps one
 * for later (it stays in the sitting at commit, counted as kept). Every
 * answer is saved on the entry at once, so another device sees it (AC 3).
 *
 * @param {object} props
 * @param {object} props.sitting
 * @param {(entry: object) => void} props.onEntry An entry the API answered with.
 * @param {() => void} props.onBack Shoot more: back to Shoot (photos
 *   still being read keep landing here meanwhile).
 * @param {() => void} props.onNext
 * @param {import('react').ReactNode} props.next The next button's words.
 * @param {boolean} [props.nextBusy]
 * @param {import('react').ReactNode} [props.footer] Under the next button
 *   (a commit's refusal on a sitting with no Details step).
 * @param {import('react').Ref<HTMLHeadingElement>} props.headingRef
 * @param {Array<object>} [props.kinds] The registry, for Clothes · Check's
 *   garment fields.
 * @param {Record<string, Record<string, string>>} [props.refusals] The
 *   commit's 422 refusals by entry id, then field (Closet sittings commit
 *   from here, with no Details step).
 * @param {(entry: object) => void} [props.onEntryEdited] Called after the owner
 *   saves, chooses or removes on a piece's card (not when a photo is fetched),
 *   so the page can clear that piece's refusal.
 * @param {(entryId: string) => void} [props.onRemoved] Clothes · Check
 *   removed a photo, its garment and its entry.
 */
export default function CheckStep({
  sitting,
  onEntry,
  onBack,
  onNext,
  next,
  nextBusy = false,
  footer,
  headingRef,
  kinds = [],
  onRemoved = () => {},
  refusals = {},
  onEntryEdited = () => {},
}) {
  const queryClient = useQueryClient()
  const [skipped, setSkipped] = useState(() => new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  // The server's refusal of a book's field, by entry id (shown by its field).
  const [bookErrors, setBookErrors] = useState({})
  // Saves of one book's fields go one after another, each on the payload the
  // last one left, and never disable the page: Tab goes on to the next field.
  const latest = useRef(new Map())
  const chain = useRef(new Map())
  const oneRef = useRef(null)
  const closet = sitting.area === 'closet'
  // Pieces made from a seed file, before the closet has them at all.
  const seeds = closet ? live(sitting.entries).filter(isSeedEntry) : []
  // Pieces made from pasted product links, likewise.
  const links = closet ? live(sitting.entries).filter(isLinkEntry) : []
  // One photo-fetching loop for the sitting, whatever mix of pieces it holds.
  const images = useSeedImages(sitting, [...seeds, ...links], onEntry)
  // The cards' own saves answer a refusal; the photo fetch above does not.
  const editedEntry = (entry) => {
    onEntry(entry)
    onEntryEdited(entry)
  }
  const kindOf = (key) =>
    kinds.find((kind) => kind.key === key) ?? {
      key,
      area: 'closet',
      label: 'Garment',
      fields: [],
    }
  // A comic sitting reads books: each settled comic is a row with its number.
  const books = !closet && sitting.kind === 'comic'

  const checks = sitting.entries.filter((e) => CHECK_STATES.includes(e.state))
  const left = checks.filter((e) => !skipped.has(e.id))
  const current = left[0] ?? null
  const grows = closet
    ? []
    : sitting.entries.filter((e) => addsToSeries(e) && !(books && isBook(e)))
  const growthOf = growths(grows)
  const settled = closet
    ? []
    : live(sitting.entries).filter(
        (entry) => inSkim(entry) && !grows.includes(entry),
      )
  const bookRows = books ? settled.filter(isBook) : []
  const skim = books ? settled.filter((e) => !isBook(e)) : settled
  const numberless = books ? sitting.entries.filter(needsNumber).length : 0
  const photoNumber = (entry) => {
    const index = sitting.photos.findIndex((p) => p.id === entry.photo_id)
    return index < 0 ? null : index + 1
  }

  async function patch(entry, body) {
    setBusy(true)
    setError(null)
    try {
      const response = await apiFetch(`/api/intake/entries/${entry.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) {
        setError(await errorMessage(response, { ownConflicts: true }))
        return false
      }
      onEntry(await response.json())
      return true
    } catch {
      setError('The server did not answer; try again.')
      return false
    } finally {
      setBusy(false)
    }
  }

  function saveBook(entry, changes) {
    const run = async () => {
      const base = latest.current.get(entry.id) ?? entry.payload
      latest.current.set(entry.id, { ...base, ...changes })
      try {
        const response = await apiFetch(`/api/intake/entries/${entry.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            payload: withoutLegacyEditions({ ...base, ...changes }),
          }),
        })
        if (!response.ok) {
          latest.current.set(entry.id, base)
          let detail = null
          try {
            detail = (await response.clone().json()).detail
          } catch {
            // Not JSON: the page-level message below says what it can.
          }
          if (detail && typeof detail === 'object' && detail.message) {
            setBookErrors((old) => ({
              ...old,
              [entry.id]: { field: detail.field, message: detail.message },
            }))
          } else {
            setError(await errorMessage(response, { ownConflicts: true }))
          }
          return false
        }
        setBookErrors((old) => {
          const rest = { ...old }
          delete rest[entry.id]
          return rest
        })
        const saved = await response.json()
        latest.current.set(entry.id, saved.payload)
        onEntry(saved)
        return true
      } catch {
        latest.current.set(entry.id, base)
        setError('The server did not answer; try again.')
        return false
      }
    }
    setError(null)
    const next = (chain.current.get(entry.id) ?? Promise.resolve()).then(run)
    chain.current.set(entry.id, next)
    next.finally(() => {
      if (chain.current.get(entry.id) === next) {
        chain.current.delete(entry.id)
        latest.current.delete(entry.id)
      }
    })
    return next
  }

  async function answer(entry, change) {
    if (await patch(entry, change)) setTimeout(() => oneRef.current?.focus())
  }

  function skip(entry) {
    setSkipped((old) => new Set(old).add(entry.id))
    // The next entry renders in the same place; keep the reader there.
    setTimeout(() => oneRef.current?.focus())
  }

  /** Take a title out of the sitting: it is never shown again nor written. */
  async function remove(entry) {
    setBusy(true)
    await removeEntry(entry, {
      onEntry,
      onError: setError,
      client: queryClient,
    })
    setBusy(false)
  }

  function saveIssues(entry, text) {
    return patch(entry, {
      payload: withoutLegacyEditions({
        ...entry.payload,
        issues_owned: text || null,
      }),
    })
  }

  function toggle(entry, ticked) {
    if (ticked) {
      const payload = withoutLegacyEditions({ ...entry.payload })
      const was = payload.was ?? 'exact'
      delete payload.unticked
      delete payload.was
      patch(entry, { state: was, payload })
    } else {
      patch(entry, {
        state: 'ignored',
        payload: withoutLegacyEditions({
          ...entry.payload,
          unticked: true,
          was: entry.state,
        }),
      })
    }
  }

  const hint = closet
    ? seeds.length > 0
      ? seedIntake.hint
      : links.length > 0
        ? linkIntake.hint
        : 'Only pieces the tagger could not finish are asked about.'
    : numberless > 0
      ? comicIntake.nextHeld(numberless)
      : skim.length > 0 &&
        'Only the uncertain ones are asked one at a time; exact matches are a grid to skim.'

  return (
    <section
      className={`intake-step ${INTAKE_STEP}`}
      aria-labelledby="intake-step-heading"
    >
      <h2 id="intake-step-heading" ref={headingRef} tabIndex={-1}>
        Check
      </h2>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {seeds.length > 0 && (
        <SeedCheck
          sitting={sitting}
          kind={kindOf('garment')}
          entries={seeds}
          onEntry={editedEntry}
          images={images}
          refusals={refusals}
        />
      )}
      {links.length > 0 && (
        <LinkCheck
          sitting={sitting}
          kind={kindOf('garment')}
          entries={links}
          onEntry={editedEntry}
          images={images}
          refusals={refusals}
        />
      )}
      {closet ? (
        (seeds.length + links.length === 0 ||
          sitting.entries.some((e) => e.garment_id)) && (
          <GarmentCheck
            sitting={sitting}
            kind={kindOf('garment')}
            onRemoved={onRemoved}
          />
        )
      ) : current ? (
        <CheckOne
          key={current.id}
          entry={current}
          photoNumber={photoNumber(current)}
          position={`${checks.length - left.length + 1} of ${checks.length}`}
          onAnswer={answer}
          onSkip={skip}
          busy={busy}
          headingRef={oneRef}
        />
      ) : (
        <p className="muted" ref={oneRef} tabIndex={-1}>
          Nothing left to check one at a time.
          {skipped.size > 0 &&
            ` ${skipped.size} skipped: kept in the batch for later.`}
        </p>
      )}

      {grows.length > 0 && (
        <>
          <h3 className={`kicker intake-skim-head ${INTAKE_SKIM_HEAD}`}>
            Already on the shelf · adds issues · {grows.length}
          </h3>
          <ul className={`intake-grow-list ${INTAKE_GROW_LIST}`}>
            {grows.map((entry) => (
              <SeriesGrewRow
                key={entry.id}
                title={entry.on_shelf.title}
                coverUrl={entry.on_shelf.cover_url ?? entryCover(entry)}
                read={entry.payload?.detected_title ?? null}
                growth={growthOf.get(entry.id)}
                typed={Boolean(entry.payload?.issues_owned)}
                tick={{
                  checked: entry.state !== 'ignored',
                  onChange: (ticked) => toggle(entry, ticked),
                }}
                issuesText={entry.payload?.issues_owned ?? ''}
                onSaveIssues={(text) => saveIssues(entry, text)}
                onRemove={() => remove(entry)}
                busy={busy}
              />
            ))}
          </ul>
        </>
      )}

      {bookRows.length > 0 && (
        <ComicBooks
          entries={bookRows}
          all={sitting.entries}
          photoNumber={photoNumber}
          repeated={repeats(sitting.entries)}
          onToggle={(entry, ticked) => toggle(entry, ticked)}
          onRemove={remove}
          onSave={saveBook}
          busy={busy}
          errors={bookErrors}
        />
      )}

      {!closet && (
        <TypedBooksPreview
          entries={live(sitting.entries).filter((e) => e.state !== 'ignored')}
        />
      )}

      {skim.length > 0 && (
        <>
          <h3 className={`kicker intake-skim-head ${INTAKE_SKIM_HEAD}`}>
            {skimHeading(skim)} · {skim.length} · untick anything wrong
          </h3>
          <SkimGrid
            entries={skim}
            onToggle={toggle}
            onRemove={remove}
            busy={busy}
          />
        </>
      )}

      <div className={`intake-bar ${INTAKE_BAR}`}>
        {hint && <p className="muted">{hint}</p>}
        <span className={`intake-bar-actions ${INTAKE_BAR_ACTIONS}`}>
          <button type="button" className={ibtn('plain')} onClick={onBack}>
            <span aria-hidden="true">←</span> Shoot more
          </button>
          <button
            type="button"
            className={ibtn('primary')}
            disabled={nextBusy || numberless > 0}
            onClick={onNext}
          >
            {next}
          </button>
        </span>
      </div>
      {footer}
    </section>
  )
}
