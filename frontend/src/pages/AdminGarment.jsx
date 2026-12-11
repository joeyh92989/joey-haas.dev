import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { adminCopy } from '../content/adminCopy.js'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import GarmentForm from '../components/GarmentForm.jsx'
import GarmentProductPanel from '../components/GarmentProductPanel.jsx'
import { LOAD_ERROR, SESSION_ENDED, WAKING } from '../content/status.js'
import { apiFetch, errorMessage } from '../lib/api.js'
import { garmentTitle, statLine, washThreshold } from '../lib/closet.js'
import { btn, chipBtn } from '../components/closetClasses.js'
import ConfirmDelete from '../components/ConfirmDelete.jsx'
import {
  hamperLine,
  hasLaundry,
  laundryRefusal,
  setHamper,
} from '../lib/closetLaundry.js'

/**
 * One garment, at /admin/closet/:id: the photo and every field the tagger
 * fills, by hand. Remounted per id by App.jsx, so a form never carries one
 * garment's fields to another's URL.
 */
export default function AdminGarment() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [garment, setGarment] = useState(null)
  const [error, setError] = useState(null)
  const [slow, setSlow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  // Bumped on save, so the form starts again from what the API kept.
  const [version, setVersion] = useState(0)
  // The profile's wears before a wash, for the hint under the toggle. A quiet
  // read: no profile, no hint.
  const [thresholds, setThresholds] = useState(null)

  useEffect(() => {
    let live = true
    apiFetch('/api/closet/profile')
      .then(async (response) => {
        if (live && response.ok)
          setThresholds((await response.json()).wears_before_wash ?? null)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    let live = true
    const timer = setTimeout(() => setSlow(true), 3000)
    apiFetch(`/api/closet/garments/${id}`)
      .then(async (response) => {
        if (!live) return
        if (response.ok) setGarment(await response.json())
        else if (response.status === 404) setError('No garment has this id.')
        else if (response.status === 401 || response.status === 403)
          setError(SESSION_ENDED)
        else setError(LOAD_ERROR)
      })
      .catch(() => live && setError(LOAD_ERROR))
      .finally(() => clearTimeout(timer))
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [id])

  async function save(body) {
    setBusy(true)
    setError(null)
    setSaved(false)
    try {
      const response = await apiFetch(`/api/closet/garments/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) {
        setError(await errorMessage(response))
        return
      }
      setGarment(await response.json())
      setVersion((v) => v + 1)
      setSaved(true)
    } catch {
      setError('The save did not reach the server. Check your connection.')
    } finally {
      setBusy(false)
    }
  }

  /** Needs wash: POST puts the piece in the hamper, DELETE takes it out. */
  async function toggleHamper() {
    setBusy(true)
    setError(null)
    try {
      const response = await setHamper(id, !garment.in_hamper)
      if (!response.ok) {
        setError(await laundryRefusal(response))
        return
      }
      // Only the laundry's two columns move; the form keeps its own edits.
      const next = await response.json()
      setGarment((was) => ({
        ...was,
        in_hamper_since: next.in_hamper_since,
        in_hamper: next.in_hamper,
        wears_since_wash: next.wears_since_wash,
        last_washed_on: next.last_washed_on,
      }))
    } catch {
      setError(adminCopy.closetLaundry.toggleFailed)
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    setBusy(true)
    setError(null)
    try {
      const response = await apiFetch(`/api/closet/garments/${id}`, {
        method: 'DELETE',
      })
      if (!response.ok && response.status !== 404) {
        setError(await errorMessage(response))
        return
      }
      navigate('/admin/closet')
    } catch {
      setError('The delete did not reach the server. Check your connection.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="garment-page">
      <AdminPageHeader
        title={adminCopy.closetGarment.title}
        description={garment ? garmentTitle(garment) : null}
      >
        <Link className={btn('ghost', 'sm')} to="/admin/closet">
          {adminCopy.closetGarment.backToCloset}
        </Link>
      </AdminPageHeader>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {saved && (
        <p className="muted" role="status">
          Saved · {statLine(garment)}
        </p>
      )}
      {garment && (
        <GarmentProductPanel
          garment={garment}
          onPhoto={setGarment}
          onAttached={(next) => {
            setGarment(next)
            setSaved(false)
            // The attach moved brand, colour and size: the form starts again
            // from what the API now holds, or a save would put them back.
            setVersion((v) => v + 1)
          }}
        />
      )}
      {garment && hasLaundry(garment) && (
        <p className="m-0 flex flex-wrap items-center gap-2">
          {garment.in_hamper && !garment.in_hamper_since ? (
            // In the wash only because of its wears: turning it off marks it
            // washed today (no way back), so it asks first.
            <ConfirmDelete
              label={adminCopy.closetLaundry.needsWash}
              pressed
              className={chipBtn}
              confirmLabel={adminCopy.closetLaundry.markWashed}
              keepLabel={adminCopy.closetLaundry.keepInWash}
              detail={adminCopy.closetLaundry.markWashedDetail(
                garment.wears_since_wash,
              )}
              disabled={busy}
              armedClassName={{
                confirm: btn('primary', 'sm'),
                keep: btn('ghost', 'sm'),
              }}
              onConfirm={toggleHamper}
            />
          ) : (
            <button
              type="button"
              className={chipBtn}
              aria-pressed={Boolean(garment.in_hamper)}
              disabled={busy}
              onClick={toggleHamper}
            >
              {adminCopy.closetLaundry.needsWash}
            </button>
          )}
          <span className="muted" role="status">
            {hamperLine(garment)}
          </span>
          {washThreshold(thresholds, garment.category) && (
            <span className="muted">
              {adminCopy.closetLaundry.washAfter(
                washThreshold(thresholds, garment.category),
              )}
            </span>
          )}
        </p>
      )}
      {garment ? (
        <GarmentForm
          key={version}
          garment={garment}
          busy={busy}
          onSave={save}
          onDelete={remove}
        />
      ) : (
        !error && (
          <p className="muted" role="status">
            {slow ? WAKING : 'Loading…'}
          </p>
        )
      )}
    </section>
  )
}
