import { useState } from 'react'
import data from '../content/closet-sandbox.json'
import { CLOSET_SANDBOX as copy } from '../content/closetSandbox.js'
import { spineMeta as spine } from '../content/spineMeta.js'
import { START_DAY, stepTemp, viewDay } from '../lib/sandbox.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { useMediaQuery } from '../lib/useMediaQuery.js'
import PageHeader from '../components/PageHeader.jsx'
import DayControls from '../features/closet-sandbox/DayControls.jsx'
import ResultCard from '../features/closet-sandbox/ResultCard.jsx'
import Wardrobe from '../features/closet-sandbox/Wardrobe.jsx'
import {
  SANDBOX_FINE,
  SANDBOX_GRID,
  SANDBOX_HEADER,
  SANDBOX_LEDE,
  SANDBOX_SIDE,
} from '../features/closet-sandbox/sandboxClasses.js'

const CLAMPS = {
  afternoon_raised: (day) => copy.clamp.afternoonRaised(day.high),
  morning_lowered: (day) => copy.clamp.morningLowered(day.low),
}

/** The line a change announces. */
function announce(day, note) {
  const view = viewDay(data, day)
  return copy.announcement({
    clampNote: note,
    day,
    sentence: view.sentence,
    names: view.outfits[0].map((piece) => piece.name),
  })
}

/**
 * /shelf/closet, the public closet sandbox: set the day and see what the
 * closet's rules picked from an invented wardrobe. Every answer was recorded
 * into one file, so no request is made and nothing is saved.
 */
export default function ClosetSandbox() {
  usePageTitle(`${copy.title} · ${spine.name}`)
  const narrow = useMediaQuery('(max-width: 900px)')
  // `changes` keys the status line, so a line equal to the last is still read.
  const [{ day, note, changes }, setState] = useState({
    day: START_DAY,
    note: '',
    changes: 0,
  })
  const view = viewDay(data, day)

  const change = (next, clampNote = '') =>
    setState({ day: next, note: clampNote, changes: changes + 1 })
  const step = (which, by) => {
    const { day: next, clamp } = stepTemp(data, day, which, by)
    change(next, clamp ? CLAMPS[clamp](next) : '')
  }

  const wardrobeNote = (
    <p className={SANDBOX_FINE}>{copy.wardrobeNote(data.pieces.length)}</p>
  )

  return (
    <article>
      <PageHeader
        title={copy.title}
        lede={copy.lede(data.pieces.length)}
        ledeClassName={SANDBOX_LEDE}
        className={SANDBOX_HEADER}
      />
      <div className={SANDBOX_GRID}>
        <div className={SANDBOX_SIDE}>
          <DayControls
            data={data}
            day={day}
            note={note}
            onStep={step}
            onChange={(patch) => change({ ...day, ...patch })}
          />
          {!narrow && wardrobeNote}
        </div>
        <div className="min-w-0">
          <ResultCard sentence={view.sentence} outfits={view.outfits} />
          <Wardrobe view={view} day={day} constants={data.constants} />
          {narrow && <div className="mt-4">{wardrobeNote}</div>}
        </div>
      </div>
      <p className="visually-hidden" role="status">
        {changes > 0 && <span key={changes}>{announce(day, note)}</span>}
      </p>
    </article>
  )
}
