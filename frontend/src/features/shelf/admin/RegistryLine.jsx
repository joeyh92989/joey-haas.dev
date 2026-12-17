import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { REGISTRY_LINE } from '../../../components/adminPageClasses.js'
import { MUTED, SMALL } from '../../../components/adminDataClasses.js'
import { adminCopy } from '../../../content/adminCopy.js'
import { ACTION_ERROR } from '../../../content/status.js'
import { apiFetch, errorMessage } from '../../../lib/api.js'
import { refreshItems } from '../../../lib/refreshItems.js'

/**
 * What r/NSCollectors says about this copy's edition, under the format field.
 * Switch 2 only: that is where a box can hold a Game-Key Card. A disagreement
 * offers the registry's format in one press; the registry's cart ID is shown,
 * never copied -- a cart ID means "printed on my copy".
 */
export default function RegistryLine({ item, onAdopted }) {
  const queryClient = useQueryClient()
  const [note, setNote] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  // Read again whenever the saved format changes, so an adopt or a save
  // turns a disagreement into "agrees" without a reload.
  // The edition the note picks also depends on the copy's region, cart ID and
  // linked game, so a change to any of them reads the note again.
  const {
    id,
    physical_format: savedFormat,
    format_source: savedSource,
    region,
    cart_id: cartId,
    external_id: externalId,
  } = item

  useEffect(() => {
    let live = true
    apiFetch(`/api/physical/items/${id}/registry`)
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (live) setNote(body)
      })
      .catch(() => {
        if (live) setNote(null)
      })
    return () => {
      live = false
    }
  }, [id, savedFormat, savedSource, region, cartId, externalId])

  async function adopt() {
    setBusy(true)
    setError(null)
    try {
      const response = await apiFetch(`/api/items/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ edition_id: note.edition.id }),
      })
      if (!response.ok) {
        setError(
          await errorMessage(response, {
            conflictFallback: 'Couldn’t adopt that edition.',
          }),
        )
        return
      }
      onAdopted(await response.json())
      await refreshItems(queryClient)
    } catch {
      setError(ACTION_ERROR)
      // The reply may have been lost after the write: read the truth.
      await refreshItems(queryClient)
    } finally {
      setBusy(false)
    }
  }

  if (!note?.note) return null
  return (
    <div className={`registry-line ${REGISTRY_LINE}`}>
      <p className={note.agrees === false ? undefined : MUTED}>{note.note}</p>
      {note.agrees === false && (
        <button type="button" className={SMALL} disabled={busy} onClick={adopt}>
          {adminCopy.item.useRegistryValue}
        </button>
      )}
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
