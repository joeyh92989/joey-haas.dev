import { useId } from 'react'
import { adminCopy } from '../content/adminCopy.js'
import { btn } from './closetClasses.js'
import { CLOSET_TOAST, CLOSET_TOAST_ACTS } from './closetReviewClasses.js'

/**
 * The undo toast after a closet write: an outcome, Pack all, Unpack all or
 * Mark sold.
 *
 * @param {object} props
 * @param {string} props.words
 * @param {boolean} props.busy
 * @param {() => void} props.onUndo
 * @param {() => void} props.onDismiss
 * @param {import('react').Ref<HTMLButtonElement>} [props.undoRef]
 */
export default function UndoToast({ words, busy, onUndo, onDismiss, undoRef }) {
  const wordsId = useId()
  // Only the words are announced: a status region around the buttons would
  // read "Undo Dismiss" out with every change.
  return (
    <div className={`closet-toast ${CLOSET_TOAST}`}>
      <span id={wordsId} role="status">
        {words}
      </span>
      <span className={`closet-toast-acts ${CLOSET_TOAST_ACTS}`}>
        <button
          ref={undoRef}
          type="button"
          className={btn('plain', 'sm')}
          disabled={busy}
          // Focus lands here after a sale: the words come with it.
          aria-describedby={wordsId}
          onClick={onUndo}
        >
          {adminCopy.closetReview.undo}
        </button>
        <button
          type="button"
          className={btn('ghost', 'sm')}
          onClick={onDismiss}
        >
          {adminCopy.closetReview.dismiss}
        </button>
      </span>
    </div>
  )
}
