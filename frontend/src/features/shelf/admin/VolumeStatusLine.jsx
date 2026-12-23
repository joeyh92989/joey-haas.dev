import { useEffect, useRef } from 'react'
import { WALL_STATUS } from '../../../components/comicClasses.js'
import { LINK_BTN } from '../../../components/adminDataClasses.js'
import { volume as COPY } from '../../../content/adminVolume.js'

/**
 * One line under a thing the owner changed: what happened, Undo, and "Read
 * earlier" when the change saved a read date. A failed write shows beside the
 * line, which keeps its buttons for another try.
 */
export default function VolumeStatusLine({ line, area, error, busy = false }) {
  const undoRef = useRef(null)
  const focused = useRef(null)

  // Once per line that asks for it, when Undo can take focus again.
  useEffect(() => {
    if (busy || !line?.focusUndo || focused.current === line) return
    if (line.area !== area) return
    focused.current = line
    undoRef.current?.focus()
  })

  return (
    <p className={`wall-status ${WALL_STATUS}`} role="status">
      {error?.area === area && (
        <span className="admin-error" role="alert">
          {error.text}{' '}
        </span>
      )}
      {line?.area === area && (
        <>
          {line.text}
          {line.undo && (
            <>
              {' '}
              <button
                type="button"
                ref={undoRef}
                className={LINK_BTN}
                disabled={busy}
                onClick={line.undo}
              >
                {COPY.status.undo}
              </button>
            </>
          )}
          {line.earlier && (
            <>
              {' '}
              <button
                type="button"
                className={LINK_BTN}
                disabled={busy}
                onClick={line.earlier}
              >
                {COPY.status.readEarlier}
              </button>
            </>
          )}
        </>
      )}
    </p>
  )
}
