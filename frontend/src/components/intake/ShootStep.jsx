import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { apiFetch, errorMessage } from '../../lib/api.js'
import { refreshGarments } from '../../lib/closetLaundry.js'
import { PHOTO_ACCEPT } from '../../lib/closet.js'
import { takeFiles } from '../../lib/intakeHandoff.js'
import {
  CHECK_STATES,
  WRITTEN_STATES,
  entryTitle,
  refuseFile,
} from '../../lib/intake.js'
import {
  live,
  removeEntry,
  removePhotoRequest,
} from '../../lib/intakeRemove.js'
import PhotoTile, { PendingTile } from './PhotoTile.jsx'
import ShootSearch from './ShootSearch.jsx'
import { FILE_PICK } from '../closetClasses.js'
import { ibtn } from '../addClasses.js'
import {
  INTAKE_BAR,
  INTAKE_DROP,
  INTAKE_DROP_ACTIONS,
  INTAKE_DROP_TITLE,
  INTAKE_FILE,
  INTAKE_STEP,
  INTAKE_STRIP,
  INTAKE_TYPED,
} from '../intakeClasses.js'

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * How many photos are read before the one at `index`: the waiting photos
 * (`uploaded`) before it. The reader takes them oldest first, which is the
 * order of `photos`; the one in flight (`readingId`) is being read, not waiting.
 */
function aheadOf(photos, index, readingId) {
  return photos
    .slice(0, index)
    .filter((p) => p.state === 'uploaded' && p.id !== readingId).length
}

/**
 * The sitting's running line: titles so far and what is still to come.
 * The title parts partition the total exactly: removed entries are in
 * neither, and an unticked one (skim grid) stays listed under its own part,
 * since Check can retick it. Photos not yet read are counted in their own
 * words after the parts. Zero parts are dropped.
 */
function runningLine(sitting, budgetSpent, noun) {
  const entries = live(sitting.entries)
  const count = (states) =>
    entries.filter((e) => states.includes(e.state)).length
  const waiting = sitting.photos.filter((p) =>
    ['uploaded', 'reading'].includes(p.state),
  ).length
  const parts = [
    [count(WRITTEN_STATES), (n) => `${n} ready`],
    [count(CHECK_STATES), (n) => `${n} to check`],
    [count(['reading']), (n) => `${n} reading`],
    [count(['owned']), (n) => `${n} on the shelf`],
    [count(['ignored']), (n) => `${n} unticked`],
    [
      waiting,
      (n) =>
        `${plural(n, 'photo')} waiting to be read${
          budgetSpent ? ': today’s model budget is used up' : ''
        }`,
    ],
  ]
    .filter(([n]) => n > 0)
    .map(([n, say]) => say(n))
  return [`${plural(entries.length, noun)} so far`, ...parts].join(' · ')
}

/**
 * Sitting step 1: take or choose photos. Each photo is refused before
 * upload when the server would refuse it (type, size: named) and uploaded
 * on its own request; the page's reader (`useReadNext`) reads it, and keeps
 * reading while Check is shown. The nightly reads whatever is left.
 *
 * A shelf photo waits in the queue when the day's model budget is spent and
 * says so; a closet photo becomes an untagged garment at once and is never
 * read here (the Closet's tag queue names it).
 *
 * A shelf sitting also offers "Search instead" (`ShootSearch`): a title
 * found by the add bar's search joins the sitting as an entry.
 *
 * @param {object} props
 * @param {object} props.sitting The sitting with its photos and entries.
 * @param {(update: (sitting: object) => object) => void} props.onChange
 * @param {{remaining: number, enforced: boolean}|null} props.budget
 * @param {ReturnType<typeof import('../../lib/useReadNext.js').useReadNext>}
 *   props.reader The page's reader: drive, merge, budget and error.
 * @param {object[]} [props.kinds] Every kind, for Search instead.
 * @param {() => void} props.onNext Start checking.
 * @param {(entry: object) => void} [props.onEntry] An entry the API answered with.
 * @param {(photoId: string) => void} [props.onPhotoRemoved] A photo and its
 *   titles were removed.
 * @param {import('react').Ref<HTMLHeadingElement>} props.headingRef
 */
