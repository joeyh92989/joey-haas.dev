import { useEffect, useRef, useState } from 'react'
import { Link, useOutletContext } from 'react-router'
import { useCanonicalKey } from '../lib/useCanonicalKey.js'
import { ShelfTrail } from '../components/ShelfByline.jsx'
import ComicDescription from '../components/ComicDescription.jsx'
import CoverImage from '../components/CoverImage.jsx'
import LoadState from '../components/LoadState.jsx'
import PageHeader from '../components/PageHeader.jsx'
import StatePill from '../components/StatePill.jsx'
import { buttonVariants } from '../components/ui/button-variants.js'
import {
  FACTS,
  ISSUE_MAIN,
  ISSUE_PILLS,
  OWNER_BOX,
  OWNER_NOTE,
  PHONE_TARGET,
  SIBLING_LINK,
  SOURCE_LINE,
  DETAIL_SUB_HEAD,
  PAGE_WRAP,
} from '../components/detailClasses.js'
import {
  BOOK_STACK,
  COMIC_VOLUME,
  EDITION_NEIGHBOUR_HOVER,
} from '../components/comicClasses.js'
import { cx } from '../lib/cx.js'
import { spine } from '../content/spine.js'
import { SAVED_NOT_REFRESHED } from '../content/status.js'
import { apiFetch } from '../lib/api.js'
import {
  earlierDates,
  numberRuns,
  restoreSeries,
  setMark,
  skipIssue,
  undoDates,
} from '../lib/comicEdits.js'
import { issuePath, itemPath, volumePath } from '../lib/spinePaths.js'
import { useLiveRead } from '../lib/useLiveRead.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { useRefreshAfterWrite } from '../lib/useRefreshAfterWrite.js'
import { adminVolumePath } from '../lib/volumeEdits.js'
import NotFound from './NotFound.jsx'

const COPY = spine.comics.volume
const ISSUE = spine.comics.issue
// A title with no Comic Vine page of its own still credits the site.
const COMIC_VINE_HOME = 'https://comicvine.gamespot.com/'
// Metron's contents are CC BY-SA 4.0: the credit links the site and the licence.
const METRON_HOME = 'https://metron.cloud/'
const METRON_LICENCE = 'https://creativecommons.org/licenses/by-sa/4.0/'

const SMALL_BUTTON = cx(
  buttonVariants({ variant: 'outline', size: 'sm' }),
  PHONE_TARGET,
)

/**
 * Puts a read-to-the-end back exactly: what the mark made owned goes back to
 * missing, what it only made read goes back to owned, then the skips and the
 * series' own fields return. Every step is safe to repeat, for a retry.
 */
async function undoReadToEnd(id, result) {
  const owned = new Set(result.newly_owned ?? [])
  const readOnly = (result.newly_read ?? []).filter((n) => !owned.has(n))
  const dates = undoDates(result.cleared)
  for (const [state, numbers] of [
    ['missing', [...owned]],
    ['owned', readOnly],
  ]) {
    for (const [from, to] of numberRuns(numbers)) {
      await setMark(id, from, state, to > from ? to : undefined, dates)
    }
  }
  for (const n of result.unskipped ?? []) await skipIssue(id, n)
  if (result.previous) await restoreSeries(id, result.previous)
}

/** Whether a mark's answer moved anything an Undo would have to put back. */
const changedSomething = (result) =>
  Boolean(result.previous) ||
  ['newly_read', 'newly_owned', 'unskipped', 'dated'].some(
    (key) => result[key]?.length,
  )

/**
 * The owner's buttons: Read to the end (when the book has a linked range on
 * this title) and the way to edit, which opens the book's admin page. After a
 * read to the end a status line offers Undo, and "Read earlier" when it saved
 * a date.
 */
