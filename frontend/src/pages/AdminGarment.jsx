import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { adminCopy } from '../content/adminCopy.js'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import GarmentForm from '../components/GarmentForm.jsx'
import GarmentProductPanel from '../components/GarmentProductPanel.jsx'
import ListingDraftSheet from '../components/ListingDraftSheet.jsx'
import MarkSoldForm from '../components/MarkSoldForm.jsx'
import SaleCard from '../components/SaleCard.jsx'
import UndoToast from '../components/UndoToast.jsx'
import {
  ACTION_ERROR,
  LOAD_ERROR,
  SESSION_ENDED,
  WAKING,
} from '../content/status.js'
import { saleKey, soldWords } from '../lib/closetSold.js'
import { ADMIN_KEYS, onSessionEnded, readQuery } from '../lib/adminQueries.js'
import { apiFetch, errorMessage } from '../lib/api.js'
import {
  garmentTitle,
  originalImage,
  previewImageUrl,
  statLine,
  washThreshold,
} from '../lib/closet.js'
import { btn, chipBtn } from '../components/closetClasses.js'
import ConfirmDelete from '../components/ConfirmDelete.jsx'
import {
  canSwitchCutout,
  cutoutLine,
  cutoutState,
  hasCutoutPreview,
  setCutout,
} from '../lib/closetCutout.js'
import {
  hamperLine,
  hasLaundry,
  laundryRefusal,
  refreshGarments,
  setHamper,
} from '../lib/closetLaundry.js'

/** A refused sale or undo in the route's words, as Review words them. */
function refusal(response) {
  return errorMessage(response, {
    conflictFallback: 'That changed elsewhere. Reload the page.',
  })
}

/**
 * One garment, at /admin/closet/:id: the photo and every field the tagger
 * fills, by hand. Remounted per id by App.jsx, so a form never carries one
 * garment's fields to another's URL.
 */