export default function ShootStep({
  sitting,
  onChange,
  budget,
  reader,
  kinds = [],
  onNext,
  onEntry = () => {},
  onPhotoRemoved = () => {},
  headingRef,
}) {
  const queryClient = useQueryClient()
  const closet = sitting.area === 'closet'
  const [uploads, setUploads] = useState([])
  const [searching, setSearching] = useState(false)
  const [refusals, setRefusals] = useState([])
  const [removing, setRemoving] = useState(false)
  const {
    drive,
    merge,
    budgetSpent,
    readingId,
    error,
    setError,
    readFailed,
    readAgain,
  } = reader
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  async function upload(files) {
    setError(null)
    const refused = []
    const accepted = []
    for (const file of files) {
      const reason = refuseFile(file)
      if (reason) refused.push(reason)
      else accepted.push(file)
    }
    setRefusals(refused)
    for (const file of accepted) {
      const key = `${file.name}-${Math.random()}`
      setUploads((old) => [...old, { key, name: file.name }])
      const form = new FormData()
      form.append('photo', file)
      try {
        const response = await apiFetch(
          `/api/intake/sittings/${sitting.id}/photos`,
          { method: 'POST', body: form },
        )
        // The garment is made on upload: refresh the cached closet list even
        // when the step has unmounted since.
        if (closet && response.ok) void refreshGarments(queryClient)
        if (!alive.current) return
        if (!response.ok) {
          const message = await errorMessage(response, { ownConflicts: true })
          setUploads((old) =>
            old.map((u) => (u.key === key ? { ...u, error: message } : u)),
          )
          continue
        }
        const photo = await response.json()
        setUploads((old) => old.filter((u) => u.key !== key))
        if (closet) {
          // The garment and its entry are made on upload; read them back,
          // and the cached closet list with them.
          await refreshGarments(queryClient)
          const again = await apiFetch(`/api/intake/sittings/${sitting.id}`)
          if (again.ok && alive.current) {
            const fresh = await again.json()
            onChange(() => fresh)
          }
        } else {
          merge(photo)
          drive()
        }
      } catch {
        setUploads((old) =>
          old.map((u) =>
            u.key === key ? { ...u, error: 'the upload did not finish' } : u,
          ),
        )
      }
    }
  }

  // The new-batch page made this batch for its first photos: send them now.
  useEffect(() => {
    const first = takeFiles(sitting.id)
    // Off the effect body: the upload sets state as it goes.
    if (first.length > 0) queueMicrotask(() => upload(first))
    // Once per mount: `upload` is redefined each render and takeFiles is
    // one-shot, so a later render finds nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function retry(photo) {
    setError(null)
    const response = await apiFetch(`/api/intake/photos/${photo.id}/retry`, {
      method: 'POST',
    })
    if (!response.ok) {
      setError(await errorMessage(response, { ownConflicts: true }))
      return
    }
    merge(await response.json())
    drive()
  }

  /** Runs one removal, saying why when the server refuses it. */
  async function removal(request, done) {
    setError(null)
    setRemoving(true)
    try {
      const response = await request()
      if (!response.ok) {
        setError(await errorMessage(response, { ownConflicts: true }))
        return
      }
      done(response)
    } catch {
      setError('The server did not answer; try again.')
    } finally {
      if (alive.current) setRemoving(false)
    }
  }

  const removePhoto = (photo) =>
    removal(
      () => removePhotoRequest(sitting.id, photo.id),
      async () => {
        // A closet photo takes its untagged piece along: the list moves.
        if (closet) void refreshGarments(queryClient)
        onPhotoRemoved(photo.id)
      },
    )

  async function removeTitle(entry) {
    setRemoving(true)
    await removeEntry(entry, {
      onEntry,
      onError: setError,
      client: queryClient,
    })
    if (alive.current) setRemoving(false)
  }

  const picked = (event) => {
    const files = [...(event.target.files ?? [])]
    event.target.value = ''
    upload(files)
  }

  const titlesFrom = (photo) =>
    live(sitting.entries).filter((e) => e.photo_id === photo.id).length
  const line = runningLine(sitting, budgetSpent, closet ? 'piece' : 'title')
  // A searched or typed entry is something to check too.
  const typed = live(sitting.entries).filter((e) => !e.photo_id)
  const ready =
    live(sitting.entries).length > 0 ||
    (!closet && sitting.photos.some((p) => p.state === 'read'))

  return (
    <section
      className={`intake-step ${INTAKE_STEP}`}
      aria-labelledby="intake-step-heading"
    >
      <h2 id="intake-step-heading" ref={headingRef} tabIndex={-1}>
        Shoot
      </h2>
      <div className={`intake-drop ${INTAKE_DROP}`}>
        <p className={`intake-drop-title ${INTAKE_DROP_TITLE}`}>
          {closet
            ? 'Photograph each piece on its own'
            : 'Photograph the shelf, spines or covers facing you'}
        </p>
        <p className="muted">
          {closet
            ? 'Each photo becomes a piece at once; the Closet’s tag queue names it.'
            : '15 to 20 per photo reads best. Keep shooting: photos are read one at a time, oldest first.'}
        </p>
        {!closet && (
          <p className="muted">
            {budget?.enforced
              ? `Each photo is read once; ${budget.remaining} reads left today.`
              : 'Each photo is read once.'}
          </p>
        )}
        <div className={`intake-drop-actions ${INTAKE_DROP_ACTIONS}`}>
          <label
            className={`${ibtn('primary')} ${FILE_PICK} intake-file ${INTAKE_FILE}`}
          >
            Take photos
            <input
              type="file"
              className="visually-hidden"
              accept={PHOTO_ACCEPT}
              capture="environment"
              multiple
              onChange={picked}
            />
          </label>
          <label
            className={`${ibtn('plain')} ${FILE_PICK} intake-file ${INTAKE_FILE}`}
          >
            Choose files
            <input
              type="file"
              className="visually-hidden"
              accept={PHOTO_ACCEPT}
              multiple
              onChange={picked}
            />
          </label>
          {!closet && (
            <button
              type="button"
              className={ibtn('plain')}
              aria-expanded={searching}
              onClick={() => setSearching((open) => !open)}
            >
              Search instead
            </button>
          )}
        </div>
        {searching && (
          <ShootSearch
            sitting={sitting}
            kinds={kinds}
            onAdded={(added) =>
              onChange((old) => ({ ...old, entries: [...old.entries, added] }))
            }
          />
        )}
      </div>

      {refusals.length > 0 && (
        <div className="admin-error" role="alert">
          {refusals.map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
        </div>
      )}
      {error && (
        <div className="intake-error">
          <p className="admin-error" role="alert">
            {error}
          </p>
          {readFailed && (
            <button
              type="button"
              className={ibtn('plain', 'sm')}
              onClick={readAgain}
            >
              Read again
            </button>
          )}
        </div>
      )}

      {(sitting.photos.length > 0 || uploads.length > 0) && (
        <ul className={`intake-strip ${INTAKE_STRIP}`} aria-label="Photos">
          {sitting.photos.map((photo, index) => (
            <PhotoTile
              key={photo.id}
              photo={photo}
              number={index + 1}
              titles={titlesFrom(photo)}
              budgetSpent={budgetSpent}
              ahead={aheadOf(sitting.photos, index, readingId)}
              reading={photo.id === readingId}
              onRetry={retry}
              onRemove={removePhoto}
              busy={removing}
            />
          ))}
          {uploads.map((upload) => (
            <PendingTile key={upload.key} upload={upload} />
          ))}
        </ul>
      )}

      {typed.length > 0 && (
        <ul
          className={`intake-typed ${INTAKE_TYPED}`}
          aria-label="Titles added by search or typing"
        >
          {typed.map((entry) => (
            <li key={entry.id}>
              <span>{entryTitle(entry)}</span>
              <button
                type="button"
                className={ibtn('ghost', 'sm')}
                aria-label={`Remove ${entryTitle(entry)}`}
                disabled={removing}
                onClick={() => removeTitle(entry)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className={`intake-bar ${INTAKE_BAR}`}>
        <p>
          <strong>{line}</strong>
        </p>
        <button
          type="button"
          className={ibtn('primary')}
          disabled={!ready}
          onClick={onNext}
        >
          Start checking <span aria-hidden="true">→</span>
        </button>
      </div>
    </section>
  )
}
