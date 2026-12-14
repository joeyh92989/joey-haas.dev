import { shelf3dRail } from '../../content/shelf3d.js'
import { figuresLine } from '../../lib/shelfFigures.js'
import { cn } from '../../lib/utils.js'

/** The rail's button: a real button, the current one marked with `aria-current`. */
function RailButton({ id, current, onPick, label, count, note }) {
  return (
    <button
      type="button"
      data-rail-id={id}
      aria-label={
        count != null ? `${label}, ${shelf3dRail.count(count)}` : undefined
      }
      aria-current={current ? 'true' : undefined}
      onClick={() => onPick(id)}
      className={cn(
        'flex min-h-9 w-full flex-col items-start rounded-md border border-transparent px-2.5 py-1.5 text-left text-sm',
        'hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2',
        current
          ? 'border-border bg-muted font-semibold text-foreground'
          : 'text-muted-foreground hover:text-foreground',
      )}
    >
      <span className="flex w-full items-baseline justify-between gap-2">
        <span>{label}</span>
        {count != null && (
          <span aria-hidden="true" className="text-xs tabular-nums">
            {count}
          </span>
        )}
      </span>
      {note && <span className="text-xs font-normal">{note}</span>}
    </button>
  )
}

/**
 * The desktop zoom rail (#757), beside the stage: "Games" (All games and one
 * entry per section of the bookcase, with its count) and "The room" (the whole
 * room, TV, Console and Tally board; the dock, snow scene and rug are no
 * longer zoom targets). Every entry is a real button; the one the camera is on
 * has `aria-current`. It repeats in text what the scene shows as pictures: the
 * game now on the TV and the game in the console's cartridge. It is the
 * keyboard route to every target.
 *
 * @param {object} props
 * @param {Array<{ id: string, label: string, count: number }>} props.sections
 * @param {string|null} props.target The camera's target id, or null for the whole room.
 * @param {(id: string|null) => void} props.onTarget Called with an id, or null for the whole room.
 * @param {{ title: string }|null} [props.playing] The game on the TV.
 * @param {boolean} [props.daily] With nothing playing, the TV shows the Daily
 *   (#855): its note says so (the link is the TV zoom's stage action).
 * @param {{ title: string }|null} [props.cartridge] The game in the N64.
 * @param {object|null} [props.figures] `shelfFigures`'s result: the tally board's note.
 * @param {Array<{ id: string, label: string, count?: number, note?: string|null }>} [props.extraRoomEntries] More Room entries, after the Tally board (the Want list).
 */
export default function RoomRail({
  sections,
  target,
  onTarget,
  playing = null,
  daily = false,
  cartridge = null,
  figures = null,
  extraRoomEntries = [],
}) {
  const pick = (id) => onTarget(id === 'room' ? null : id)
  const props = [
    {
      id: 'tv',
      label: shelf3dRail.tv,
      note: playing
        ? shelf3dRail.nowPlaying(playing.title)
        : daily
          ? shelf3dRail.nothingOnNote()
          : null,
    },
    {
      id: 'n64',
      label: shelf3dRail.n64,
      note: cartridge ? shelf3dRail.inConsole(cartridge.title) : null,
    },
    {
      id: 'board',
      label: shelf3dRail.board,
      note: figures ? figuresLine(figures) : null,
    },
    // A later task adds the "Want list" entry here (via `extraRoomEntries`).
    ...extraRoomEntries,
  ]
  return (
    <nav
      aria-label={shelf3dRail.label}
      className="flex w-[168px] flex-col gap-4"
    >
      <div role="group" aria-labelledby="shelf3d-rail-games">
        <p
          id="shelf3d-rail-games"
          className="mb-1 px-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
        >
          {shelf3dRail.gamesGroup}
        </p>
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          <li>
            <RailButton
              id="all"
              label={shelf3dRail.all}
              current={target === 'all'}
              onPick={pick}
            />
          </li>
          {sections.map((section) => (
            <li key={section.id}>
              <RailButton
                id={section.id}
                label={section.label}
                count={section.count}
                current={target === section.id}
                onPick={pick}
              />
            </li>
          ))}
        </ul>
      </div>
      <div role="group" aria-labelledby="shelf3d-rail-room">
        <p
          id="shelf3d-rail-room"
          className="mb-1 px-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
        >
          {shelf3dRail.roomGroup}
        </p>
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          <li>
            <RailButton
              id="room"
              label={shelf3dRail.wholeRoom}
              current={target == null}
              onPick={pick}
            />
          </li>
          {props.map((entry) => (
            <li key={entry.id}>
              <RailButton
                {...entry}
                current={target === entry.id}
                onPick={pick}
              />
            </li>
          ))}
        </ul>
      </div>
    </nav>
  )
}
