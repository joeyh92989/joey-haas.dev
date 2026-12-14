import { Link } from 'react-router'
import { daily as dailyCopy } from '../../content/daily.js'
import { shelf3dRail } from '../../content/shelf3d.js'
import { figuresLine } from '../../lib/shelfFigures.js'
import { cn } from '../../lib/utils.js'
import { PRESSED_FILL } from '../shelfClasses.js'
import { Button } from '../ui/button.jsx'

// A phone target on each row's own item (docs/learnings.md, 2026-12-04).
const LINK = 'inline-flex items-center underline underline-offset-2 tap-phone'

/**
 * The room's text without the rail (#778): what the TV, the console and the
 * tally board say, for a coarse pointer or a viewport under 1024 px, where
 * those objects cannot be opened, and beside the poster. The rail's notes, as labelled rows. A row
 * without a value is left out; with none, nothing renders.
 *
 * @param {object} props
 * @param {{ title: string }|null} [props.playing] The game on the TV.
 * @param {boolean} [props.daily] With nothing playing, the TV shows the Daily
 *   (#855): the Now playing row says "Nothing on; today's Daily", linked.
 * @param {{ title: string }|null} [props.cartridge] The game in the N64.
 * @param {{ pressed: boolean, onToggle: () => void }|null} [props.n64] The
 *   "Show N64 games" toggle on the `platform` filter, beside the console's game (#855).
 * @param {object|null} [props.figures] `shelfFigures`'s result.
 * @param {(game: object) => string} [props.linkFor] The game's page path; with
 *   it the two game rows are links (#794).
 */
export default function RoomFacts({
  playing = null,
  daily = false,
  cartridge = null,
  n64 = null,
  figures = null,
  linkFor = null,
}) {
  const gameValue = (game) =>
    linkFor ? (
      <Link to={linkFor(game)} className={LINK}>
        {game.title}
      </Link>
    ) : (
      game.title
    )
  const nowPlaying = playing
    ? gameValue(playing)
    : daily && (
        <>
          {shelf3dRail.nothingOn}{' '}
          <Link to={dailyCopy.path} className={LINK}>
            {shelf3dRail.todaysDaily}
          </Link>
        </>
      )
  const rows = [
    nowPlaying && [shelf3dRail.nowPlayingLabel, nowPlaying],
    (cartridge || n64) && [
      shelf3dRail.inConsoleLabel,
      <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
        {cartridge && gameValue(cartridge)}
        {n64 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={n64.pressed}
            className={cn('h-auto min-h-11', PRESSED_FILL)}
            onClick={n64.onToggle}
          >
            {shelf3dRail.showN64}
          </Button>
        )}
      </span>,
    ],
    figures && [
      shelf3dRail.board,
      <>
        {figuresLine(figures)}{' '}
        <Link to={shelf3dRail.overviewTo} className={LINK}>
          {shelf3dRail.factsOverview}
        </Link>
      </>,
    ],
  ].filter(Boolean)
  if (rows.length === 0) return null
  return (
    <section aria-labelledby="shelf3d-facts" data-room-facts className="mt-3">
      <p
        id="shelf3d-facts"
        className="mb-1 font-sans text-xs font-semibold uppercase tracking-wide text-muted-foreground"
      >
        {shelf3dRail.factsHeading}
      </p>
      <dl className="m-0 flex flex-col gap-1 text-sm">
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="flex flex-col sm:flex-row sm:items-baseline sm:gap-2"
          >
            <dt className="text-xs text-muted-foreground sm:text-sm">
              {label}
            </dt>
            <dd className="m-0 text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
