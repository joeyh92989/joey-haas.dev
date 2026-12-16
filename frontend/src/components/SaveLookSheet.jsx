import { useId, useState } from 'react'
import { adminCopy } from '../content/adminCopy.js'
import {
  MAX_LOOK_NAME,
  createLook,
  defaultName,
  lookGarments,
  saveBlock,
} from '../lib/closetLooks.js'
import {
  SWAP_ACTIONS,
  SWAP_BODY,
  SWAP_CANCEL,
  SWAP_TITLE,
} from './adminHomeClasses.js'
import { btn } from './closetClasses.js'
import LookFields from './LookFields.jsx'
import LookPieces from './LookPieces.jsx'
import Sheet from './Sheet.jsx'

const copy = adminCopy.closetLooks.sheet

/**
 * "Save this look": the outfit on screen, a name, an optional occasion and By
 * bike. Opened from Today and from a Week day; it saves the pieces it is
 * given, never a re-read, so what is on screen is what is kept.
 *
 * @param {object} props
 * @param {boolean} props.open Whether the sheet is showing.
 * @param {{slot: string, id: string, name: string, transient?: boolean}[]} props.tiles
 *   The outfit's pieces: today's lead, a day's lead, or what was worn.
 * @param {{occasion: string, bike: boolean}} props.entry The day's occasion
 *   and bike, which the form starts from.
 * @param {number} [props.missing] Pieces a worn day names that the closet no
 *   longer holds; the sheet says the look keeps only the rest.
 * @param {() => void} props.onClose Closes the sheet without saving.
 * @param {(look: object) => void} props.onSaved Called with the saved look.
 */
export default function SaveLookSheet({
  open,
  tiles,
  entry,
  missing = 0,
  onClose,
  onSaved,
}) {
  const titleId = useId()
  return (
    <Sheet
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      className="swap-sheet"
    >
      {open && (
        <SaveBody
          titleId={titleId}
          tiles={tiles}
          entry={entry}
          missing={missing}
          onClose={onClose}
          onSaved={onSaved}
        />
      )}
    </Sheet>
  )
}

function SaveBody({ titleId, tiles, entry, missing, onClose, onSaved }) {
  const [value, setValue] = useState(() => ({
    name: defaultName(entry),
    occasion: entry.occasion ?? null,
    bike: Boolean(entry.bike),
  }))
  const [nameError, setNameError] = useState(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState(null)
  const block = saveBlock(tiles)

  async function save() {
    const name = value.name.trim()
    if (!name) return setNameError(copy.nameNeeded)
    if (name.length > MAX_LOOK_NAME)
      return setNameError(copy.nameLong(MAX_LOOK_NAME))
    setNameError(null)
    setWorking(true)
    setError(null)
    const result = await createLook({
      name,
      occasion: value.occasion,
      bike: value.bike,
      garments: lookGarments(tiles),
    })
    if (result.ok && result.look) {
      onSaved(result.look)
      return
    }
    setError(
      result.status === 0 || result.status >= 500
        ? copy.saveFailed
        : copy.saveRejected(result.detail),
    )
    setWorking(false)
  }

  return (
    <div className={`sheet-body ${SWAP_BODY}`}>
      <h2 id={titleId} className={SWAP_TITLE}>
        {copy.saveTitle}
      </h2>
      <LookPieces garments={tiles} />
      <LookFields
        value={value}
        onChange={(next) => {
          setValue(next)
          setNameError(null)
        }}
        nameError={nameError}
      />
      <p className="muted m-0 font-mono text-xs">{copy.keeps(tiles.length)}</p>
      {missing > 0 && (
        <p className="muted m-0 text-sm">{copy.wornMissing(missing)}</p>
      )}
      {block && <p className="m-0 text-sm">{block}</p>}
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      <div className={`sheet-actions ${SWAP_ACTIONS} flex-wrap gap-2`}>
        <button type="button" className={SWAP_CANCEL} onClick={onClose}>
          {copy.cancel}
        </button>
        <button
          type="button"
          className={btn('primary')}
          disabled={working || Boolean(block)}
          onClick={save}
        >
          {working ? copy.saving : error ? copy.retry : copy.saveAction}
        </button>
      </div>
    </div>
  )
}
