import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { shelf3dWant } from '../../content/shelf3d.js'
import { cx } from '../../lib/cx.js'
import { itemRowPath } from '../../lib/spinePaths.js'
import { comingWords } from '../../lib/wantGroups.js'
import EmptyState from '../EmptyState.jsx'
import CoverImage from '../CoverImage.jsx'
import LoadState from '../LoadState.jsx'
import RoomPanel from './RoomPanel.jsx'

export const WANT_TITLE_ID = 'shelf3d-want-title'

// Said after the title of a row that leaves for IGDB; the arrow beside it is for
// the eye. Kept here, not in content/shelf3d.js, which this change does not own.
const OPENS_IGDB = ', opens IGDB'

const BTN =
  'inline-flex min-h-11 items-center justify-center border border-line-card bg-surface px-4 py-2 text-sm text-foreground hover:bg-(--accent-soft) focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-(--accent) lg:min-h-9'
const PRIMARY =
  'inline-flex min-h-11 items-center justify-center bg-primary px-4 py-2 text-sm font-medium text-primary-foreground no-underline hover:opacity-90 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-(--accent) lg:min-h-9'
const ROW =
  'flex min-h-11 items-center gap-3 py-1.5 text-foreground no-underline'
// Only a row that is a link takes the hover wash and the focus ring.
const ROW_LINK =
  'hover:bg-(--accent-soft) focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-(--accent)'

/** Whether a key press came from a field that takes text (Escape is the field's). */
function inTextField(target) {
  if (!target?.tagName) return false
  if (target.isContentEditable) return true
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

/**
 * Whether another layer is open above the room: a modal dialog (the search,
 * a confirm) or an expanded control in the site masthead (the More menu). The
 * want list listens in the capture phase, before those layers' own Escape
 * handlers can run or call `preventDefault`, so it has to look at the page.
 */
export function otherLayerOpen(doc = document) {
  return Boolean(
    doc.querySelector(
      'dialog[open], [role~=dialog], [aria-modal="true"], header.mast [aria-expanded="true"]',
    ),
  )
}

/**
 * One game on the list: a 30 by 40 cover, the title, and its platform with
 * "Coming <date>" while the release is ahead. A row links as the cards page's
 * does: to the game's page here when it carries an `item_id`, else to its IGDB
 * page (an outside link), else it is not a link.
 */
function Row({ row }) {
  const platform = row.platform ?? row.platforms?.[0] ?? null
  const meta = [platform, comingWords(row)].filter(Boolean).join(' · ')
  const body = (
    <>
      <span className="block w-[30px] shrink-0 overflow-hidden rounded-sm">
        <CoverImage src={row.cover_url} type="game" alt="" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm [overflow-wrap:anywhere]">
          {row.title}
        </span>
        {meta && (
          <span className="block text-xs text-muted-foreground">{meta}</span>
        )}
      </span>
    </>
  )
  if (row.item_id) {
    return (
      <Link to={itemRowPath(row)} className={cx(ROW, ROW_LINK)}>
        {body}
      </Link>
    )
  }
  if (row.igdb_url) {
    return (
      <a
        href={row.igdb_url}
        rel="noreferrer noopener"
        className={cx(ROW, ROW_LINK)}
      >
        {body}
        <span className="ml-auto shrink-0 text-muted-foreground">
          <span className="visually-hidden">{OPENS_IGDB}</span>{' '}
          <span aria-hidden="true">↗</span>
        </span>
      </a>
    )
  }
  return <div className={ROW}>{body}</div>
}

/**
 * The want list in the room's panel (`RoomPanel`): the games I want and do not
 * own, in What's next's groups, Out now, Preorders and Later, each with its
 * count. A labelled region, not a dialog. Escape or Close calls `onClose`.
 * While What's next has not arrived the page's waking line shows, and a failed
 * read offers Try again. `want` is `useRoomWant()`'s value.
 *
 * @param {object} props
 * @param {NonNullable<ReturnType<typeof import('./RoomWantData.jsx').useRoomWant>>} props.want
 * @param {() => void} props.onClose
 * @param {'stage'|'inline'} [props.placement] See `RoomPanel`.
 * @param {boolean} [props.focusOnMount] Move focus to the panel's title; default true.
 */
export default function RoomWantList({
  want,
  onClose,
  placement = 'stage',
  focusOnMount = true,
}) {
  const { groups, total, loading, failed, hasData, retry, notOnCartridge } =
    want
  const titleRef = useRef(null)
  useEffect(() => {
    if (focusOnMount) titleRef.current?.focus({ preventScroll: true })
  }, [focusOnMount])

  // Escape closes the panel, unless another layer took the key, an open
  // dialog or masthead menu owns it (`otherLayerOpen`), or a text
  // field has focus. It takes the key (`preventDefault`, and in the capture
  // phase so it runs first however the listeners were added), so the selection's
  // own Escape handler leaves it alone: one press steps back one layer. Kept in
  // a ref so the listener is added once.
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    function onKeyDown(event) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (inTextField(event.target) || otherLayerOpen()) return
      event.preventDefault()
      close.current()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  return (
    <RoomPanel
      labelledBy={WANT_TITLE_ID}
      placement={placement}
      strip={
        <span className="flex items-center gap-3">
          <span
            id={WANT_TITLE_ID}
            ref={titleRef}
            tabIndex={-1}
            className="focus:outline-none"
          >
            {shelf3dWant.title}
          </span>
          {hasData && <span>{shelf3dWant.total(total)}</span>}
        </span>
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <LoadState
          loading={loading}
          failed={failed}
          stale={hasData}
          onRetry={retry}
        />
        {total === 0 && hasData && <EmptyState title={shelf3dWant.empty} />}
        {groups.map((group) => (
          <section key={group.key} aria-labelledby={`room-want-${group.key}`}>
            <h2
              id={`room-want-${group.key}`}
              className="m-0 border-b border-line-card pb-1 font-heading text-lg"
            >
              {group.label}{' '}
              <span className="font-mono text-xs text-muted-foreground">
                {group.rows.length}
              </span>
            </h2>
            <ul className="m-0 flex list-none flex-col p-0">
              {group.rows.map((row, index) => (
                <li
                  key={[
                    group.key,
                    row.item_id ?? row.id ?? row.title,
                    row.platform ?? row.platforms?.[0] ?? '',
                    index,
                  ].join('|')}
                >
                  <Row row={row} />
                </li>
              ))}
            </ul>
          </section>
        ))}
        {notOnCartridge > 0 && (
          <p className="m-0 text-xs text-muted-foreground">
            {shelf3dWant.more(notOnCartridge)}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Link to={shelf3dWant.openTo} className={PRIMARY}>
            {shelf3dWant.open}
          </Link>
          <button
            type="button"
            className={cx(BTN, 'ml-auto')}
            onClick={onClose}
          >
            {shelf3dWant.close}
          </button>
        </div>
      </div>
    </RoomPanel>
  )
}
