import { Link } from 'react-router'
import { spine } from '../content/spine.js'
import { cx } from '../lib/cx.js'
import { itemPath, itemRowPath } from '../lib/spinePaths.js'
import { releaseWords } from '../lib/releaseWords.js'
import { comingWords } from '../lib/wantGroups.js'
import CoverImage from './CoverImage.jsx'
import EmptyState from './EmptyState.jsx'
import LoadState from './LoadState.jsx'
import PosterGrid from './PosterGrid.jsx'
import StatTile, { StatTiles } from './StatTile.jsx'
import { PROSE_SECTION_HEAD } from './proseClasses.js'
import {
  POSTER_ART,
  POSTER_CARD,
  POSTER_LIFT,
  POSTER_LINK,
  POSTER_META,
  POSTER_TITLE,
  UPCOMING_RIBBON,
} from './shelfClasses.js'

const copy = spine.games.want
const COUNT = new Intl.NumberFormat('en')

/** The want list's total: every card in every group. */
export function wantTotal(groups) {
  return groups.reduce((sum, group) => sum + group.rows.length, 0)
}

/**
 * A row of one want group as the grid wants it: a stable `finish_key` (PosterGrid's key), since What's
 * next rows carry none (and a game can be on both Switches).
 */
function keyed(group) {
  return group.rows.map((row, index) => ({
    ...row,
    finish_key: [
      group.key,
      row.item_id ?? row.id ?? row.title,
      row.platform ?? row.platforms?.[0] ?? '',
      index,
    ].join('|'),
    marked: group.key === 'marked',
  }))
}

/**
 * One game I want: a loose poster with the cover, title, platform and, for a
 * release still ahead, "Coming <date>". No catalogue number and no status
 * mark, since it is not on the shelf. A What's next row links to its IGDB page
 * (an outside link); a game marked wanted on the shelf, or a What's next row
 * with an `item_id`, links to its page here; a row with neither is not a link.
 *
 * @param {{row: object}} props
 */
function WantCard({ row }) {
  const coming = comingWords(row)
  const platform = row.platform ?? row.platforms?.[0] ?? null
  // Out now: the date stands in for the ribbon, as What's next's meta line.
  const meta = [
    platform,
    !coming && row.release_date ? releaseWords(row) : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const igdb = !row.marked && !row.item_id && row.igdb_url
  const linked = Boolean(row.marked || row.item_id || row.igdb_url)
  const body = (
    <>
      <span className={cx('poster-art', POSTER_ART)}>
        <CoverImage src={row.cover_url} type="game" alt="" />
        {coming && (
          <span className={cx('upcoming-ribbon', UPCOMING_RIBBON)}>
            {coming}
          </span>
        )}
      </span>
      <span className={cx('poster-title', POSTER_TITLE)}>{row.title}</span>
      {igdb && (
        <span className="poster-outside block text-xs text-muted-foreground">
          <span className="visually-hidden">{copy.opensIgdb}</span>
          <span aria-hidden="true">↗</span>
        </span>
      )}
    </>
  )
  const link = cx('poster-link', POSTER_LINK)
  return (
    <div
      className={cx('poster-card', POSTER_CARD, linked && POSTER_LIFT)}
      data-static={linked ? undefined : ''}
    >
      {row.marked ? (
        <Link to={itemPath(row)} className={link}>
          {body}
        </Link>
      ) : row.item_id ? (
        <Link to={itemRowPath(row)} className={link}>
          {body}
        </Link>
      ) : row.igdb_url ? (
        <a href={row.igdb_url} className={link} rel="noreferrer noopener">
          {body}
        </a>
      ) : (
        <div className="block">{body}</div>
      )}
      {meta && <p className={cx('poster-meta muted', POSTER_META)}>{meta}</p>}
    </div>
  )
}

/**
 * The Want list tab of the Games page: games I want and do not own, as the
 * figures row (the counts per group) and one grid per group. What's next's
 * four lists come first, then the shelf games marked wanted; a group with
 * nothing in it is left out. While What's next has not arrived the page's
 * waking line shows, and a failed read offers Try again.
 *
 * @param {object} props
 * @param {{key: string, label: string, rows: object[]}[]} props.groups
 *   From `wantGroups`.
 * @param {boolean} props.loading What's next is still being read, no data yet.
 * @param {boolean} props.failed The read failed.
 * @param {boolean} props.hasData Some body (snapshot or live) is on screen.
 * @param {() => void} props.onRetry
 */
export default function WantList({
  groups,
  loading,
  failed,
  hasData,
  onRetry,
}) {
  const total = wantTotal(groups)
  return (
    <div>
      <LoadState
        className="mt-3"
        loading={loading}
        failed={failed}
        stale={hasData}
        onRetry={onRetry}
      />
      {total > 0 && (
        <div className="mt-6">
          <StatTiles balanced>
            <StatTile
              label={copy.onTheList}
              value={COUNT.format(total)}
              detail={copy.onTheListNote}
            />
            {groups.map((group) => (
              <StatTile
                key={group.key}
                label={group.label}
                value={COUNT.format(group.rows.length)}
              />
            ))}
          </StatTiles>
        </div>
      )}
      {total === 0 && !loading && !failed && <EmptyState title={copy.empty} />}
      {groups.map((group) => (
        <section
          key={group.key}
          className="mt-8"
          aria-labelledby={`want-${group.key}`}
        >
          <h2 id={`want-${group.key}`} className={PROSE_SECTION_HEAD}>
            {group.label}{' '}
            <span className="muted">{COUNT.format(group.rows.length)}</span>
          </h2>
          <PosterGrid
            items={keyed(group)}
            size="comfortable"
            renderCard={(row) => <WantCard row={row} />}
          />
        </section>
      ))}
    </div>
  )
}
