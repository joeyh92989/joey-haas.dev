import { useId, useState } from 'react'
import { adminCopy } from '../content/adminCopy.js'
import { MAX_LOOK_NAME, deleteLook, updateLook } from '../lib/closetLooks.js'
import {
  SWAP_ACTIONS,
  SWAP_BODY,
  SWAP_CANCEL,
  SWAP_TITLE,
} from './adminHomeClasses.js'
import { btn } from './closetClasses.js'
import ConfirmDelete from './ConfirmDelete.jsx'
import LookFields from './LookFields.jsx'
import LookPieces from './LookPieces.jsx'
import Sheet from './Sheet.jsx'

const copy = adminCopy.closetLooks
const sheet = copy.sheet

/**
 * "Edit look": rename it, change its occasion and By bike, or delete it. The
 * pieces are shown, not edited here (the route could take them; a later story
 * can). Delete asks inline: "Delete for good" or "Keep it".
 *
 * @param {object} props
 * @param {boolean} props.open Whether the sheet is showing.
 * @param {object|null} props.look The look, as `GET /api/closet/looks` sends it.
 * @param {() => void} props.onClose Closes the sheet without saving.
 * @param {(result: {look: object, text: string}) => void} props.onChanged
 *   Called after a save, with the look and the line to say.
 * @param {(result: {text: string}) => void} props.onDeleted Called after the
 *   look is deleted (or was already gone).
 */
export default function EditLookSheet({
  open,
  look,
  onClose,
  onChanged,
  onDeleted,
}) {
  const titleId = useId()
  return (
    <Sheet
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      className="swap-sheet"
    >
      {open && look && (
        <EditBody
          titleId={titleId}
          look={look}
          onClose={onClose}
          onChanged={onChanged}
          onDeleted={onDeleted}
        />
      )}
    </Sheet>
  )
}

function EditBody({ titleId, look, onClose, onChanged, onDeleted }) {
  const [value, setValue] = useState({
    name: look.name,
    occasion: look.occasion ?? null,
    bike: look.bike,
  })
  const [nameError, setNameError] = useState(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState(null)
  const name = value.name.trim()
  const changed =
    name !== look.name ||
    value.occasion !== (look.occasion ?? null) ||
    value.bike !== look.bike

  async function save() {
    if (!name) return setNameError(sheet.nameNeeded)
    if (name.length > MAX_LOOK_NAME)
      return setNameError(sheet.nameLong(MAX_LOOK_NAME))
    setNameError(null)
    setWorking(true)
    setError(null)
    const result = await updateLook(look.id, {
      name,
      occasion: value.occasion,
      bike: value.bike,
    })
    if (result.ok && result.look) {
      onChanged({
        look: result.look,
        text:
          name === look.name
            ? copy.updated(name)
            : copy.renamed(look.name, name),
      })
      return
    }
    setError(
      result.status === 404
        ? sheet.gone
        : result.status === 0 || result.status >= 500
          ? sheet.saveFailed
          : sheet.saveRejected(result.detail),
    )
    setWorking(false)
  }

  async function remove() {
    setError(null)
    const result = await deleteLook(look.id)
    if (result.ok || result.missing) {
      onDeleted({ text: copy.deleted(look.name) })
      return
    }
    setError(sheet.deleteFailed)
  }

  return (
    <div className={`sheet-body ${SWAP_BODY}`}>
      <h2 id={titleId} className={SWAP_TITLE}>
        {sheet.editTitle}
      </h2>
      <LookPieces garments={look.garments} />
      <LookFields
        value={value}
        onChange={(next) => {
          setValue(next)
          setNameError(null)
        }}
        nameError={nameError}
      />
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      <div className={`sheet-actions ${SWAP_ACTIONS} flex-wrap gap-2`}>
        <button type="button" className={SWAP_CANCEL} onClick={onClose}>
          {sheet.cancel}
        </button>
        <button
          type="button"
          className={btn('primary')}
          disabled={working || !changed}
          onClick={save}
        >
          {working ? sheet.saving : sheet.saveEditAction}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <ConfirmDelete
          label={sheet.deleteLook}
          className={btn('danger', 'sm')}
          detail={sheet.deleteDetail(look.name)}
          onConfirm={remove}
        />
      </div>
    </div>
  )
}
