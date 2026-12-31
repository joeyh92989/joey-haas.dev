import { useId, useState } from 'react'
import { garmentTitle } from '../lib/closet.js'
import { listingFacts } from '../lib/listing.js'
import { Swatch } from './OutfitSwatches.jsx'
import Sheet from './Sheet.jsx'
import { btn } from './closetClasses.js'
import {
  SELL_ACTIONS,
  SELL_BODY,
  SELL_CHECK,
  SELL_COPIED,
  SELL_LINE,
  SELL_LINES,
  SELL_TERM,
  SELL_THUMB,
} from './closetReviewClasses.js'

/**
 * The listing's lines for a garment: what a resale listing asks for, from
 * what the closet already knows. Condition is the owner's own note, or a
 * reminder to look it over when there is none.
 *
 * @param {object} garment A `GarmentOut`.
 * @param {string|null} size The size the deck card carries: the garment's
 * own, else the profile's for its category. The garment's own always wins,
 * so a card from an older server still reads right.
 */
export function listingLines(garment, size) {
  const facts = listingFacts(garment, size)
  return [
    ['Item', facts.name ?? garmentTitle(garment)],
    ['Brand', facts.brand ?? 'Unknown'],
    ['Size', facts.size ?? 'Not on the profile'],
    ['Condition', facts.notes ?? 'No notes: look it over'],
    ['Material', facts.material ?? 'Unknown'],
  ]
}

/**
 * Sell: the listing checklist (brand, the garment's own size or the profile's, condition
 * from the notes, material, the photo already on file) with Copy listing,
 * then List it, which marks the garment `listed`. Copying is optional: the
 * clipboard can be refused, and the listing is the owner's to write.
 *
 * @param {object} props
 * @param {{garment: object, size: string|null}|null} props.card The deck
 *   card being sold; the sheet is open while it is set.
 * @param {boolean} props.busy
 * @param {string|null} [props.error] A refused List it, shown in the sheet:
 *   the page behind it is inert while it is open.
 * @param {() => void} props.onClose
 * @param {() => void} props.onList
 */
export default function SellChecklistSheet({
  card,
  busy,
  error = null,
  onClose,
  onList,
}) {
  const titleId = useId()
  return (
    <Sheet
      open={Boolean(card)}
      onClose={onClose}
      labelledBy={titleId}
      className="sell-sheet"
    >
      {card && (
        <SellBody
          titleId={titleId}
          card={card}
          busy={busy}
          error={error}
          onClose={onClose}
          onList={onList}
        />
      )}
    </Sheet>
  )
}

function SellBody({ titleId, card, busy, error, onClose, onList }) {
  const [copied, setCopied] = useState(null)
  const lines = listingLines(card.garment, card.size)

  async function copy() {
    const text = lines.map(([label, value]) => `${label}: ${value}`).join('\n')
    try {
      await navigator.clipboard.writeText(text)
      setCopied('Copied')
    } catch {
      setCopied('Couldn’t copy. Select the lines instead.')
    }
  }

  return (
    <div className={`sheet-body ${SELL_BODY}`}>
      <h2 id={titleId}>Sell the {garmentTitle(card.garment)}</h2>
      <div className={`sell-check ${SELL_CHECK}`}>
        <Swatch garment={card.garment} className={`sell-thumb ${SELL_THUMB}`} />
        <dl className={`sell-lines ${SELL_LINES}`}>
          {lines.slice(1).map(([label, value]) => (
            <div key={label} className={SELL_LINE}>
              <dt className={SELL_TERM}>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p className={`muted sell-copied ${SELL_COPIED}`} role="status">
        {copied}
      </p>
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      <div className={`sheet-actions ${SELL_ACTIONS}`}>
        <button type="button" className={btn()} onClick={copy}>
          Copy listing
        </button>
        <button
          type="button"
          className={btn('primary')}
          disabled={busy}
          onClick={onList}
          data-autofocus
        >
          List it
        </button>
        <button type="button" className={btn('ghost')} onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  )
}
