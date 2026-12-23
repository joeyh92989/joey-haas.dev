import { useEffect, useMemo, useRef, useState } from 'react'
import { DETAIL_PANEL_HEAD } from './detailClasses.js'
import { Link } from 'react-router'
import { spine } from '../content/spine.js'
import { earlierDates, undoDates } from '../lib/comicEdits.js'
import { expandRanges, monthYear } from '../lib/comics.js'
import { wallTiles } from '../lib/coverWall.js'
import { issuePath } from '../lib/spinePaths.js'
import CoverImage from './CoverImage.jsx'
import CoverTile from './CoverTile.jsx'
import EmptyState from './EmptyState.jsx'
import StatePill from './StatePill.jsx'
import { CTL_LABEL, CTL_ROW } from './shelfClasses.js'
import { CHIP, CHIP_COUNT } from './chipClasses.js'
import {
  COVER_STACK,
  COVER_STACK_FOLD,
  COVER_WALL_GRID,
  ITEM_CARD,
  TILE_BUTTON,
  TILE_CAP,
  TILE_CAP_LINK,
  TILE_CAP_NUMBER,
  TILE_CHIP,
  TILE_DO,
  TILE_FLAG,
  TILE_HOLD,
  TILE_TICK,
  WALL_BAR,
  WALL_HOW,
  WALL_KEY,
  WALL_STATUS,
  frameClass,
  tileClass,
  STATE_PILL,
} from './comicClasses.js'

const RUN = spine.comics.run
const WALL = spine.comics.wall
const OWNER = WALL.owner

/** A tap moves a book one step: owned, then read, then missing again. */
const NEXT = {
  missing: 'owned',
  skipped: 'owned',
  owned: 'read',
  read: 'missing',
}

/**
 * An owner's cover: the cover is a button that moves the book one step, and
 * its number is a link beside it (a sibling, never nested). The button's name
 * says where the book is and what a tap does.
 */
function OwnerTile({ tile, series, onTap, linked, busy }) {
  const next = NEXT[tile.state]
  const date = tile.store_date ? monthYear(tile.store_date) : null
  const stateWord = WALL.names[tile.state]
  return (
    <div
      className={`cover-tile ${tileClass({ state: tile.state })}`}
      data-size="wall"
      data-state={tile.state}
    >
      <div className={`cover-tile-hold ${TILE_HOLD}`}>
        <button
          type="button"
          className={`cover-tile-btn ${TILE_BUTTON}`}
          data-focus={`mark-${tile.n}`}
          aria-label={OWNER.tapName(
            series.title,
            tile.n,
            stateWord,
            OWNER.do[next],
          )}
          // Not `disabled`: the cover keeps the focus while it saves.
          aria-disabled={busy || undefined}
          onClick={() => onTap(tile.n, tile.state, next)}
        >
          <span
            className={`cover-tile-frame ${frameClass({ state: tile.state, on: 'press' })}`}
          >
            <CoverImage src={tile.cover_url} type="comic" alt="" />
            {tile.state === 'read' && (
              <span
                className={`cover-tile-tick ${TILE_TICK}`}
                aria-hidden="true"
              >
                ✓
              </span>
            )}
            {tile.state === 'skipped' && (
              <span
                className={`cover-tile-chip ${TILE_CHIP} cover-tile-flag ${TILE_FLAG}`}
              >
                {OWNER.skippedTag}
              </span>
            )}
            <span className={`cover-tile-do ${TILE_DO}`} aria-hidden="true">
              {OWNER.do[next]}
            </span>
          </span>
        </button>
      </div>
      {linked ? (
        <Link
          to={issuePath(series, tile.n)}
          className={`cover-tile-cap ${TILE_CAP_LINK}`}
          aria-label={OWNER.openName(series.title, tile.n)}
        >
          <span className={TILE_CAP_NUMBER}>#{tile.n}</span>
          {date && <em>{date}</em>}
        </Link>
      ) : (
        // A private series has no issue page to open.
        <span className={`cover-tile-cap ${TILE_CAP}`}>
          <span>#{tile.n}</span>
          {date && <em>{date}</em>}
        </span>
      )}
    </div>
  )
}

