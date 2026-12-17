import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ADMIN_KEYS } from '../lib/adminQueries.js'
import { useLocation, useNavigate, useParams } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import CheckStep from '../components/intake/CheckStep.jsx'
import DetailsStep from '../components/intake/DetailsStep.jsx'
import DoneStep from '../components/intake/DoneStep.jsx'
import ShootStep from '../components/intake/ShootStep.jsx'
import SittingStepper from '../components/intake/SittingStepper.jsx'
import { adminCopy } from '../content/adminCopy.js'
import { LOAD_ERROR } from '../content/status.js'
import { apiFetch, errorMessage } from '../lib/api.js'
import { refreshGarments } from '../lib/closetLaundry.js'
import { refreshItems } from '../lib/refreshItems.js'
import { useReadNext } from '../lib/useReadNext.js'
import {
  addPath,
  areaOfPath,
  localToday,
  WRITTEN_STATES,
} from '../lib/intake.js'

/** A sitting's steps: Details only when one of its kinds has one. */
function stepsFor(sitting, kinds) {
  const present = sitting.kind
    ? kinds.filter((kind) => kind.key === sitting.kind)
    : kinds.filter((kind) => kind.area === sitting.area)
  return present.some((kind) => kind.has_details)
    ? ['shoot', 'check', 'details', 'done']
    : ['shoot', 'check', 'done']
}

/**
 * The sitting page, remounted per sitting: Shoot the next box navigates to
 * a new `:sittingId` on the same route element, and React would otherwise
 * keep the last sitting's commit answer, refusals and focus flag, so the
 * new sitting would open headed "<old label> is in".
 */
export default function KeyedAdminSitting() {
  const { sittingId } = useParams()
  return <AdminSitting key={sittingId} />
}

/**
 * One sitting (`/admin/collection/add/:sittingId`, and the Closet's): the
 * stepper, then Shoot, Check, Details (kinds that have one) and Done. The
 * step is saved on the sitting, so it reopens where it was left, on any
 * device (AC 3); moving a step moves focus to its heading. Photos are read
 * while the page is open, whichever step shows, and one polite live region
 * announces each read ("Photo 3 read, 11 titles").
 */
