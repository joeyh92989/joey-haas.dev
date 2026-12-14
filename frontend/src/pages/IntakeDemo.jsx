import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import ConfidenceBadge from '../components/intake/ConfidenceBadge.jsx'
import { intake as copy } from '../content/intake.js'
import { recording } from '../content/intakeDemo.js'
import {
  demoCounts,
  rowMeta,
  rowTitle,
  spineLabel,
  spineSize,
  stageDelays,
} from '../lib/intakeDemo.js'
import { useMediaQuery } from '../lib/useMediaQuery.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import EmptyState from '../components/EmptyState.jsx'
import PageHeader from '../components/PageHeader.jsx'
import {
  INTAKE_DEMO,
  INTAKE_DEMO_LEDE,
  INTAKE_DEMO_ACTIONS,
  INTAKE_DEMO_FINE,
  INTAKE_DEMO_FOOT,
  INTAKE_DEMO_GRID,
  INTAKE_DEMO_META,
  INTAKE_DEMO_NOTE,
  INTAKE_DEMO_OUT,
  INTAKE_DEMO_ROW,
  INTAKE_DEMO_ROWS,
  INTAKE_DEMO_SHELF,
  INTAKE_DEMO_SPINE,
  INTAKE_DEMO_SPINES,
  INTAKE_DEMO_STAGES,
  INTAKE_DEMO_TITLE,
} from '../components/intakeDemoClasses.js'

/** The replay's steps, in order; each names the stage that is lit. */
const STEPS = ['idle', 'read', 'match', 'review', 'add']

/** A stage's state while the replay is at `step`. */
function stageState(stage, step) {
  const at = STEPS.indexOf(step)
  const own = STEPS.indexOf(stage)
  if (at === own) return 'now'
  return at > own ? 'done' : 'waiting'
}

/**
 * The drawn shelf: one spine per title the recording read, as printed.
 * One image to a screen reader, named by the titles on it.
 */
function DrawnShelf({ titles }) {
  const reads = titles.map((row) => row.read)
  return (
    <div
      className={`intake-demo-spines ${INTAKE_DEMO_SPINES}`}
      role="img"
      // The row scrolls sideways on a phone, so the keyboard can reach it.
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a keyboard must be able to scroll this region (axe scrollable-region-focusable)
      tabIndex={0}
      aria-label={copy.shelfLabel(reads)}
    >
      {titles.map((row, index) => {
        const label = spineLabel(row)
        const size = spineSize(label)
        return (
          <span
            key={`${row.read}-${index}`}
            className={`intake-demo-spine ${INTAKE_DEMO_SPINE}`}
            data-tone={index % 2 ? 'soft' : undefined}
            data-size={size}
            // Heights vary so it reads as a shelf, deterministically; a long
            // title takes the full height.
            style={{
              height: size ? '100%' : `${78 + ((index * 37) % 22)}%`,
            }}
          >
            {label}
          </span>
        )
      })}
    </div>
  )
}

/** The four stages, lit as the replay reaches them. */
function StageStrip({ step }) {
  return (
    <ol
      className={`intake-demo-stages ${INTAKE_DEMO_STAGES}`}
      aria-label={copy.stagesLabel}
    >
      {copy.stages(recording.sources).map((stage) => {
        const state = stageState(stage.key, step)
        return (
          <li
            key={stage.key}
            data-state={state}
            aria-current={state === 'now' ? 'step' : undefined}
          >
            <b>{stage.name}</b>
            <span className="visually-hidden">
              {' '}
              ({copy.stageState[state]})
            </span>{' '}
            {stage.line}
          </li>
        )
      })}
    </ol>
  )
}

/** One Check row: the title, what was read, and its confidence. */
function CheckRow({ row }) {
  const meta = rowMeta(row)
  return (
    <li
      className={`intake-demo-row ${INTAKE_DEMO_ROW}`}
      aria-label={`${rowTitle(row)}, ${meta}`}
    >
      <span>
        <span className={`intake-demo-title ${INTAKE_DEMO_TITLE}`}>
          {rowTitle(row)}
        </span>
        <span className={`intake-demo-meta ${INTAKE_DEMO_META}`}>{meta}</span>
      </span>
      <ConfidenceBadge state={row.confidence} />
    </li>
  )
}

/**
 * /shelf/intake, the public intake demo (intake spec, "Public demo"): the
 * recorded run of one real shelf photo, replayed. No request is made, no
 * model is called and nothing is saved; the Add button says so. While the
 * committed recording is still the provisional placeholder, the page says
 * the demo is not recorded and shows nothing it would have to invent.
 */
