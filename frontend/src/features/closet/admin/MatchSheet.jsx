import { useEffect, useId, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ADMIN_KEYS,
  onSessionEnded,
  readQuery,
} from '../../../lib/adminQueries.js'
import { adminCopy } from '../../../content/adminCopy.js'
import ClosetFitCheck from '../../../components/ClosetFitCheck.jsx'
import { Swatch } from '../../../components/OutfitSwatches.jsx'
import Sheet from '../../../components/Sheet.jsx'
import { LOAD_ERROR } from '../../../content/status.js'
import {
  PHOTO_ACCEPT,
  categoryLabel,
  oversizePhoto,
} from '../../../lib/closet.js'
import EmptyState from '../../../components/EmptyState.jsx'
import {
  btn,
  FILE_PICK,
  GARMENT_GRID,
  GARMENT_NAME,
  GARMENT_PHOTO,
  GARMENT_SLOT,
  GARMENT_TILE,
  PRESSED,
  TODAY_ACTS,
  TODAY_PICK,
  TODAY_SHEET_BODY,
} from '../../../components/closetClasses.js'

/** Match this…: a garment from the closet, or a photo of one. */
export function MatchSheet({ open, onClose, onGarment, onPhoto }) {
  const titleId = useId()
  return (
    <Sheet open={open} onClose={onClose} labelledBy={titleId}>
      {open && (
        <MatchBody
          titleId={titleId}
          onClose={onClose}
          onGarment={onGarment}
          onPhoto={onPhoto}
        />
      )}
    </Sheet>
  )
}

function MatchBody({ titleId, onClose, onGarment, onPhoto }) {
  const [mode, setMode] = useState(null)
  const [pickError, setError] = useState(null)
  const queryClient = useQueryClient()
  // A lost session purges the cache; the picker must not read into it again.
  const [ended, setEnded] = useState(false)
  useEffect(
    () => onSessionEnded(queryClient, () => setEnded(true)),
    [queryClient],
  )
  const read = useQuery({
    ...readQuery(ADMIN_KEYS.closetGarments),
    enabled: mode === 'closet' && !ended,
  })
  const garments = read.data
    ? read.data.garments.filter((g) => g.status === 'active' && g.category)
    : null
  const failed = (read.isError && read.data === undefined) || ended
  const error = pickError ?? (failed ? LOAD_ERROR : null)

  function switchMode(next) {
    setError(null)
    setMode(next)
  }

  function pickPhoto(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const oversize = oversizePhoto([file])
    if (oversize) {
      setError(oversize)
      return
    }
    onPhoto(file)
  }

  return (
    <div className={`today-sheet-body ${TODAY_SHEET_BODY}`}>
      <h2 id={titleId}>{adminCopy.closetToday.matchThis}</h2>
      <div className={`today-sheet-modes ${TODAY_ACTS}`}>
        <button
          type="button"
          className={`${btn()} ${PRESSED}`}
          aria-pressed={mode === 'closet'}
          data-autofocus
          onClick={() => switchMode('closet')}
        >
          {adminCopy.closetToday.fromCloset}
        </button>
        <label className={`${btn()} ${FILE_PICK}`}>
          {adminCopy.closetToday.fromPhoto}
          <input
            type="file"
            className="visually-hidden"
            accept={PHOTO_ACCEPT}
            capture="environment"
            onChange={pickPhoto}
          />
        </label>
        <button
          type="button"
          className={`${btn()} ${PRESSED}`}
          aria-pressed={mode === 'link'}
          onClick={() => switchMode('link')}
        >
          {adminCopy.closetToday.fromLink}
        </button>
      </div>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {mode === 'closet' && !garments && !error && (
        <p className="muted" role="status">
          {adminCopy.closetToday.loading}
        </p>
      )}
      {mode === 'closet' && garments?.length === 0 && (
        <EmptyState title={adminCopy.closetNoPieces} />
      )}
      {mode === 'link' && <ClosetFitCheck />}
      {mode === 'closet' && garments?.length > 0 && (
        <ul className={`garment-grid today-picker ${GARMENT_GRID}`}>
          {garments.map((garment) => (
            <li key={garment.id}>
              <button
                type="button"
                className={`garment-tile today-pick ${GARMENT_TILE} ${TODAY_PICK}`}
                onClick={() => onGarment(garment)}
              >
                <span className={`garment-photo ${GARMENT_PHOTO}`}>
                  <Swatch garment={garment} className="today-tile-swatch" />
                  <span className={`garment-slot ${GARMENT_SLOT}`}>
                    {categoryLabel(garment.category)}
                  </span>
                </span>
                <span className={`garment-name ${GARMENT_NAME}`}>
                  {garment.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className={`today-sheet-acts ${TODAY_ACTS}`}>
        <button type="button" className={btn('ghost')} onClick={onClose}>
          {adminCopy.closetToday.cancel}
        </button>
      </div>
    </div>
  )
}