function AdminSitting() {
  const { sittingId } = useParams()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const area = areaOfPath(pathname)
  const [sitting, setSitting] = useState(null)
  const [kinds, setKinds] = useState(null)
  const [budget, setBudget] = useState(null)
  const [failed, setFailed] = useState(null)
  const [step, setStep] = useState(null)
  const [answer, setAnswer] = useState(null)
  const [committing, setCommitting] = useState(false)
  const [commitError, setCommitError] = useState(null)
  const [refusals, setRefusals] = useState({})
  const [starting, setStarting] = useState(false)
  const headingRef = useRef(null)
  const moved = useRef(false)
  // The reader lives here, not in Shoot, so it keeps reading during Check.
  const reader = useReadNext({ sitting, budget, onChange: setSitting })

  useEffect(() => {
    let live = true
    Promise.all([
      apiFetch(`/api/intake/sittings/${sittingId}`),
      apiFetch('/api/intake/kinds'),
      apiFetch('/api/intake/budget'),
    ])
      .then(async ([sittingAnswer, kindsAnswer, budgetAnswer]) => {
        if (!sittingAnswer.ok) {
          const words =
            sittingAnswer.status === 404
              ? 'This batch is gone: added or discarded, perhaps on another device.'
              : LOAD_ERROR
          if (live) setFailed(words)
          return
        }
        if (!kindsAnswer.ok) throw new Error('kinds')
        const [loaded, allKinds] = await Promise.all([
          sittingAnswer.json(),
          kindsAnswer.json(),
        ])
        const loadedBudget = budgetAnswer.ok ? await budgetAnswer.json() : null
        if (!live) return
        const steps = stepsFor(loaded, allKinds)
        setSitting(loaded)
        setKinds(allKinds)
        setBudget(loadedBudget)
        setStep(steps.includes(loaded.step) ? loaded.step : 'shoot')
      })
      .catch(() => {
        if (live) setFailed(LOAD_ERROR)
      })
    return () => {
      live = false
    }
  }, [sittingId])

  useEffect(() => {
    // Not on the first paint: the shell's route focus has that.
    if (!moved.current) return
    headingRef.current?.focus()
  }, [step])

  function goTo(next) {
    moved.current = true
    setStep(next)
    if (next === 'done') return
    // Best effort: the step is a convenience for the next device.
    apiFetch(`/api/intake/sittings/${sittingId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ step: next }),
    }).catch(() => {})
  }

  /** The owner saved this entry again: that answers its commit refusal. */
  function clearRefusal(entry) {
    setRefusals((old) => {
      if (!(entry.id in old)) return old
      const rest = { ...old }
      delete rest[entry.id]
      return rest
    })
  }

  function replaceEntry(entry) {
    setSitting((old) => ({
      ...old,
      entries: old.entries.map((e) => (e.id === entry.id ? entry : e)),
    }))
    void queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.intakeCounts })
  }

  /** Clothes · Check removed a piece: its entry, and its photo with it. */
  function removeEntry(entryId) {
    setSitting((old) => {
      const photoId = old.entries.find((e) => e.id === entryId)?.photo_id
      return {
        ...old,
        photos: old.photos.filter((photo) => photo.id !== photoId),
        entries: old.entries.filter((e) => e.id !== entryId),
      }
    })
  }

  function removePhoto(photoId) {
    reader.forget(photoId)
    setSitting((old) => ({
      ...old,
      photos: old.photos.filter((photo) => photo.id !== photoId),
      entries: old.entries.filter((entry) => entry.photo_id !== photoId),
    }))
    void queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.intakeCounts })
  }

  async function commit() {
    setCommitting(true)
    setCommitError(null)
    setRefusals({})
    try {
      const response = await apiFetch(
        `/api/intake/sittings/${sittingId}/commit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ today: localToday() }),
        },
      )
      if (response.status === 422) {
        const body = await response.json()
        if (Array.isArray(body.refused)) {
          const byEntry = {}
          for (const refusal of body.refused) {
            byEntry[refusal.entry_id] = {
              ...byEntry[refusal.entry_id],
              [refusal.field ?? '']: refusal.message,
            }
          }
          setRefusals(byEntry)
          setCommitError(body.detail ?? 'Some rows need fixing first')
          return
        }
        setCommitError(
          typeof body.detail === 'string' ? body.detail : 'Refused',
        )
        return
      }
      if (!response.ok) {
        setCommitError(await errorMessage(response, { ownConflicts: true }))
        return
      }
      setAnswer(await response.json())
      void queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.intakeCounts })
      // A closet sitting writes garments: the cached list is read again.
      if (area === 'closet') await refreshGarments(queryClient)
      // Any other sitting writes shelf items (a comic sitting, its titles).
      else await refreshItems(queryClient)
      goTo('done')
    } catch {
      setCommitError('The server did not answer; try again.')
      // The reply may have been lost after the commit landed: read again.
      if (area === 'closet') await refreshGarments(queryClient)
      else await refreshItems(queryClient)
    } finally {
      setCommitting(false)
    }
  }

  async function nextBox() {
    setStarting(true)
    try {
      const response = await apiFetch('/api/intake/sittings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ area: sitting.area, kind: sitting.kind }),
      })
      if (!response.ok) {
        setCommitError(await errorMessage(response, { ownConflicts: true }))
        return
      }
      const created = await response.json()
      navigate(`${addPath(area)}/${created.id}`)
    } catch {
      setCommitError('The server did not answer; try again.')
    } finally {
      setStarting(false)
    }
  }

  const kind = sitting && kinds?.find((k) => k.key === sitting.kind)
  const title = sitting?.label || 'Batch'
  const steps = sitting && kinds ? stepsFor(sitting, kinds) : []
  const writable = sitting
    ? sitting.entries.filter((e) => WRITTEN_STATES.includes(e.state)).length
    : 0
  const target = area === 'closet' ? 'the closet' : 'the shelf'
  const commitAlert = commitError && (
    <p className="admin-error" role="alert">
      {commitError}
    </p>
  )

  return (
    <>
      <AdminPageHeader
        title={answer ? adminCopy.sitting.added(area) : title}
        description={
          sitting
            ? `${kind?.label ?? (area === 'closet' ? 'Closet' : 'Mixed shelf')} batch`
            : null
        }
      />
      {failed && (
        <p className="admin-error" role="alert">
          {failed}
        </p>
      )}
      {!sitting && !failed && (
        <p className="muted" role="status">
          {adminCopy.sitting.loading}
        </p>
      )}
      {sitting && step && (
        <>
          <SittingStepper steps={steps} current={step} />
          {step === 'shoot' && (
            <ShootStep
              sitting={sitting}
              onChange={setSitting}
              budget={budget}
              reader={reader}
              kinds={kinds}
              onNext={() => goTo('check')}
              onEntry={replaceEntry}
              onPhotoRemoved={removePhoto}
              headingRef={headingRef}
            />
          )}
          {step === 'check' && (
            <CheckStep
              sitting={sitting}
              onEntry={replaceEntry}
              headingRef={headingRef}
              kinds={kinds}
              onRemoved={removeEntry}
              refusals={refusals}
              onEntryEdited={clearRefusal}
              onBack={() => goTo('shoot')}
              nextBusy={committing}
              onNext={
                steps.includes('details') ? () => goTo('details') : commit
              }
              next={
                steps.includes('details') ? (
                  <>
                    {adminCopy.sitting.details}{' '}
                    <span aria-hidden="true">→</span>
                  </>
                ) : (
                  `Add ${writable} to ${target}`
                )
              }
              footer={commitAlert}
            />
          )}
          {step === 'details' && (
            <>
              {commitAlert}
              <DetailsStep
                sitting={sitting}
                kinds={kinds}
                onEntry={replaceEntry}
                refusals={refusals}
                onCommit={commit}
                onLater={() => navigate(addPath(area))}
                onBack={() => goTo('check')}
                committing={committing}
                target={target}
                headingRef={headingRef}
              />
            </>
          )}
          {step === 'done' && answer && (
            <>
              {commitAlert}
              <DoneStep
                answer={answer}
                sitting={sitting}
                onNextBox={nextBox}
                startingNext={starting}
                headingRef={headingRef}
              />
            </>
          )}
          <p role="status" className="visually-hidden">
            {reader.announcement}
          </p>
        </>
      )}
    </>
  )
}
