import { useCallback } from 'react'
import { Link, useParams } from 'react-router'
import CoverImage from '../components/CoverImage.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import PageHeader from '../components/PageHeader.jsx'
import Rating from '../components/Rating.jsx'
import { ShelfTrail } from '../components/ShelfByline.jsx'
import ShelfListCard from '../components/ShelfListCard.jsx'
import StatusMark from '../components/StatusMark.jsx'
import {
  OTHERS_HEAD,
  RANK,
  RANKED,
  RANKED_COVER,
  RANKED_END,
  RANKED_META,
  RANKED_MAIN,
  RANKED_NOTE,
  RANKED_ROW,
  RANKED_TAKE,
  RANKED_TAKE_LABEL,
  RANKED_TITLE,
  LISTS_COLUMN,
  LIST_LINK,
} from '../components/shelfListClasses.js'
import { spine } from '../content/spine.js'
import { apiFetch } from '../lib/api.js'
import { STATUS_LABEL } from '../lib/shelf.js'
import { listFrom } from '../lib/shelfFrom.js'
import { pathKeepingFrom } from '../lib/gameShelf.js'
import { useLiveRead } from '../lib/useLiveRead.js'
import { useSnapshotThenLive } from '../lib/useSnapshotThenLive.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import NotFound from './NotFound.jsx'

const copy = spine.lists

/** "1998 · DMA Design": the year and the studio, whichever are known. */
function yearStudio(item) {
  return [item.year, item.creator].filter(Boolean).join(' · ')
}

/**
 * One ranked row: the plain numeral, the cover, the title as the link to the
 * game (carrying `from=list:<slug>`, so Previous and Next walk the list),
 * year and studio, then the entry's note. An entry with no note shows the
 * game's own take, quoted; with neither, the row has no third line.
 */
function RankedRow({ entry, slug }) {
  const { item } = entry
  const note = entry.entry_note
  const take = note ? null : item.take
  return (
    <li className={`ranked-row ${RANKED_ROW}`}>
      <span className={RANK} aria-hidden="true">
        {entry.position}
      </span>
      <span className={RANKED_COVER}>
        <CoverImage src={item.cover_url} type="game" />
      </span>
      <div className={RANKED_MAIN}>
        <Link
          to={pathKeepingFrom(item, listFrom(slug))}
          className={`${RANKED_TITLE} ${LIST_LINK}`}
        >
          {item.title}
        </Link>
        {yearStudio(item) && <p className={RANKED_META}>{yearStudio(item)}</p>}
        {note && <p className={RANKED_NOTE}>{note}</p>}
        {take && (
          <blockquote className={RANKED_TAKE}>
            <span className={RANKED_TAKE_LABEL}>{copy.take}</span>
            {take}
          </blockquote>
        )}
      </div>
      <div className={RANKED_END}>
        {item.status && (
          <StatusMark status={item.status}>
            {STATUS_LABEL[item.status] ?? item.status}
          </StatusMark>
        )}
        <Rating rating={item.rating} />
      </div>
    </li>
  )
}

/**
 * /shelf/lists/<slug>: one list, its games ranked 1..N. The title and
 * description paint from the build's lists snapshot while the list itself is
 * read live (a cold API shows the waking line); an unknown or private list
 * is the 404 page. The "Other lists" below come from the same snapshot, then
 * the live index.
 */
export default function ShelfList() {
  const { slug } = useParams()
  const read = useLiveRead(
    useCallback(
      async (signal) => {
        const response = await apiFetch(
          `/api/public/lists/${encodeURIComponent(slug)}`,
          { signal },
        )
        if (response.status === 404 || response.status === 422) {
          return { missing: true }
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.json()
      },
      [slug],
    ),
    [slug],
  )
  const index = useSnapshotThenLive('lists')
  const missing = read.data?.missing === true
  const list = missing ? null : read.data
  const preview = Array.isArray(index.data)
    ? index.data.find((row) => row.slug === slug)
    : null
  const shown = list ?? preview
  // Null on a 404, so NotFound's own title stands (see usePageTitle).
  usePageTitle(
    missing
      ? null
      : shown
        ? `${shown.title} · ${spine.name}`
        : `${spine.name} · Joey Haas`,
  )
  if (missing) return <NotFound />

  const trail = [
    { label: spine.name, to: spine.path },
    { label: copy.title, to: copy.path },
    ...(shown ? [{ label: shown.title }] : []),
  ]
  const others = Array.isArray(index.data)
    ? index.data.filter((row) => row.slug !== slug)
    : []
  return (
    <article className="list-page">
      <ShelfTrail trail={trail} />
      {list && (
        <p className="m-0 mb-1 font-mono text-xs text-muted-foreground">
          {copy.inOrder(list.entries.length)}
        </p>
      )}
      <PageHeader
        title={shown?.title ?? copy.title}
        lede={shown?.description ?? undefined}
      />
      <LoadState
        className="mt-3"
        loading={!list && !read.failed}
        failed={read.failed}
        stale={!!list}
        live={read.live}
        onRetry={read.retry}
      />
      {list &&
        (list.entries.length === 0 ? (
          <div className="mt-6">
            <EmptyState title={copy.listEmpty} />
          </div>
        ) : (
          <ol className={`ranked ${RANKED}`}>
            {list.entries.map((entry) => (
              <RankedRow key={entry.item.id} entry={entry} slug={slug} />
            ))}
          </ol>
        ))}
      {others.length > 0 && (
        <section aria-labelledby="other-lists-heading">
          <h2 id="other-lists-heading" className={OTHERS_HEAD}>
            {copy.others}
          </h2>
          <ul className={`lists ${LISTS_COLUMN} mt-4`}>
            {others.map((row) => (
              <li key={row.slug}>
                <ShelfListCard list={row} as="h3" />
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  )
}
