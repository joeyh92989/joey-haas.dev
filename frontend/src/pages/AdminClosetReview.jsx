import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ADMIN_KEYS } from '../lib/adminQueries.js'
import { Link } from 'react-router'
import { adminCopy } from '../content/adminCopy.js'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import ReviewDeck from '../components/ReviewDeck.jsx'
import SeasonTurnBanner from '../components/SeasonTurnBanner.jsx'
import SellChecklistSheet from '../components/SellChecklistSheet.jsx'
import StatTile, { StatTiles } from '../components/StatTile.jsx'
import {
  ACTION_ERROR,
  LOAD_ERROR,
  SESSION_ENDED,
  WAKING,
} from '../content/status.js'
import { apiFetch, errorMessage } from '../lib/api.js'
import { refreshGarments } from '../lib/closetLaundry.js'
import { garmentTitle } from '../lib/closet.js'
import EmptyState from '../components/EmptyState.jsx'
import ListingDraftSheet from '../components/ListingDraftSheet.jsx'
import MarkSoldForm from '../components/MarkSoldForm.jsx'
import UndoToast from '../components/UndoToast.jsx'
import { soldWords } from '../lib/closetSold.js'
import { EMPTY } from '../content/emptyStates.js'
import { btn, closetCard } from '../components/closetClasses.js'
import {
  REVIEW_BANNER,
  REVIEW_BANNER_ACTS,
  REVIEW_LISTED,
  REVIEW_LISTED_ACTS,
  REVIEW_LISTED_LIST,
  REVIEW_LISTED_ROW,
  REVIEW_SALE,
} from '../components/closetReviewClasses.js'

const JSON_HEADERS = { 'Content-Type': 'application/json' }

/**
 * A refused write in the route's words. Review's 409s are not the
 * catalogue lock `errorMessage` names them for: they say the garment moved
 * on, or that the undo is gone.
 */
function refusal(response) {
  return errorMessage(response, {
    conflictFallback: 'That changed elsewhere. Reload the page.',
  })
}

/** "2 pieces" or "1 piece". */
function pieces(count) {
  return `${count} ${count === 1 ? 'piece' : 'pieces'}`
}

/** The toast's words after an outcome. */
const DONE_WORDS = {
  keep: 'Kept',
  pack: 'Packed away',
  sell: 'Listed',
  donate: 'Donated',
}

/** Packed garments whose month has come: Unpack all brings them back. */
function DueBack({ garments, busy, onUnpackAll }) {
  return (
    <section
      className={`review-banner ${REVIEW_BANNER}`}
      aria-label={adminCopy.closetReview.dueBack}
    >
      <p>
        {pieces(garments.length)} due back:{' '}
        {garments.map((g) => garmentTitle(g)).join(', ')}.
      </p>
      <div className={`review-banner-acts ${REVIEW_BANNER_ACTS}`}>
        <button
          type="button"
          className={btn('primary', 'sm')}
          disabled={busy}
          onClick={onUnpackAll}
        >
          {adminCopy.closetReview.unpackAll}
        </button>
      </div>
    </section>
  )
}

/** Listed garments, each with Draft listing and Mark sold, which opens the
 *  price field in the row. */
