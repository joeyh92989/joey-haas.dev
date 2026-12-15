import { useEffect, useId, useRef, useState } from 'react'
import { adminCopy } from '../content/adminCopy.js'
import { ACTION_ERROR, SESSION_ENDED } from '../content/status.js'
import { apiFetch, errorMessage } from '../lib/api.js'
import {
  colourName,
  fill,
  fitsOk,
  fitsTitle,
  gapBody,
  gapMatchLine,
  gapRead,
  gapTitle,
  judgedOnLine,
  metaLine,
  occasionName,
  overlapSummary,
  overlapTitle,
  pairsLine,
  readSummary,
  topStageLine,
} from '../lib/fitCheck.js'
import { Picture } from './OutfitBoard.jsx'
import OutfitSwatches from './OutfitSwatches.jsx'
import { Input } from './ui/input.jsx'
import {
  btn,
  FIT_ASK,
  FIT_BODY,
  FIT_ALERT,
  FIT_BUSY,
  FIT_CARET,
  FIT_CHIP,
  FIT_CHIP_ROW,
  FIT_CHIPS,
  FIT_DOT,
  FIT_FIELD_ROW,
  FIT_FORM,
  FIT_HEAD,
  FIT_HEAD_BTN,
  FIT_JUDGED,
  FIT_LABEL,
  FIT_MATCH,
  FIT_NAMES,
  FIT_OCC,
  FIT_OCC_NAME,
  FIT_OUTFIT,
  FIT_OWN,
  FIT_OWN_PIC,
  FIT_PROD,
  FIT_PROD_TEXT,
  FIT_PROD_TITLE,
  FIT_RESULT,
  FIT_ROW,
  FIT_ROW_NONE,
  FIT_ROW_OK,
  FIT_ROW_WARN,
  FIT_SKELETON,
  FIT_SKELETON_BAR,
  FIT_SKELETON_THUMB,
  FIT_TAG,
  FIT_TEXT,
  FIT_THUMB,
  FIT_VERDICT,
  GARMENT_STAT,
  PIECE_GROUND,
  RULES_SUMMARY,
  RULES_TITLE,
} from './closetClasses.js'

const copy = adminCopy.closetToday

/** Sample outfits drawn per occasion. */
const SAMPLES = 3

/** The server's cap on a link (URL_MAX in closet_fitcheck_schemas.py). */
const URL_MAX = 2000

/** The colour a chip's dot shows for the chosen colour: the piece's own hex,
 *  else its family's --gc-* ground, else the neutral one. */
function dotLook(piece) {
  if (!piece) return { className: PIECE_GROUND.none }
  if (piece.primary_hex) {
    // The garment's own colour from its tags: data, not a theme color.
    return {
      className: PIECE_GROUND.none,
      style: { backgroundColor: piece.primary_hex },
    }
  }
  const family = PIECE_GROUND[piece.primary_color]
    ? piece.primary_color
    : 'none'
  return { className: PIECE_GROUND[family] }
}

/** One row of the grouped verdict panel: a button that opens its details, or
 *  a static line when there is nothing to open. */
function VerdictRow({ id, tone, title, summary, children }) {
  const bodyId = useId()
  const [open, setOpen] = useState(false)
  const bar =
    tone === 'ok' ? FIT_ROW_OK : tone === 'warn' ? FIT_ROW_WARN : FIT_ROW_NONE
  return (
    <div className={`fit-row ${FIT_ROW} ${bar}`} data-row={id}>
      <h4 className="m-0">
        {children ? (
          <button
            type="button"
            className={FIT_HEAD_BTN}
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => setOpen(!open)}
          >
            <span className={RULES_TITLE}>
              <span className={FIT_CARET} aria-hidden="true">
                {open ? '▾' : '▸'}
              </span>
              <span>{title}</span>
            </span>
            {summary && <span className={RULES_SUMMARY}>{summary}</span>}
          </button>
        ) : (
          <span className={FIT_HEAD}>
            <span className={RULES_TITLE}>
              <span className={FIT_CARET} aria-hidden="true" />
              <span>{title}</span>
            </span>
            {summary && <span className={RULES_SUMMARY}>{summary}</span>}
          </span>
        )}
      </h4>
      {children && open && (
        <div id={bodyId} className={FIT_BODY}>
          {children}
        </div>
      )}
    </div>
  )
}

function FitsBody({ fits }) {
  return fits.map((fit) => {
    const pairs = pairsLine(fit.pairs)
    return (
      <div key={fit.occasion} className={FIT_OCC}>
        <p className={FIT_OCC_NAME}>{occasionName(fit.occasion)}</p>
        {pairs && <p className={FIT_TEXT}>{pairs}</p>}
        {fit.outfits.slice(0, SAMPLES).map((outfit, i) => (
          <div key={i} className={FIT_OUTFIT}>
            <OutfitSwatches garments={outfit.garments} />
            <span className={FIT_NAMES}>
              {outfit.garments.map((g) => g.name).join(', ')}
            </span>
          </div>
        ))}
      </div>
    )
  })
}