export default function AdminGarment() {
  const { id } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  // The piece, out of the shared closet list: it carries every field this
  // page uses (the detail route answers with the same model).
  // A lost session purges the cache; the page must not read again into it.
  const [ended, setEnded] = useState(false)
  useEffect(
    () => onSessionEnded(queryClient, () => setEnded(true)),
    [queryClient],
  )
  const listed = useQuery({
    ...readQuery(ADMIN_KEYS.closetGarments),
    enabled: !ended,
    select: useCallback(
      (body) => body.garments.find((g) => g.id === id) ?? null,
      [id],
    ),
  })
  // What a write answered with. It shows over the list's copy, so the form
  // keeps the piece as saved, and a delete keeps the page whole while the
  // list is re-read without the piece.
  const [override, setOverride] = useState(null)
  const garment = override ?? listed.data ?? null
  const setGarment = (next) =>
    setOverride((was) =>
      typeof next === 'function' ? next(was ?? listed.data ?? null) : next,
    )
  const [error, setError] = useState(null)
  const [slow, setSlow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  // Bumped on save, so the form starts again from what the API kept.
  const [version, setVersion] = useState(0)
  // The profile: its wears before a wash, for the hint under the toggle, and
  // its sizes, for the listing draft. A quiet read: no profile, no hint, and
  // the draft says the sizes couldn't be read.
  const [profile, setProfile] = useState({ status: 'loading', body: null })
  const thresholds = profile.body?.wears_before_wash ?? null
  const [drafting, setDrafting] = useState(false)
  // Mark sold (#1343): the price field is open, then the toast with its undo,
  // and the words of either that the field can't hold.
  const [pricing, setPricing] = useState(false)
  const [sale, setSale] = useState(null)
  const [saleError, setSaleError] = useState(null)
  // 'open' is Mark sold, 'undo' the toast's button, 'status' the form's
  // select, which is also where focus goes when the other two have gone.
  const [focusAsk, setFocusAsk] = useState({ count: 0, target: null })
  const openRef = useRef(null)
  const undoRef = useRef(null)
  // Where focus goes when the draft closes; empty is its opening button.
  const draftReturn = useRef(null)
  const { hash } = useLocation()
  const paidAsked = useRef(hash === '#price-paid')
  // The off/rejected preview: keyed by its URL, so a new image or state asks
  // again. `loaded` or `failed` (no stored bytes: a 404).
  const [previewState, setPreviewState] = useState({ url: null, result: null })

  useEffect(() => {
    let live = true
    apiFetch('/api/closet/profile')
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const body = await response.json()
        if (live) setProfile({ status: 'ready', body })
      })
      .catch(() => {
        if (live) setProfile({ status: 'failed', body: null })
      })
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    if (!listed.isPending || ended) return undefined
    const timer = setTimeout(() => setSlow(true), 3000)
    return () => clearTimeout(timer)
  }, [listed.isPending, ended])

  // Arriving from "Add what you paid": the field, once there is a form.
  const loaded = Boolean(garment)
  useEffect(() => {
    if (!loaded || !paidAsked.current) return
    paidAsked.current = false
    const field = document.getElementById('price-paid')
    field?.scrollIntoView?.({ block: 'center' })
    field?.focus({ preventScroll: true })
  }, [loaded])

  useEffect(() => {
    if (!focusAsk.count) return
    const button = { open: openRef, undo: undoRef }[focusAsk.target]?.current
    ;(button ?? document.getElementById('garment-status'))?.focus()
  }, [focusAsk])

  // A failed read, or a list without this id, in the page's words.
  let loadError = null
  if (ended) {
    loadError = SESSION_ENDED
  } else if (listed.isError && listed.data === undefined) {
    const status = listed.error?.status
    loadError = status === 401 || status === 403 ? SESSION_ENDED : LOAD_ERROR
  } else if (listed.data === null && !override) {
    loadError = 'No garment has this id.'
  }
  const shownError = error ?? loadError
  const previewUrl =
    garment && hasCutoutPreview(garment) ? previewImageUrl(garment) : null
  const previewResult =
    previewUrl && previewState.url === previewUrl ? previewState.result : null

  async function save(body) {
    setBusy(true)
    setError(null)
    setSaved(false)
    setSaleError(null)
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
      const next = await response.json()
      // A new status makes the sale's toast and an open price field wrong.
      if (next.status !== garment.status) {
        setSale(null)
        setPricing(false)
      }
      setGarment(next)
      setVersion((v) => v + 1)
      setSaved(true)
      await Promise.all([refreshGarments(queryClient), rereadSale()])
    } catch {
      setError('The save did not reach the server. Check your connection.')
    } finally {
      setBusy(false)
    }
  }

  function focusOn(target) {
    setFocusAsk(({ count }) => ({ count: count + 1, target }))
  }

  /** What a sale or its undo moved, in the shared list and in this page's own
   *  copy, so neither shows the old status while the list is read again. */
  function moveTo(status) {
    const patch = (g) => ({ ...g, status, back_on: null })
    queryClient.setQueryData(ADMIN_KEYS.closetGarments, (body) =>
      body?.garments
        ? {
            ...body,
            garments: body.garments.map((g) => (g.id === id ? patch(g) : g)),
          }
        : body,
    )
    setOverride((was) => was && patch(was))
    refreshGarments(queryClient)
  }

  /** The Sale card's read, if the card is up. */
  function rereadSale() {
    return queryClient.invalidateQueries({ queryKey: saleKey(id) })
  }

  /** The piece as the server now holds it, or null when that read failed. */
  async function reread() {
    const result = await listed.refetch()
    if (result.isError) return null
    setOverride(null)
    await rereadSale()
    return result.data
  }

  /** A price save that found no sale; true only when the card is going. */
  async function saleMissing() {
    const now = await reread()
    if (!now) return false
    const gone = queryClient.getQueryState(saleKey(id))?.error?.status === 404
    // Still here (the sale reread failed, or found one): nothing was saved.
    if (now.status === 'gone' && !gone) return false
    // The card and its field are going: focus moves to Status.
    focusOn('status')
    return true
  }

  /** Marks the piece sold; resolves to the words the price field shows. */
  async function markSold(price) {
    setBusy(true)
    setError(null)
    setSaved(false)
    setSaleError(null)
    try {
      const response = await apiFetch(`/api/closet/garments/${id}/sold`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body:
          price === null ? undefined : JSON.stringify({ sold_price: price }),
      })
      if (response.status === 401 || response.status === 403)
        return SESSION_ENDED
      if (!response.ok) {
        const message = await refusal(response)
        if (response.status === 409) {
          const now = await reread()
          // The line has gone, and the field with it: the words stay.
          if (now && now.status !== 'listed') {
            setPricing(false)
            setSaleError(message)
            focusOn('status')
          }
        }
        return message
      }
      const answer = await response.json()
      setPricing(false)
      setSale({
        words: soldWords(garmentTitle(garment), price, answer),
        token: answer.undo,
      })
      moveTo('gone')
      focusOn('undo')
      return null
    } catch {
      return ACTION_ERROR
    } finally {
      setBusy(false)
    }
  }

  async function undoSale() {
    setBusy(true)
    setError(null)
    setSaved(false)
    setSaleError(null)
    try {
      const response = await apiFetch('/api/closet/undo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: sale.token }),
      })
      if (response.status === 401 || response.status === 403) {
        setSaleError(SESSION_ENDED)
        focusOn('undo')
        return
      }
      if (!response.ok) {
        const message = await refusal(response)
        if (response.status === 409) {
          setSale(null)
          await reread()
          focusOn('open')
        } else {
          focusOn('undo')
        }
        setSaleError(message)
        return
      }
      const { ids, skipped } = await response.json()
      setSale(null)
      // A piece deleted elsewhere is in neither `ids` nor `skipped`.
      if (skipped > 0 || !ids.includes(id)) {
        await reread()
        setSaleError(adminCopy.closetSold.notUndone)
      } else {
        moveTo('listed')
      }
      focusOn('open')
    } catch {
      setSaleError(ACTION_ERROR)
      focusOn('undo')
    } finally {
      setBusy(false)
    }
  }

  function cancelPrice() {
    setPricing(false)
    focusOn('open')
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
      await refreshGarments(queryClient)
    } catch {
      setError(adminCopy.closetLaundry.toggleFailed)
    } finally {
      setBusy(false)
    }
  }

  /** Cutout: on shows the background-removed picture in tiles and boards. */
  async function toggleCutout() {
    setBusy(true)
    setError(null)
    try {
      const response = await setCutout(id, cutoutState(garment) !== 'ready')
      if (!response.ok) {
        setError(await errorMessage(response))
        return
      }
      const { cutout_state: next } = await response.json()
      // The shared list moves first, so the closet and the boards agree at
      // once; the re-read then brings the new image URL (`variant=cutout`).
      // Turning it off drops the variant here; turning it on waits for the
      // re-read, which holds the server's own URL.
      const patch = (g) => ({
        ...g,
        cutout_state: next,
        ...(next === 'ready' ? {} : { image: originalImage(g.image) }),
      })
      queryClient.setQueryData(ADMIN_KEYS.closetGarments, (body) =>
        body?.garments
          ? {
              ...body,
              garments: body.garments.map((g) => (g.id === id ? patch(g) : g)),
            }
          : body,
      )
      setGarment((was) => patch(was))
      try {
        await refreshGarments(queryClient)
        // The list now holds the new image URL; show it over the older copy.
        setOverride(null)
      } catch {
        setError(adminCopy.closetCutout.rereadFailed)
      }
    } catch {
      setError(adminCopy.closetCutout.failed)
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
      // Pin the page on this piece while the list is re-read without it.
      setGarment(garment)
      await refreshGarments(queryClient)
      navigate('/admin/closet')
    } catch {
      setError('The delete did not reach the server. Check your connection.')
    } finally {
      setBusy(false)
    }
  }

  function openDraft() {
    draftReturn.current = null
    setDrafting(true)
  }

  /** "Add what you paid": the draft closes onto the field. */
  function toPaidField() {
    draftReturn.current = document.getElementById('price-paid')
    setDrafting(false)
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
      {shownError && (
        <p className="admin-error" role="alert">
          {shownError}
        </p>
      )}
      {saved && (
        <p className="muted" role="status">
          Saved · {statLine(garment)}
        </p>
      )}
      {saleError && (
        <p className="admin-error" role="alert">
          {saleError}
        </p>
      )}
      {/* Only while it is true: a re-read can bring another status. */}
      {sale && garment?.status === 'gone' && (
        <UndoToast
          words={sale.words}
          busy={busy}
          undoRef={undoRef}
          onUndo={undoSale}
          onDismiss={() => {
            setSale(null)
            focusOn('status')
          }}
        />
      )}
      {!ended && garment?.status === 'gone' && (
        <SaleCard
          key={garment.id}
          garment={{ ...garment, name: garmentTitle(garment) }}
          busy={busy}
          // The toast's words would name the old price, and an error of the
          // sale or its undo is out of date.
          onSaved={() => {
            setSale(null)
            setSaleError(null)
          }}
          onMissing={saleMissing}
        />
      )}
      {garment?.status === 'listed' && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="kicker">{adminCopy.closetReview.listedForSale}</span>
          {pricing ? (
            <MarkSoldForm
              name={garmentTitle(garment)}
              busy={busy}
              onSubmit={markSold}
              onCancel={cancelPrice}
            />
          ) : (
            <>
              <button
                type="button"
                className={btn('plain', 'sm')}
                onClick={openDraft}
              >
                {adminCopy.closetListing.open}
              </button>
              <button
                ref={openRef}
                type="button"
                className={btn('plain', 'sm')}
                disabled={busy}
                onClick={() => {
                  setSaleError(null)
                  setPricing(true)
                }}
              >
                {adminCopy.closetReview.markSold}
              </button>
            </>
          )}
        </div>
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
      {garment && (
        <p className="m-0 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={chipBtn}
            aria-pressed={cutoutState(garment) === 'ready'}
            disabled={
              busy ||
              !canSwitchCutout(garment) ||
              (cutoutState(garment) === 'rejected' &&
                previewResult === 'failed')
            }
            aria-describedby="cutout-line"
            onClick={toggleCutout}
          >
            {adminCopy.closetCutout.label}
          </button>
          {previewUrl && previewResult !== 'failed' && (
            <img
              src={previewUrl}
              alt={adminCopy.closetCutout.previewAlt}
              className="size-16 rounded-[4px] bg-(--cutout-chip) object-contain"
              onLoad={() =>
                setPreviewState({ url: previewUrl, result: 'loaded' })
              }
              onError={() =>
                setPreviewState({ url: previewUrl, result: 'failed' })
              }
            />
          )}
          <span id="cutout-line" className="muted" role="status">
            {cutoutLine(garment, {
              previewShown: previewResult === 'loaded',
              previewFailed: previewResult === 'failed',
            })}
          </span>
        </p>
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
        !shownError && (
          <p className="muted" role="status">
            {slow ? WAKING : 'Loading…'}
          </p>
        )
      )}
      <ListingDraftSheet
        garment={drafting ? garment : null}
        size={profile.body?.sizes?.[garment?.category] ?? null}
        sizes={profile.status}
        returnFocus={draftReturn}
        onAddPaid={toPaidField}
        onClose={() => setDrafting(false)}
      />
    </section>
  )
}