function OwnerBox({ id, slug, range, read, onChanged }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  // The mark route's answer to the last read to the end.
  const [last, setLast] = useState(null)
  const readRef = useRef(null)
  const undoRef = useRef(null)
  const refocus = useRef(null)

  useEffect(() => {
    if (!busy && refocus.current) {
      refocus.current.current?.focus()
      refocus.current = null
    }
  })

  /**
   * One write and the page read again, with the API's words on a refusal. The
   * page is read after a failure too: some of the writes may have landed.
   */
  async function run(action) {
    setBusy(true)
    setError(null)
    try {
      try {
        await action()
      } finally {
        await onChanged()
      }
    } catch (failure) {
      setError(failure?.message || ISSUE.owner.failed)
    } finally {
      setBusy(false)
    }
  }

  const readToEnd = () =>
    run(async () => {
      const result = await setMark(
        id,
        range.from_number,
        'read',
        range.to_number,
      )
      // A repeat press changes nothing: Undo still means the one that did.
      setLast((previous) =>
        changedSomething(result) ? result : (previous ?? result),
      )
    })

  const undo = () =>
    run(async () => {
      await undoReadToEnd(id, last)
      refocus.current = readRef
      setLast(null)
    })

  const readEarlier = () =>
    run(async () => {
      await setMark(
        id,
        range.from_number,
        'read',
        range.to_number,
        earlierDates(last.dated),
      )
      refocus.current = undoRef
      setLast({ ...last, dated: [] })
    })

  const link = buttonVariants({ variant: 'link', size: 'bare' })

  return (
    <div className={cx('comic-issue-owner', OWNER_BOX)}>
      <p className={cx('comic-issue-owner-note', OWNER_NOTE)}>
        {ISSUE.owner.note}
      </p>
      <div className="comic-issue-owner-buttons flex flex-wrap gap-2">
        {range && (
          <button
            type="button"
            className={SMALL_BUTTON}
            ref={readRef}
            disabled={busy || read}
            onClick={readToEnd}
          >
            {read ? COPY.owner.readDone : COPY.owner.readToEnd}
          </button>
        )}
        <Link className={SMALL_BUTTON} to={adminVolumePath(id, slug)}>
          {COPY.owner.edit}
        </Link>
      </div>
      <p
        className="comic-issue-saved mt-2 mb-0 min-h-[1.4rem] text-[0.8125rem] text-muted-foreground"
        role="status"
      >
        {error && (
          <span className="admin-error" role="alert">
            {error}{' '}
          </span>
        )}
        {last && (
          <>
            {ISSUE.owner.marked.read}{' '}
            <button
              type="button"
              ref={undoRef}
              className={link}
              disabled={busy}
              onClick={undo}
            >
              {ISSUE.owner.undo}
            </button>
            {(last.dated?.length ?? 0) > 0 && (
              <>
                {' '}
                <button
                  type="button"
                  className={cx(link, 'ml-2')}
                  disabled={busy}
                  onClick={readEarlier}
                >
                  {ISSUE.owner.readEarlier}
                </button>
              </>
            )}
          </>
        )}
      </p>
    </div>
  )
}

/** One of the previous/next links under the page. */
function Neighbour({ side, title, book }) {
  return (
    <Link
      className={cx(
        'edition-neighbour',
        side,
        SIBLING_LINK,
        EDITION_NEIGHBOUR_HOVER,
        side === 'next' && 'ml-auto text-right',
      )}
      to={volumePath(title, book.slug)}
    >
      <span className="tiny text-xs text-muted-foreground">
        {side === 'prev' ? COPY.previous : COPY.next}
      </span>
      <strong>{book.label}</strong>
      {book.line_number != null && (
        <span className="tiny text-xs text-muted-foreground">
          {COPY.number(book.line_number)}
        </span>
      )}
    </Link>
  )
}

/** One collects entry, as written; a link only when the entry has one. */
function CollectEntry({ entry }) {
  const text = entry.issue_text
  return (
    <li>
      <span>{entry.series_name}</span>{' '}
      {entry.link ? (
        <Link
          to={issuePath(
            entry.link.item_slug ?? entry.link.item_id,
            entry.link.from_number,
          )}
        >
          {text}
        </Link>
      ) : (
        <span>{text}</span>
      )}
    </li>
  )
}

/**
 * The public page for one book: /shelf/<id>/<slug>/, where the slug is
 * `vol-<n>` or the `ed-<from>-<to>` an old edition URL carries. What it is
 * (cover, format, number in its line, pages, ISBN, description) and what it
 * collects, then the books either side of it in the title.
 *
 * @param {object} props
 * @param {string} props.id - The title's item id.
 * @param {string} props.slug - The volume's slug.
 */
