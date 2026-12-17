import { useId } from 'react'
import { withWash } from './todayLib.js'
import { adminCopy } from '../../../content/adminCopy.js'
import { answerKinds } from '../../../lib/closetFeedback.js'
import {
  chipBtn,
  ROW_ANSWER,
  ROW_ANSWER_BTN,
  ROW_STATUS_LINE,
  ROW_UNDO,
} from '../../../components/closetClasses.js'

/** A piece's five answers: one press each, 44px tall on a phone. */
export function AnswerButtons({ tile, occasion, busy, onAnswer }) {
  return (
    <div
      className={`outfit-row-answers ${ROW_ANSWER}`}
      role="group"
      aria-label={adminCopy.closetToday.answers.groupLabel(tile.name)}
    >
      {withWash(answerKinds(occasion)).map(({ kind, label }) => (
        <button
          key={kind}
          type="button"
          className={`${chipBtn} ${ROW_ANSWER_BTN}`}
          data-answer={kind}
          aria-label={`${label}, ${tile.name}`}
          disabled={busy}
          onClick={() => onAnswer(tile, kind)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

/** What the last answer did, with Undo while the row can still be deleted. */
export function AnswerStatus({ last, busy, onUndo }) {
  const copy = adminCopy.closetToday.answers
  const textId = useId()
  // The card's own status region announces the text; this line is the sight
  // of it, and Undo is described by it.
  return (
    <p
      className={`outfit-row-answer-status ${ROW_STATUS_LINE}`}
      tabIndex={-1}
      data-answer-status
    >
      <span id={textId}>{last.text}</span>{' '}
      {(last.feedbackId || last.hamper) && (
        <button
          type="button"
          className={`link-button ${ROW_UNDO}`}
          data-undo
          aria-describedby={textId}
          disabled={busy}
          onClick={onUndo}
        >
          {copy.undo}
        </button>
      )}
    </p>
  )
}
