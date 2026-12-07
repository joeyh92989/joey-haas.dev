import { shelf3dRail } from '../../content/shelf3d.js'
import { figuresLine } from '../../lib/shelfFigures.js'

/**
 * The room's text without the rail (#778): what the TV, the console and the
 * tally board say, for a coarse pointer or a viewport under 1024 px, where
 * those objects cannot be opened, and beside the poster. The rail's notes, as labelled rows. A row
 * without a value is left out; with none, nothing renders.
 *
 * @param {object} props
 * @param {{ title: string }|null} [props.playing] The game on the TV.
 * @param {{ title: string }|null} [props.cartridge] The game in the N64.
 * @param {object|null} [props.figures] `shelfFigures`'s result.
 */
export default function RoomFacts({
  playing = null,
  cartridge = null,
  figures = null,
}) {
  const rows = [
    playing && [shelf3dRail.nowPlayingLabel, playing.title],
    cartridge && [shelf3dRail.inConsoleLabel, cartridge.title],
    figures && [shelf3dRail.board, figuresLine(figures)],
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
          <div key={label} className="flex flex-col sm:flex-row sm:gap-2">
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