export default function IntakeDemo() {
  usePageTitle(copy.headTitle)
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [step, setStep] = useState('idle')
  const [note, setNote] = useState(null)
  const readButton = useRef(null)
  const overButton = useRef(null)
  // The control to focus once the step's render lands: the one pressed
  // unmounts (Read this shelf) or swaps out (Start over).
  const focusNext = useRef(null)

  useEffect(() => {
    focusNext.current?.current?.focus()
    focusNext.current = null
  }, [step])

  useEffect(() => {
    if (!recording || (step !== 'read' && step !== 'match')) return undefined
    const delays = stageDelays(recording.stages, { reduced })
    const next = step === 'read' ? 'match' : 'review'
    const timer = setTimeout(() => setStep(next), delays[step])
    return () => clearTimeout(timer)
  }, [step, reduced])

  if (!recording) {
    return (
      <article className={`intake-demo ${INTAKE_DEMO}`}>
        <PageHeader
          title={copy.title}
          lede={copy.lede}
          ledeClassName={`intake-demo-lede ${INTAKE_DEMO_LEDE}`}
        />
        <EmptyState title={copy.notRecorded} />
      </article>
    )
  }

  const counts = demoCounts(recording.titles)
  const shown = step === 'review' || step === 'add'
  // Reduced motion skips the replay and shows the review at once.
  const read = () => {
    setNote(null)
    focusNext.current = overButton
    setStep(reduced ? 'review' : 'read')
  }
  const over = () => {
    setNote(null)
    focusNext.current = readButton
    setStep('idle')
  }
  // The replay's stage, announced through the status note below.
  const stageNote =
    step === 'read' ? copy.reading : step === 'match' ? copy.matching : null

  return (
    <article className={`intake-demo ${INTAKE_DEMO}`}>
      <PageHeader
        title={copy.title}
        lede={copy.lede}
        ledeClassName={`intake-demo-lede ${INTAKE_DEMO_LEDE}`}
      />
      <div className={`intake-demo-grid ${INTAKE_DEMO_GRID}`}>
        <div className={`intake-demo-shelf ${INTAKE_DEMO_SHELF}`}>
          <DrawnShelf titles={recording.titles} />
          <div className={`intake-demo-actions ${INTAKE_DEMO_ACTIONS}`}>
            {step === 'idle' ? (
              <>
                <button
                  ref={readButton}
                  type="button"
                  className="btn primary"
                  onClick={read}
                >
                  {copy.buttons.read}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setNote(copy.searchNote)}
                >
                  {copy.buttons.search}
                </button>
              </>
            ) : (
              <button
                ref={overButton}
                type="button"
                className="btn"
                onClick={over}
              >
                {copy.buttons.over}
              </button>
            )}
          </div>
          <p className={`intake-demo-fine ${INTAKE_DEMO_FINE}`}>
            {copy.rack} <Link to={copy.how.to}>{copy.how.label} →</Link>
          </p>
        </div>
        <div>
          <StageStrip step={step} />
          <div className={`intake-demo-out ${INTAKE_DEMO_OUT}`}>
            {shown ? (
              <ul className={`intake-demo-rows ${INTAKE_DEMO_ROWS}`}>
                {recording.titles.map((row, index) => (
                  <CheckRow key={`${row.read}-${index}`} row={row} />
                ))}
              </ul>
            ) : (
              // The stage line is shown here and announced by the status note.
              <div aria-hidden={stageNote ? 'true' : undefined}>
                <EmptyState title={stageNote ?? copy.empty} />
              </div>
            )}
          </div>
          {shown && (
            <>
              <div className={`intake-demo-foot ${INTAKE_DEMO_FOOT}`}>
                <span>{copy.counts(counts)}</span>
                <button
                  type="button"
                  className="btn primary"
                  disabled={step === 'add' || counts.adds === 0}
                  onClick={() => {
                    setStep('add')
                    setNote(copy.added(counts.adds))
                  }}
                >
                  {copy.buttons.add(counts.adds)}
                </button>
              </div>
              <p className={`intake-demo-fine ${INTAKE_DEMO_FINE}`}>
                {copy.timing(recording.stages, recording.recorded_on)}
              </p>
            </>
          )}
          <p className={`intake-demo-note ${INTAKE_DEMO_NOTE}`} role="status">
            {note ??
              (stageNote && (
                <span className="visually-hidden">{stageNote}</span>
              ))}
          </p>
          <p className={`intake-demo-fine ${INTAKE_DEMO_FINE}`}>{copy.fine}</p>
        </div>
      </div>
    </article>
  )
}