function OwnedBody({ pieces }) {
  return pieces.map((piece) => (
    <div key={piece.id} className={FIT_OWN}>
      <Picture piece={piece} size="thumb" className={FIT_OWN_PIC} />
      <span className={FIT_TEXT}>{piece.name}</span>
    </div>
  ))
}

function GapBody({ gap }) {
  return (
    <>
      <p className={FIT_TEXT}>{gapBody(gap)}</p>
      {gap.matches.map((match, i) => {
        const stage = topStageLine(match.top_stage, match.occasion)
        return (
          <div key={i} className={FIT_MATCH}>
            <p className={FIT_TEXT}>{gapMatchLine(match)}</p>
            <span className={FIT_TAG}>
              {match.fills ? copy.gapFillsTag : copy.gapNoFillTag}
            </span>
            {stage && <span className={FIT_NAMES}>{stage}</span>}
          </div>
        )
      })}
      <p className={FIT_NAMES}>{gapRead(gap.plans_read)}</p>
    </>
  )
}

/** "Should I buy this?": the three verdict rows. */
function Verdict({ answer }) {
  const askId = useId()
  const { fits, overlap, gap } = answer
  const names = (list) =>
    [...new Set(list.map((m) => occasionName(m.occasion).toLowerCase()))].join(
      ', ',
    )
  const gapSummary = gap
    ? gap.matches.length > 0
      ? names(
          gap.matches.some((m) => m.fills)
            ? gap.matches.filter((m) => m.fills)
            : gap.matches,
        )
      : gapRead(gap.plans_read)
    : ''
  return (
    <>
      <h3 id={askId} className={FIT_ASK}>
        {copy.question}
      </h3>
      <div role="group" aria-labelledby={askId} className={FIT_VERDICT}>
        <VerdictRow
          id="fits"
          tone={fitsOk(answer) ? 'ok' : null}
          title={fitsTitle(answer)}
          summary={fits
            .map((f) => occasionName(f.occasion).toLowerCase())
            .join(', ')}
        >
          {fits.length > 0 && <FitsBody fits={fits} />}
        </VerdictRow>
        {overlap && (
          <VerdictRow
            id="overlap"
            tone={overlap.warn ? 'warn' : null}
            title={overlapTitle(overlap)}
            summary={
              overlap.key ? overlapSummary(overlap) : copy.overlapNoKeyBody
            }
          >
            {overlap.count > 0 && <OwnedBody pieces={overlap.pieces} />}
          </VerdictRow>
        )}
        {gap && (
          <VerdictRow
            id="gap"
            tone={gap.fills ? 'ok' : null}
            title={gapTitle(gap)}
            summary={gapSummary}
          >
            {gap.matches.length > 0 && <GapBody gap={gap} />}
          </VerdictRow>
        )}
      </div>
    </>
  )
}

function Skeleton({ withHeader }) {
  return (
    <div className={FIT_SKELETON} aria-hidden="true" data-skeleton>
      {withHeader && (
        <div className={FIT_PROD}>
          <span className={FIT_SKELETON_THUMB} />
          <span className={FIT_SKELETON}>
            <span className={`${FIT_SKELETON_BAR} w-3/4`} />
            <span className={`${FIT_SKELETON_BAR} w-1/2`} />
          </span>
        </div>
      )}
      <span className={`${FIT_SKELETON_BAR} w-1/3`} />
      <span className={FIT_SKELETON_BAR} />
      <span className={FIT_SKELETON_BAR} />
      <span className={FIT_SKELETON_BAR} />
    </div>
  )
}

/**
 * The third way into Match this: paste a product link and read whether to
 * buy it (#844). It owns its request (`POST /api/closet/fit-check`), one at a
 * time: while one is in flight the buttons say so with `aria-disabled` and
 * do nothing, and unmounting aborts it. The last good answer is kept apart
 * from the request, so a failed re-check puts it back.
 */
