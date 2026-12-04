import { useEffect, useId, useState } from 'react'
import { adminCopy } from '../content/adminCopy.js'
import { LOAD_ERROR } from '../content/status.js'
import { apiFetch } from '../lib/api.js'
import { categoryLabel } from '../lib/closet.js'
import { WEEKDAY_LONG } from '../lib/formatDate.js'
import {
  SWAP_ACTIONS,
  SWAP_BODY,
  SWAP_CANCEL,
  SWAP_CHOICE,
  SWAP_CHOICE_TEXT,
  SWAP_LIST,
  SWAP_SLOTS,
  SWAP_TITLE,
} from './adminHomeClasses.js'
import { chipBtn } from './ui/button-looks.js'
import { GARMENT_NAME_TEXT, GARMENT_STAT } from './ui/garment-text.js'
import { Swatch } from './OutfitSwatches.jsx'
import Sheet from './Sheet.jsx'

const edit = adminCopy.closetWeek.edit

/**
 * Swap a piece: the outfit's slots as chips, and the chosen slot's
 * candidates from `GET /api/closet/candidates` (the day's filter, ranked,
 * no model). Choosing one hands its tile back; nothing is re-ranked, the
 * choice is the owner's.
 *
 * Used by Today and by the Closet card on admin Home.
 *
 * @param {object} props
 * @param {boolean} props.open
 * @param {{garments: {slot: string, id: string}[]}|null} props.outfit
 * @param {string} props.occasion
 * @param {boolean} props.bike
 * @param {string} [props.slot] The slot to open on; the first otherwise.
 * @param {string} [props.day] The Week page's day ('YYYY-MM-DD'): the
 *   candidates are that day's, and the title and subtitle name it. Today
 *   passes none.
 * @param {boolean} [props.noModelCall] Say so under the title (a Week day
 *   other than today: the pick is the owner's, nothing is ranked).
 * @param {() => void} props.onClose
 * @param {(tile: object) => void} props.onChoose
 */
export default function SwapSheet({
  open,
  outfit,
  occasion,
  bike,
  slot,
  day,
  noModelCall = false,
  onClose,
  onChoose,
}) {
  const titleId = useId()
  return (
    <Sheet
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      className="swap-sheet"
    >
      {open && outfit && (
        <SwapBody
          titleId={titleId}
          outfit={outfit}
          occasion={occasion}
          bike={bike}
          day={day}
          noModelCall={noModelCall}
          initialSlot={slot ?? outfit.garments[0]?.slot}
          onClose={onClose}
          onChoose={onChoose}
        />
      )}
    </Sheet>
  )
}

function SwapBody({
  titleId,
  outfit,
  occasion,
  bike,
  day,
  noModelCall,
  initialSlot,
  onClose,
  onChoose,
}) {
  const [slot, setSlot] = useState(initialSlot)
  // {slot, candidates} once read, {slot, error} when it failed.
  const [read, setRead] = useState(null)
  const current = outfit.garments.find((g) => g.slot === slot)

  useEffect(() => {
    let live = true
    const query = new URLSearchParams({
      slot,
      occasion,
      bike: String(bike),
    })
    if (day) query.set('day', day)
    apiFetch(`/api/closet/candidates?${query}`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`status ${response.status}`)
        const body = await response.json()
        if (live) setRead({ slot, candidates: body.candidates })
      })
      .catch(() => {
        if (live) setRead({ slot, error: LOAD_ERROR })
      })
    return () => {
      live = false
    }
  }, [slot, occasion, bike, day])

  const loaded = read?.slot === slot ? read : null
  const others = (loaded?.candidates ?? []).filter((c) => c.id !== current?.id)

  return (
    <div className={`sheet-body ${SWAP_BODY}`}>
      <h2 id={titleId} className={SWAP_TITLE}>
        {day
          ? `${categoryLabel(slot) ?? slot}, ${WEEKDAY_LONG.format(new Date(day))}`
          : 'Swap a piece'}
      </h2>
      {day && current && (
        <p className="muted m-0">
          {edit.inPlaceOf(current.name)}
          {noModelCall ? ` ${edit.noModelCall}` : ''}
        </p>
      )}
      <div className={SWAP_SLOTS} role="group" aria-label="Slot">
        {outfit.garments.map((g) => (
          <button
            key={g.slot}
            type="button"
            className={chipBtn}
            aria-pressed={g.slot === slot}
            onClick={() => setSlot(g.slot)}
          >
            {categoryLabel(g.slot) ?? g.slot}
          </button>
        ))}
      </div>
      {!loaded && <p className="muted">Loading…</p>}
      {loaded?.error && (
        <p className="admin-error" role="alert">
          {loaded.error}
        </p>
      )}
      {loaded && !loaded.error && others.length === 0 && (
        <p className="muted">{edit.nothingElseFits(Boolean(day))}</p>
      )}
      {others.length > 0 && (
        <ul className={`swap-list ${SWAP_LIST}`}>
          {others.map((tile) => (
            <li key={tile.id}>
              <button
                type="button"
                className={`swap-choice ${SWAP_CHOICE}`}
                onClick={() => onChoose(tile)}
              >
                <Swatch garment={tile} />
                <span className={`swap-choice-text ${SWAP_CHOICE_TEXT}`}>
                  <span className={`garment-name ${GARMENT_NAME_TEXT}`}>
                    {tile.name}
                  </span>
                  <span className={`garment-stat ${GARMENT_STAT}`}>
                    {tile.qualifier}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className={`sheet-actions ${SWAP_ACTIONS}`}>
        <button type="button" className={SWAP_CANCEL} onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  )
}