/**
 * The series page's cover wall: every book and issue of the run as a cover.
 * A long stretch of missing issues folds into one button that opens into its
 * covers, with a fold tile first that closes it again; which stretches are
 * open lasts for the visit. Signed in (`onMark`), the wall is open and each
 * cover is a button: a tap sets the book's state through `onMark`, the
 * status line under the wall says what changed and Undo puts it back. When
 * the tap saved a read date, "Read earlier" beside it takes the date away.
 * A refusal shows beside the line, which keeps its buttons for another try.
 * Show: All or Missing (the store list).
 *
 * Owned and read come from the marks on the wall's rows; the ranges in the
 * detail still count for a row the marks have not reached.
 *
 * @param {object} props
 * @param {{issues: object[], editions: object[]}} props.wall - The body of
 *   `GET /api/public/items/{id}/issues`.
 * @param {object} props.detail - The public item detail (`comic` block).
 * @param {{id: string, title: string}} props.series
 * @param {Set<number>} [props.skipped] - Signed in only, when already held.
 * @param {string} [props.title] - The heading; "Every issue in the run" when
 *   the title also has books.
 * @param {boolean} [props.linked] - Whether the covers open their pages
 *   (default). The admin page of a private series has none to open.
 * @param {(n: number, state: 'missing'|'owned'|'read', undo?: object) => Promise<object|void>} [props.onMark]
 *   Signed in only: writes one book's state and resolves with the mark
 *   route's answer once the page has the new data; rejects with an Error
 *   whose message is shown. `undo` carries what to put back and the date
 *   fields to send.
 */