export default function ClosetFitCheck() {
  const alertId = useId()
  const fieldId = useId()
  const colourLabelId = useId()
  const [url, setUrl] = useState('')
  const [answer, setAnswer] = useState(null)
  const [version, setVersion] = useState(0)
  const [pending, setPending] = useState(null)
  const [alert, setAlert] = useState(null)
  const [invalid, setInvalid] = useState(false)
  const busy = useRef(false)
  const abort = useRef(null)

  useEffect(() => () => abort.current?.abort(), [])

  async function run(body) {
    if (busy.current) return
    busy.current = true
    const controller = new AbortController()
    abort.current = controller
    setPending(body)
    setAlert(null)
    setInvalid(false)
    // A failed check of a new link drops the old answer, which was for
    // another link; a failed colour re-check keeps it.
    const fail = (next) => {
      if (body.colour == null) setAnswer(null)
      setAlert(next)
    }
    try {
      const response = await apiFetch('/api/closet/fit-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (response.status === 401 || response.status === 403) {
        fail({ text: SESSION_ENDED })
      } else if (!response.ok) {
        const text = await errorMessage(response)
        if (controller.signal.aborted) return
        fail({ text, retry: response.status === 429 ? body : null })
      } else {
        const result = await response.json()
        if (controller.signal.aborted) return
        if (result.state === 'refused') {
          setAnswer(null)
          setAlert({ text: result.message })
          setInvalid(true)
        } else {
          setAnswer(result)
          setVersion((v) => v + 1)
          if (result.state === 'no_photo') setAlert({ text: result.message })
        }
      }
    } catch {
      if (controller.signal.aborted) return
      fail({ text: ACTION_ERROR })
    } finally {
      busy.current = false
      if (!controller.signal.aborted) setPending(null)
    }
  }

  function onSubmit(event) {
    event.preventDefault()
    const link = url.trim()
    if (!link || busy.current) return
    run({ url: link })
  }

  function pickColour(colour) {
    if (busy.current) return
    if (answer.state === 'read' && colour.external_id === chosenId) return
    run({ url: answer.url, colour: colour.external_id })
  }

  const colours = answer?.colours ?? []
  const chosenId =
    pending?.colour ?? answer?.colour ?? colours[0]?.external_id ?? null
  const chosen = colours.find((c) => c.external_id === chosenId)
  const recheck = pending?.colour != null
  const fresh = Boolean(pending) && !recheck
  const status = pending
    ? recheck
      ? fill(copy.recheck, { color: chosen ? colourName(chosen) : '' })
      : `${copy.checking} ${copy.checkingHint}`
    : answer?.state === 'read' && !alert
      ? readSummary(answer)
      : ''
  const meta = answer && !recheck ? metaLine({ ...answer, colours }) : null
  const judged = answer && !recheck ? judgedOnLine(answer.weather) : null

  return (
    <div className={`fit-check ${FIT_RESULT}`}>
      <form className={FIT_FORM} noValidate onSubmit={onSubmit}>
        <label className={FIT_LABEL} htmlFor={fieldId}>
          {copy.linkLabel}
        </label>
        <div className={FIT_FIELD_ROW}>
          <Input
            id={fieldId}
            type="url"
            inputMode="url"
            autoComplete="off"
            className="tap-phone"
            maxLength={URL_MAX}
            value={url}
            readOnly={Boolean(pending)}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? alertId : undefined}
            onChange={(event) => {
              setUrl(event.target.value)
              setInvalid(false)
            }}
          />
          <button
            type="submit"
            className={`${btn('primary')} ${FIT_BUSY}`}
            aria-disabled={pending ? 'true' : undefined}
          >
            {copy.check}
          </button>
        </div>
      </form>
      <p className="sr-only" role="status">
        {status}
      </p>
      {alert && (
        <p
          id={alertId}
          className={`admin-error static m-0 ${FIT_ALERT}`}
          role="alert"
        >
          <span>{alert.text}</span>
          {alert.retry && (
            <button
              type="button"
              className={`${btn('plain', 'sm')} ${FIT_BUSY}`}
              aria-disabled={pending ? 'true' : undefined}
              onClick={() => {
                if (busy.current) return
                // The alert (and this button) unmount as the retry starts.
                document.getElementById(fieldId)?.focus()
                run(alert.retry)
              }}
            >
              {copy.tryAgain}
            </button>
          )}
        </p>
      )}
      {fresh && <Skeleton withHeader />}
      {answer && !fresh && (
        <div className={FIT_RESULT}>
          {!recheck && (
            <div className={FIT_PROD}>
              <span className={FIT_THUMB}>
                {answer.photo ? (
                  <img
                    src={answer.photo}
                    alt=""
                    className="block h-full w-full object-cover"
                  />
                ) : answer.piece ? (
                  <Picture
                    piece={answer.piece}
                    className="block h-full w-full"
                  />
                ) : (
                  copy.noPhotoThumb
                )}
              </span>
              <div className={FIT_PROD_TEXT}>
                <h3 className={FIT_PROD_TITLE}>{answer.title}</h3>
                {meta && <span className={GARMENT_STAT}>{meta}</span>}
              </div>
            </div>
          )}
          {colours.length > 1 && (
            <div
              className={FIT_CHIPS}
              role="group"
              aria-labelledby={colourLabelId}
            >
              <span className={FIT_LABEL} id={colourLabelId}>
                {copy.colorLabel}
              </span>
              <div className={FIT_CHIP_ROW}>
                {colours.map((colour) => {
                  const pressed = colour.external_id === chosenId
                  const dot =
                    pressed && !recheck
                      ? dotLook(answer.piece)
                      : { className: PIECE_GROUND.none }
                  return (
                    <button
                      key={colour.external_id}
                      type="button"
                      className={FIT_CHIP}
                      aria-pressed={pressed}
                      aria-disabled={pending ? 'true' : undefined}
                      onClick={() => pickColour(colour)}
                    >
                      <span
                        className={`${FIT_DOT} ${dot.className}`}
                        style={dot.style}
                        aria-hidden="true"
                      />
                      {colourName(colour)}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          {judged && <p className={FIT_JUDGED}>{judged}</p>}
          {recheck ? (
            <Skeleton />
          ) : (
            answer.state === 'read' && <Verdict key={version} answer={answer} />
          )}
        </div>
      )}
    </div>
  )
}
