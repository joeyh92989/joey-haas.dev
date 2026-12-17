import { ITEM_TILE_FIGURE, ITEM_TTB } from '../../components/sharedClasses.js'
import Rating from '../../components/Rating.jsx'
import { runWords } from '../../lib/shelf.js'
import StatTile, { StatTiles } from '../../components/StatTile.jsx'
import { ITEM, playedLine, timeToBeatFigures } from './itemLib.js'

/**
 * My rating always; the community, length and play history only with the
 * detail response, which the snapshot preview does not have.
 */
export function Tiles({ item, detail }) {
  const played = playedLine(item)
  const showPlayed = item.times_completed > 0 || played
  const timeToBeat = timeToBeatFigures(item.time_to_beat)
  return (
    <StatTiles figures>
      <StatTile label="My rating">
        {item.rating ? (
          <>
            <Rating rating={item.rating} size="large" />
            <span className="muted" aria-hidden="true">
              {ITEM.outOfTen}
            </span>
          </>
        ) : (
          <span className="muted">Not rated</span>
        )}
      </StatTile>
      {detail && item.community_score != null && (
        <StatTile label="Community">
          <span className={`item-tile-figure ${ITEM_TILE_FIGURE}`}>
            {Math.round(item.community_score)} / 100
          </span>
          {item.community_votes != null && (
            <span className="muted">{item.community_votes} votes</span>
          )}
        </StatTile>
      )}
      {detail && timeToBeat.length > 0 && (
        <StatTile label="Time to beat">
          {timeToBeat.map(([label, figure]) => (
            <span className={`item-ttb ${ITEM_TTB}`} key={label}>
              <span className="muted">{label}</span>
              <span className={`item-tile-figure ${ITEM_TILE_FIGURE}`}>
                {figure}
              </span>
            </span>
          ))}
        </StatTile>
      )}
      {detail && showPlayed && (
        <StatTile label={runWords(item.type).tile}>
          {item.times_completed > 0 && (
            <span className={`item-tile-figure ${ITEM_TILE_FIGURE}`}>
              Finished{' '}
              {item.times_completed === 1
                ? 'once'
                : `${item.times_completed} times`}
            </span>
          )}
          {played && <span className="muted">{played}</span>}
        </StatTile>
      )}
    </StatTiles>
  )
}