function Listed({
  garments,
  busy,
  pricing,
  onDraft,
  onPrice,
  onCancel,
  onSold,
}) {
  return (
    <section
      className={`${closetCard} review-listed ${REVIEW_LISTED}`}
      aria-labelledby="review-listed"
    >
      <h2 id="review-listed" className="kicker">
        {adminCopy.closetReview.listedForSale}
      </h2>
      <ul className={REVIEW_LISTED_LIST}>
        {garments.map((garment) => (
          <li key={garment.id} className={REVIEW_LISTED_ROW}>
            <span>{garmentTitle(garment)}</span>
            {pricing === garment.id ? (
              <MarkSoldForm
                className="ml-auto"
                name={garmentTitle(garment)}
                busy={busy}
                onSubmit={(price) => onSold(garment, price)}
                onCancel={() => onCancel(garment.id)}
              />
            ) : (
              <span className={REVIEW_LISTED_ACTS}>
                <button
                  type="button"
                  className={btn('plain', 'sm')}
                  onClick={() => onDraft(garment)}
                >
                  {adminCopy.closetListing.open}
                </button>
                <button
                  type="button"
                  className={btn('plain', 'sm')}
                  data-sold-open={garment.id}
                  disabled={busy}
                  onClick={() => onPrice(garment.id)}
                >
                  {adminCopy.closetReview.markSold}
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The deck's end: nothing left, or only what was skipped this visit. */
function DeckEmpty({ skipped, nextTurn, emptyRef, onShowSkipped }) {
  if (skipped === 0)
    return (
      <EmptyState
        titleRef={emptyRef}
        title={EMPTY.closetReview.nothing(nextTurn)}
      />
    )
  return (
    <EmptyState
      titleRef={emptyRef}
      title={EMPTY.closetReview.skipped(pieces(skipped))}
      action={{ label: EMPTY.closetReview.showSkipped, onClick: onShowSkipped }}
    />
  )
}

/**
 * `/admin/closet/review`: the season-turn banner, four tiles, and the deck
 * of flagged pieces one at a time from `GET /api/closet/review`. Every
 * outcome is one POST and a fresh read, so the tiles, the banner and the
 * area's badge follow; Skip is the page's alone and leaves the piece for
 * next time. The last write can be undone from the toast (the route keeps
 * one level).
 */
export default function AdminClosetReview() {
  const queryClient = useQueryClient()
  const [review, setReview] = useState(null)
  const [error, setError] = useState(null)
  // A write that landed but whose fresh read failed: the page is behind.
  // `where` is 'sale' for a sale or its undo, said above the list; else
  // 'page'. `row` is the sale's listed row, for focus after a retry.
  const [stale, setStale] = useState(null)
  const [slow, setSlow] = useState(false)
  const [busy, setBusy] = useState(false)
  // Ids skipped and decided this visit. Each counts toward the deck's
  // place only while the review agrees: a skipped piece while it is still
  // in the deck, a decided one once it has left it (an undo brings it back).
  const [skipped, setSkipped] = useState([])
  const [decided, setDecided] = useState([])
  // `sale` on a toast: {id, index} of the row Mark sold took off the list.
  // That toast is drawn above the list, not at the top.
  const [toast, setToast] = useState(null)
  // A sale's or its undo's words, drawn where its toast goes.
  const [saleError, setSaleError] = useState(null)
  // The listed garment whose price is being asked.
  const [pricing, setPricing] = useState(null)
  const [selling, setSelling] = useState(null)
  // The listed garment whose draft is open.
  const [drafting, setDrafting] = useState(null)
  const [bannerHidden, setBannerHidden] = useState(false)
  // Where focus goes after the next render: bumped, never set back, so the
  // effect runs after the render that carries the new review.
  // `row` names a listed row's Mark sold, or `{undo: true}` the sale toast's
  // Undo; without one, the deck.
  const [focusAsk, setFocusAsk] = useState({ count: 0, row: null })
  const pageRef = useRef(null)
  const busyRef = useRef(false)
  const headingRef = useRef(null)
  const emptyRef = useRef(null)
  const undoRef = useRef(null)

  function take(body) {
    setReview(body)
    // A row that has left takes its open price field with it, for good.
    setPricing((id) => (body.listed.some((g) => g.id === id) ? id : null))
    // Only a figure the badge does not already show is worth a re-read.
    const cached = queryClient.getQueryData(ADMIN_KEYS.closetCounts)
    if (cached && cached.flagged !== body.tiles.flagged)
      queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.closetCounts })
  }

  useEffect(() => {
    let live = true
    const timer = setTimeout(() => setSlow(true), 3000)
    apiFetch('/api/closet/review')
      .then(async (response) => {
        if (response.status === 401 || response.status === 403) {
          if (live) setError(SESSION_ENDED)
          return
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const body = await response.json()
        if (live) take(body)
      })
      .catch(() => {
        if (live) setError(LOAD_ERROR)
      })
      .finally(() => clearTimeout(timer))
    return () => {
      live = false
      clearTimeout(timer)
    }
    // Once per visit; every write reads it again itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const inDeck = new Set((review?.deck ?? []).map((c) => c.garment.id))
  const skippedHere = skipped.filter((id) => inDeck.has(id)).length
  const decidedHere = new Set(decided.filter((id) => !inDeck.has(id))).size
  const deck = (review?.deck ?? []).filter(
    (card) => !skipped.includes(card.garment.id),
  )
  const card = deck[0] ?? null

  useEffect(() => {
    const { count, row } = focusAsk
    if (!count) return
    let button = null
    if (row?.undo) {
      button = undoRef.current
    } else if (row) {
      const all = [...pageRef.current.querySelectorAll('[data-sold-open]')]
      if (row.sold) {
        // The row now in the sold one's place, else the last one left.
        const rest = all.filter((el) => el.dataset.soldOpen !== row.id)
        button = rest[row.index] ?? rest.at(-1)
      } else {
        button = all.find((el) => el.dataset.soldOpen === row.id)
      }
    }
    ;(button ?? headingRef.current ?? emptyRef.current)?.focus()
  }, [focusAsk])

  /** Moves focus once this render lands. */
  function focusAfter(row) {
    setFocusAsk(({ count }) => ({ count: count + 1, row }))
  }

  /** To the deck's card, or its end. */
  function focusDeck() {
    focusAfter(null)
  }

  /** A fresh read of the review; the body when it landed, else null. */
  async function refresh() {
    try {
      const fresh = await apiFetch('/api/closet/review')
      if (!fresh.ok) return null
      const body = await fresh.json()
      take(body)
      return body
    } catch {
      return null
    }
  }

  /**
   * One write, then a fresh read of the review: `{ok: true, answer}`, or
   * `{ok: false, status, message}`. The error is set for the page unless
   * `quiet`, where the caller shows the message. A 409 reads the review again
   * too (`fresh`), since it means the page is behind what the server holds.
   * `row` is kept if the write lands and the fresh read does not.
   */
  async function write(path, body, { quiet = false, row = null } = {}) {
    if (busyRef.current) return { ok: false, status: null, message: null }
    busyRef.current = true
    setBusy(true)
    setError(null)
    setSaleError(null)
    setStale(null)
    const failed = (status, message) => {
      if (!quiet) setError(message)
      return { ok: false, status, message }
    }
    try {
      const response = await apiFetch(path, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: body ? JSON.stringify(body) : undefined,
      })
      if (response.status === 401 || response.status === 403)
        return failed(response.status, SESSION_ENDED)
      if (!response.ok) {
        const result = failed(response.status, await refusal(response))
        if (response.status === 409) result.fresh = await refresh()
        return result
      }
      const answer = await response.json()
      // Pack, sell, donate, unpack and undo all change garments.
      await refreshGarments(queryClient)
      const behind = !(await refresh())
      if (behind) setStale({ where: quiet ? 'sale' : 'page', row })
      return { ok: true, answer, behind }
    } catch {
      return failed(null, ACTION_ERROR)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  async function retryRefresh() {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      if (await refresh()) {
        setStale(null)
        focusAfter(stale.row)
      }
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  /** An outcome for `target`, the deck's card unless the sheet names one. */
  async function decide(outcome, backOn, target = card) {
    const id = target.garment.id
    const name = garmentTitle(target.garment)
    const result = await write(`/api/closet/garments/${id}/decision`, {
      outcome,
      ...(backOn ? { back_on: backOn } : {}),
    })
    if (!result.ok) return
    setSelling(null)
    setDecided((ids) => [...ids, id])
    setToast({
      words: `${DONE_WORDS[outcome]}: ${name}`,
      token: result.answer.undo,
    })
    focusDeck()
  }

  async function packAll() {
    const result = await write('/api/closet/pack-all')
    if (!result.ok) return
    if (result.answer.undo)
      setToast({
        words: `Packed ${pieces(result.answer.ids.length)}`,
        token: result.answer.undo,
      })
    // The banner that held focus has gone.
    focusDeck()
  }

  async function unpackAll() {
    const result = await write('/api/closet/unpack-all')
    if (!result.ok) return
    if (result.answer.undo)
      setToast({
        words: `Unpacked ${pieces(result.answer.ids.length)}`,
        token: result.answer.undo,
      })
    focusDeck()
  }

  function openPrice(id) {
    if (busyRef.current) return
    setSaleError(null)
    setPricing(id)
  }

  function cancelPrice(id) {
    setPricing(null)
    focusAfter({ id })
  }

  /** Marks `garment` sold; resolves to the words the price field shows. */
  async function sold(garment, price) {
    const { id } = garment
    const index = review.listed.findIndex((g) => g.id === id)
    const result = await write(
      `/api/closet/garments/${id}/sold`,
      price === null ? undefined : { sold_price: price },
      { quiet: true, row: { id, index, sold: true } },
    )
    if (!result.ok) {
      // A 409 took the row, and the field with it: the words move above.
      if (result.fresh && !result.fresh.listed.some((g) => g.id === id)) {
        setPricing(null)
        setSaleError(result.message)
        focusAfter({ id, index, sold: true })
      }
      return result.message
    }
    setPricing(null)
    // The list couldn't be read again: the sold row must not stay live.
    if (result.behind)
      setReview((was) => ({
        ...was,
        listed: was.listed.filter((g) => g.id !== id),
      }))
    setToast({
      words: soldWords(garmentTitle(garment), price, result.answer),
      token: result.answer.undo,
      sale: { id, index },
    })
    focusAfter({ id, index, sold: true })
    return null
  }

  async function dismissBanner() {
    const result = await write('/api/closet/review/dismiss')
    if (result.ok) focusDeck()
  }

  async function undo() {
    const { token, sale } = toast
    const result = await write(
      '/api/closet/undo',
      { token },
      { quiet: Boolean(sale), row: sale ? { id: sale.id } : null },
    )
    // A 409 means the undo is gone (spent, replaced or stale): the toast
    // offering it goes too, and the route's words stay in the error.
    if (!result.ok) {
      if (result.status === 409) setToast(null)
      if (sale) {
        setSaleError(result.message)
        focusAfter(result.status === 409 ? { id: sale.id } : { undo: true })
      }
      return
    }
    setToast(null)
    if (!sale) return focusDeck()
    // A piece deleted elsewhere is in neither `ids` nor `skipped`.
    const { ids, skipped } = result.answer
    if (skipped > 0 || !ids.includes(sale.id))
      setSaleError(adminCopy.closetSold.notUndone)
    focusAfter({ id: sale.id })
  }

  function skip() {
    setSkipped((ids) => [...ids, card.garment.id])
    focusDeck()
  }

  function showSkipped() {
    setSkipped([])
    focusDeck()
  }

  function oneByOne() {
    setBannerHidden(true)
    focusDeck()
  }

  const turnOpen = review?.turn.open
  const description =
    review && turnOpen
      ? `${review.tiles.flagged} flagged · ${review.turn.name} turn`
      : null
  const position = decidedHere + skippedHere + 1
  const total = decidedHere + skippedHere + deck.length
  const tiles = review?.tiles
  const undoToast = toast && (
    <UndoToast
      words={toast.words}
      busy={busy}
      undoRef={undoRef}
      onUndo={undo}
      onDismiss={() => {
        setToast(null)
        // Every Mark sold is disabled while a write runs: the deck then.
        if (toast.sale) focusAfter(busy ? null : { ...toast.sale, sold: true })
      }}
    />
  )
  const staleLine = stale && (
    <p className="admin-error" role="alert">
      Saved, but the list couldn’t refresh.{' '}
      <button
        type="button"
        className="link-button"
        disabled={busy}
        onClick={retryRefresh}
      >
        {adminCopy.closetReview.tryAgain}
      </button>
    </p>
  )

  return (
    <section className="review" ref={pageRef}>
      <AdminPageHeader
        title={adminCopy.closetReview.title}
        description={description}
      />

      {/* While the sheet is open the page behind it is inert; the sheet
          shows the error itself. */}
      {error && !selling && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {stale?.where !== 'sale' && staleLine}
      {!toast?.sale && undoToast}
      {!review && !error && (
        <p className="muted" role="status">
          {slow ? WAKING : 'Loading…'}
        </p>
      )}

      {review && (
        <>
          {review.banner && !bannerHidden && (
            <SeasonTurnBanner
              banner={review.banner}
              busy={busy}
              onPackAll={packAll}
              onOneByOne={oneByOne}
              onDismiss={dismissBanner}
            />
          )}
          {review.due_back.length > 0 && (
            <DueBack
              garments={review.due_back}
              busy={busy}
              onUnpackAll={unpackAll}
            />
          )}

          <StatTiles label="Closet figures">
            <StatTile label="Active pieces" value={tiles.active} />
            <StatTile label="Worn in 30 days" value={tiles.worn_30} />
            <StatTile label="Flagged" value={tiles.flagged} />
            <StatTile
              label="Sold or donated"
              value={tiles.gone_this_year}
              detail="this year"
            />
          </StatTiles>
          <p className="m-0 mb-4">
            <Link to="/admin/closet/insights">
              {adminCopy.closetReview.seeInsights}
            </Link>
          </p>

          {card ? (
            <ReviewDeck
              key={card.garment.id}
              card={card}
              position={position}
              total={total}
              day={review.day}
              busy={busy}
              headingRef={headingRef}
              onDecide={decide}
              onSell={() => setSelling(card)}
              onSkip={skip}
            />
          ) : (
            <DeckEmpty
              skipped={skippedHere}
              nextTurn={review.next_turn}
              emptyRef={emptyRef}
              onShowSkipped={showSkipped}
            />
          )}

          {(saleError || toast?.sale || stale?.where === 'sale') && (
            <div className={REVIEW_SALE}>
              {saleError && (
                <p className="admin-error" role="alert">
                  {saleError}
                </p>
              )}
              {stale?.where === 'sale' && staleLine}
              {toast?.sale && undoToast}
            </div>
          )}

          {review.listed.length > 0 && (
            <Listed
              garments={review.listed}
              busy={busy}
              pricing={pricing}
              onDraft={setDrafting}
              onPrice={openPrice}
              onCancel={cancelPrice}
              onSold={sold}
            />
          )}
        </>
      )}

      <ListingDraftSheet
        garment={drafting}
        // An older API answers without sizes.
        size={review?.sizes?.[drafting?.category] ?? null}
        paidHref={
          drafting ? `/admin/closet/${drafting.id}#price-paid` : undefined
        }
        onClose={() => setDrafting(null)}
      />

      <SellChecklistSheet
        card={selling}
        busy={busy}
        error={selling ? error : null}
        onClose={() => {
          setSelling(null)
          setError(null)
        }}
        onList={() => decide('sell', undefined, selling)}
      />
    </section>
  )
}