export default function ComicVolume({ id, slug }) {
  const { signedIn = false } = useOutletContext() ?? {}
  const read = useLiveRead(
    async (signal) => {
      const response = await apiFetch(
        `/api/public/items/${encodeURIComponent(id)}/volumes/${encodeURIComponent(slug)}`,
        { signal },
      )
      if (response.status === 404) return { missing: true }
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    },
    [id, slug],
  )
  const { failed, retry } = read
  const { refresh, tryAgain, afterWrite } = useRefreshAfterWrite(retry)
  const missing = read.data?.missing === true
  const page = missing ? null : read.data

  usePageTitle(
    missing
      ? null
      : page
        ? `${COPY.title(page.title.title, page.volume.label)} · ${spine.name}`
        : `${spine.name} · Joey Haas`,
  )

  // An old /shelf/<uuid>/<book>/ link becomes the slug form (#479).
  useCanonicalKey(id, page?.title.slug, (key) => volumePath(key, slug))

  if (missing) return <NotFound />

  if (!page) {
    return (
      <article
        className={cx('comic-issue comic-volume', COMIC_VOLUME, PAGE_WRAP)}
      >
        <ShelfTrail
          label={ISSUE.breadcrumb}
          trail={[
            { label: spine.name, to: spine.path },
            { label: ISSUE.comics, to: spine.tabs.comics.to },
            { label: ISSUE.series, to: itemPath(id) },
            { label: COPY.fallbackTitle },
          ]}
        />
        <PageHeader title={COPY.fallbackTitle} />
        <LoadState loading={!failed} failed={failed} onRetry={retry} />
      </article>
    )
  }

  const { title, volume, collects, prev, next } = page
  const own = volume.large_url || volume.cover_url
  // A book with no cover of its own shows the series' (#669).
  const cover = own || title.cover_url
  const kicker = [title.title, title.publisher].filter(Boolean).join(' · ')
  // Any Comic Vine data on the page (a cover, the series' too, or a
  // description) earns the one credit; a manual book with none shows none.
  const credited = Boolean(cover) || volume.description.length > 0
  // Read to the end acts on the first collected range on this very title.
  const range =
    collects.find((entry) => entry.link?.item_id === title.id)?.link ?? null

  return (
    <article
      className={cx('comic-issue comic-volume', COMIC_VOLUME, PAGE_WRAP)}
    >
      <ShelfTrail
        label={ISSUE.breadcrumb}
        trail={[
          { label: spine.name, to: spine.path },
          { label: ISSUE.comics, to: spine.tabs.comics.to },
          { label: title.title, to: itemPath(title) },
          { label: volume.label },
        ]}
      />

      <LoadState
        failed={failed}
        stale
        live={read.live}
        staleMessage={afterWrite ? SAVED_NOT_REFRESHED : undefined}
        onRetry={tryAgain}
      />

      <div className={ISSUE_MAIN}>
        <div
          className={`comic-issue-cover book-tile ${BOOK_STACK} max-[640px]:mx-auto max-[640px]:w-[62%]`}
        >
          {cover ? (
            <CoverImage
              src={cover}
              type="comic"
              alt={COPY.coverAlt(title.title, volume.label)}
              priority
            />
          ) : (
            <span className="cover cover-comic" data-nocover>
              <span className="cover-nocover">
                <b>{title.title}</b>
                <span>{volume.label}</span>
              </span>
            </span>
          )}
        </div>
        <div className="comic-issue-text">
          <PageHeader
            title={volume.label}
            kicker={kicker || null}
            className="[&_h1]:mb-2 [&_h1]:[overflow-wrap:anywhere]"
          />
          <p className={ISSUE_PILLS}>
            <StatePill state={volume.read ? 'read' : 'owned'} />
          </p>

          <dl className={cx('comic-issue-facts', FACTS)}>
            <dt>{COPY.facts.format}</dt>
            <dd>{COPY.kinds[volume.kind] ?? volume.kind}</dd>
            {volume.line_number != null && (
              <>
                <dt>{COPY.facts.number}</dt>
                <dd>{COPY.number(volume.line_number)}</dd>
              </>
            )}
            {volume.pages != null && (
              <>
                <dt>{COPY.facts.pages}</dt>
                <dd>{volume.pages}</dd>
              </>
            )}
            {volume.isbn && (
              <>
                <dt>{COPY.facts.isbn}</dt>
                <dd>{volume.isbn}</dd>
              </>
            )}
          </dl>

          <ComicDescription
            paragraphs={volume.description}
            empty={COPY.noDescription}
          />

          {signedIn && (
            <OwnerBox
              id={title.id}
              slug={slug}
              range={range}
              read={volume.read}
              onChanged={refresh}
            />
          )}

          {credited && (
            <p className={cx('comic-issue-attribution mt-4 mb-0', SOURCE_LINE)}>
              {ISSUE.attribution.before}{' '}
              <a
                href={page.source_url || COMIC_VINE_HOME}
                rel="noreferrer noopener"
              >
                {ISSUE.attribution.label}
              </a>
              {ISSUE.attribution.after}
            </p>
          )}
          {page.metron_credit && (
            <p className={cx('comic-issue-attribution mt-4 mb-0', SOURCE_LINE)}>
              {COPY.metron.before}{' '}
              <a href={METRON_HOME} rel="noreferrer noopener">
                {COPY.metron.label}
              </a>
              ,{' '}
              <a href={METRON_LICENCE} rel="noreferrer noopener license">
                {COPY.metron.licence}
              </a>
              {COPY.metron.after}
            </p>
          )}
        </div>
      </div>

      <h2
        className={cx('edition-inside-title', DETAIL_SUB_HEAD)}
        id="volume-collects"
      >
        {COPY.collects}
      </h2>
      {collects.length ? (
        <ol
          className="volume-collects m-0 grid list-decimal gap-1 pl-5 [&_a]:text-foreground [&_a]:underline [&_a]:decoration-primary [&_a]:decoration-[1.5px] [&_a]:underline-offset-4"
          aria-labelledby="volume-collects"
        >
          {collects.map((entry, index) => (
            <CollectEntry key={index} entry={entry} />
          ))}
        </ol>
      ) : (
        <p className="muted text-muted-foreground">{COPY.collectsEmpty}</p>
      )}

      {/* A series of one book has no neighbours to point at. */}
      {(prev || next) && (
        <nav
          aria-label={COPY.neighbours}
          className="edition-neighbours mt-6 flex flex-wrap justify-between gap-x-4 gap-y-3"
        >
          {prev ? (
            <Neighbour side="prev" title={title} book={prev} />
          ) : (
            <p className="tiny text-xs text-muted-foreground">{COPY.first}</p>
          )}
          {next ? (
            <Neighbour side="next" title={title} book={next} />
          ) : (
            <p className="tiny text-xs text-muted-foreground">{COPY.last}</p>
          )}
        </nav>
      )}
    </article>
  )
}
