import { WALL_STATUS } from '../../../components/comicClasses.js'
import { LINK_BTN } from '../../../components/adminDataClasses.js'
import { volume as COPY } from '../../../content/adminVolume.js'

/** One line under a thing the owner changed: what happened, and Undo. */
export default function VolumeStatusLine({ line, area, error }) {
  return (
    <p className={`wall-status ${WALL_STATUS}`} role="status">
      {error?.area === area ? (
        <span className="admin-error" role="alert">
          {error.text}
        </span>
      ) : line?.area === area ? (
        <>
          {line.text}
          {line.undo && (
            <>
              {' '}
              <button type="button" className={LINK_BTN} onClick={line.undo}>
                {COPY.status.undo}
              </button>
            </>
          )}
        </>
      ) : null}
    </p>
  )
}