export default function CoverWall({
  title = WALL.title,
  wall,
  detail,
  series,
  skipped,
  onMark,
  linked = true,
}) {
  const owner = Boolean(onMark)
  const [open, setOpen] = useState(() => new Set())
  const [filter, setFilter] = useState('all')
  // Books written but not yet read back, so a tap shows at once.
  const [pending, setPending] = useState({})
  const [last, setLast] = useState(null)
  const [error, setError] = useState(null)
  // Writes out; the line's buttons wait for them.
  const [writing, setWriting] = useState(0)
  // Covers with a write out (a ref, so a double click is caught before the
  // next render), the number of the newest mark, and of the newest one that
  // succeeded: an older answer never replaces its line.
  const out = useRef(new Set())
  const newest = useRef(0)
  const applied = useRef(0)
  const focusKey = useRef(null)
  const ref = useRef(null)
  const { comic } = detail

  const { owned, reads } = useMemo(() => {
    const heldNow = new Set(expandRanges(comic.owned_text ?? ''))
    const readNow = new Set()
    for (const row of wall.issues) {
      if (row.owned) heldNow.add(Number(row.number))
    }
    for (const n of heldNow) if (n <= (comic.read_to ?? 0)) readNow.add(n)
    for (const row of wall.issues) {
      if (row.owned && row.read) readNow.add(Number(row.number))
    }
    for (const [key, state] of Object.entries(pending)) {
      const n = Number(key)
      if (state === 'missing') heldNow.delete(n)
      else heldNow.add(n)
      if (state === 'read') readNow.add(n)
      else readNow.delete(n)
    }
    return { owned: heldNow, reads: readNow }
  }, [wall, comic, pending])

  const tiles = useMemo(
    () =>
      wallTiles(
        {
          issues: wall.issues,
          editions: wall.editions,
          owned,
          reads,
          readTo: comic.read_to ?? null,
          released: comic.released,
          nextIssue: comic.next_issue?.store_date ? comic.next_issue : null,
          skipped,
          fold: !owner,
        },
        open,
      ),
    [wall, comic, owned, reads, skipped, open, owner],
  )

  const total = Math.max(comic.released ?? 0, ...owned)
  let missingCount = 0
  for (let n = 1; n <= total; n += 1) {
    if (!owned.has(n) && !(owner && skipped?.has(n))) missingCount += 1
  }
  const shown =
    filter === 'missing'
      ? tiles.filter(
          (tile) =>
            tile.kind === 'stack' ||
            tile.kind === 'fold' ||
            (tile.kind === 'cover' && tile.state === 'missing'),
        )
      : tiles

  const release = (n) => {
    out.current.delete(n)
    setPending((current) => {
      const rest = { ...current }
      delete rest[n]
      return rest
    })
    setWriting((count) => count - 1)
  }

  async function mark(n, was, now, { undo = false, skipped: wasSkipped } = {}) {
    if (out.current.has(n)) return
    out.current.add(n)
    newest.current += 1
    const request = newest.current
    setError(null)
    setPending((current) => ({ ...current, [n]: now }))
    setWriting((count) => count + 1)
    try {
      const result = await onMark(
        n,
        now,
        undo
          ? {
              skip: last?.skipped,
              restore: last?.previous,
              dates: undoDates(last?.cleared),
            }
          : {},
      )
      if (request < applied.current) return
      applied.current = request
      setLast(
        undo
          ? null
          : {
              n,
              was,
              now,
              skipped: wasSkipped,
              previous: result?.previous ?? null,
              cleared: result?.cleared ?? [],
              dated: result?.dated ?? [],
            },
      )
    } catch (failure) {
      setError(failure?.message || OWNER.failed)
    } finally {
      release(n)
    }
  }

  /** The same mark again with no date, taking away the ones it saved. */
  async function readEarlier() {
    const line = last
    if (out.current.has(line.n)) return
    out.current.add(line.n)
    setError(null)
    setPending((current) => ({ ...current, [line.n]: line.now }))
    setWriting((count) => count + 1)
    try {
      await onMark(line.n, line.now, { dates: earlierDates(line.dated) })
      // The button goes with the dates: focus moves to Undo.
      focusKey.current = 'undo'
      setLast((current) =>
        current === line ? { ...current, dated: [] } : current,
      )
    } catch (failure) {
      setError(failure?.message || OWNER.failed)
    } finally {
      release(line.n)
    }
  }

  const tap = (n, was, now) => {
    if (out.current.has(n)) return
    // Under Show: Missing the tapped cover leaves the list: focus moves to
    // the next cover, or the heading when it was the last.
    if (filter === 'missing') {
      const covers = shown.filter((tile) => tile.kind === 'cover')
      const at = covers.findIndex((tile) => tile.n === n)
      const next = covers[at + 1]
      focusKey.current = next ? `mark-${next.n}` : 'heading'
    }
    // A skipped cover is missing for Undo, and Undo puts the skip back.
    mark(n, was === 'skipped' ? 'missing' : was, now, {
      skipped: was === 'skipped',
    })
  }

  useEffect(() => {
    if (!focusKey.current) return
    const target = ref.current?.querySelector(
      `[data-focus="${focusKey.current}"]`,
    )
    focusKey.current = null
    target?.focus()
  })

  const toggle = (key, show, focusOn) => {
    focusKey.current = focusOn
    setOpen((current) => {
      const next = new Set(current)
      if (show) next.add(key)
      else next.delete(key)
      return next
    })
  }

  const renderTile = (tile) => {
    switch (tile.kind) {
      case 'book':
        return (
          <CoverTile
            key={`book-${tile.slug}-${tile.edition.from}`}
            tile={tile}
            size="wall"
            series={series}
            linked={linked}
          />
        )
      case 'stack':
        return (
          <button
            key={`stack-${tile.key}`}
            type="button"
            className={`cover-stack ${COVER_STACK}`}
            data-focus={`stack-${tile.key}`}
            aria-expanded="false"
            onClick={() => toggle(tile.key, true, `fold-${tile.key}`)}
          >
            {WALL.stack(tile.from, tile.to, tile.count)}
          </button>
        )
      case 'fold':
        return (
          <button
            key={`fold-${tile.key}`}
            type="button"
            className={`cover-stack ${COVER_STACK_FOLD}`}
            data-fold=""
            data-focus={`fold-${tile.key}`}
            aria-expanded="true"
            onClick={() => toggle(tile.key, false, `stack-${tile.key}`)}
          >
            {WALL.fold}
          </button>
        )
      case 'not-out':
        return (
          <CoverTile key="not-out" tile={tile} size="wall" series={series} />
        )
      default:
        return owner ? (
          <OwnerTile
            key={`cover-${tile.n}`}
            tile={tile}
            series={series}
            onTap={tap}
            linked={linked}
            busy={tile.n in pending}
          />
        ) : (
          <CoverTile
            key={`cover-${tile.n}`}
            tile={tile}
            size="wall"
            series={series}
          />
        )
    }
  }

  const keyStates = ['read', 'owned', 'missing', 'not-out']
  if (skipped?.size) keyStates.push('skipped')

  const undo = () => {
    const { n, was } = last
    focusKey.current = `mark-${n}`
    mark(n, last.now, was, { undo: true })
  }

  return (
    <section
      ref={ref}
      className={`item-card ${ITEM_CARD} cover-wall`}
      aria-labelledby="item-wall"
    >
      <h2
        id="item-wall"
        tabIndex={-1}
        data-focus="heading"
        className={DETAIL_PANEL_HEAD}
      >
        {title}
      </h2>
      <div className={`wall-bar ${WALL_BAR}`}>
        <div className={`ctl-row ${CTL_ROW}`}>
          <span className={`ctl-label ${CTL_LABEL}`} id="wall-show">
            {WALL.show.label}
          </span>
          <div className="chip-row" role="group" aria-labelledby="wall-show">
            {[
              ['all', WALL.show.all, total],
              ['missing', WALL.show.missing, missingCount],
            ].map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                className={`chip ${CHIP}`}
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {label}{' '}
                <span className={`chip-count ${CHIP_COUNT}`}>{count}</span>
              </button>
            ))}
          </div>
        </div>
        {owner && (
          <p className={`wall-how ${WALL_HOW}`}>
            {linked ? OWNER.howLinked : OWNER.how}
          </p>
        )}
      </div>
      {shown.length > 0 ? (
        <div className={`cover-wall-grid ${COVER_WALL_GRID}`}>
          {shown.map(renderTile)}
        </div>
      ) : (
        <EmptyState title={WALL.nothingMissing} />
      )}
      {owner && (
        <p className={`wall-status ${WALL_STATUS}`} role="status">
          {error && (
            <span className="admin-error" role="alert">
              {error}{' '}
            </span>
          )}
          {last && (
            <>
              {OWNER.marked(series.title, last.n, OWNER.words[last.now])}{' '}
              <button
                type="button"
                className="link-button"
                data-focus="undo"
                disabled={writing > 0}
                onClick={undo}
              >
                {OWNER.undo}
              </button>
              {last.dated.length > 0 && (
                <>
                  {' '}
                  <button
                    type="button"
                    className="link-button"
                    disabled={writing > 0}
                    onClick={readEarlier}
                  >
                    {OWNER.readEarlier}
                  </button>
                </>
              )}
            </>
          )}
        </p>
      )}
      <ul className={`cover-wall-key ${WALL_KEY}`} aria-label={RUN.key}>
        {keyStates.map((state) => (
          <li key={state}>
            <StatePill state={state} />
          </li>
        ))}
        <li>
          <span className={`state-pill ${STATE_PILL.book}`} data-state="book">
            {WALL.edition}
          </span>
        </li>
      </ul>
    </section>
  )
}
