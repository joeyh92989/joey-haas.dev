import { useId } from 'react'
import { Link } from 'react-router'
import { adminCopy } from '../content/adminCopy.js'
import { garmentTitle, imageUrl } from '../lib/closet.js'
import { RATE_PERCENT } from '../lib/listing.js'
import { btn, cutoutImg, textarea } from './closetClasses.js'
import { Picture } from './OutfitBoard.jsx'
import {
  LISTING_AMOUNT,
  LISTING_COPIES,
  LISTING_COPY,
  LISTING_FIELD,
  LISTING_FIGURE,
  LISTING_LABEL,
  LISTING_PART,
  LISTING_PHOTO,
  LISTING_PRICE,
  LISTING_STATUS,
  LISTING_TRAY,
} from './closetReviewClasses.js'

// The pieces of the Draft listing sheet (ListingDraftSheet.jsx, #1341).

const copy = adminCopy.closetListing

/** The photo, or where there is none the garment's colour, as the outfit
 *  board grounds a bare piece. */
export function Photo({ garment }) {
  const src = imageUrl(garment)
  const look = `listing-photo ${LISTING_PHOTO}`
  if (!src) return <Picture piece={garment} className={look} />
  return (
    <span className={`${look} bg-muted`}>
      <img
        className={cutoutImg(garment)}
        src={src}
        alt={garmentTitle(garment)}
      />
    </span>
  )
}

/** The title or the description: its text with Edit, or its field with Done. */
export function Part({
  part,
  value,
  editing,
  className,
  onEdit,
  onDone,
  onChange,
}) {
  const id = useId()
  const label = copy[part]
  if (editing)
    return (
      <div className={LISTING_PART}>
        <label htmlFor={id} className={LISTING_LABEL}>
          {label}
        </label>
        <button type="button" className={btn('plain', 'sm')} onClick={onDone}>
          {copy.done}
        </button>
        <textarea
          id={id}
          data-focus={`field-${part}`}
          className={`${textarea} ${LISTING_FIELD}`}
          rows={part === 'title' ? 2 : 8}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
    )
  return (
    <div className={LISTING_PART}>
      <p data-part={part} className={className}>
        {value}
      </p>
      <button
        type="button"
        data-focus={`edit-${part}`}
        className={btn('ghost', 'sm')}
        aria-label={copy.editPart(label)}
        onClick={onEdit}
      >
        {copy.edit}
      </button>
    </div>
  )
}

/** The suggested figure with its label, or the way to say what was paid. */
export function Price({ price, paidHref, onAddPaid }) {
  if (!price) return null
  if (price.kind === 'ask') {
    const look = 'link-button tap-phone justify-self-start'
    return paidHref ? (
      <Link className={`${look} inline-flex items-center`} to={paidHref}>
        {copy.addPaid}
      </Link>
    ) : (
      <button type="button" className={look} onClick={onAddPaid}>
        {copy.addPaid}
      </button>
    )
  }
  return (
    <p className={LISTING_PRICE}>
      <span className={LISTING_FIGURE}>
        $
        <span data-part="price" className={LISTING_AMOUNT}>
          {price.amount}
        </span>
      </span>
      <span className="muted text-sm">
        {price.basis === 'rate'
          ? copy.priceRate(RATE_PERCENT, price.source)
          : copy.priceFrom(price.source)}
      </span>
    </p>
  )
}

/** Copy title, description and price; the next one not copied is primary. */
export function Tray({ parts, copied, message, onCopy }) {
  const next = parts.find((part) => !copied[part])
  return (
    <div className={`listing-tray ${LISTING_TRAY}`}>
      <p className={LISTING_STATUS} role="status">
        {message}
      </p>
      <div className={LISTING_COPIES} role="group" aria-label={copy.copyGroup}>
        {parts.map((part) => (
          <button
            key={part}
            type="button"
            data-focus={`copy-${part}`}
            data-autofocus={part === next || undefined}
            className={`${btn(part === next ? 'primary' : 'plain', 'sm')} ${LISTING_COPY}`}
            aria-label={
              copied[part] ? copy.copiedName(copy[part]) : copy.copy(copy[part])
            }
            onClick={() => onCopy(part)}
          >
            {copied[part] ? (
              <>
                <span className="mr-1 font-mono" aria-hidden="true">
                  ✓
                </span>
                {copy[part]}
              </>
            ) : (
              copy.copy(copy[part])
            )}
          </button>
        ))}
      </div>
    </div>
  )
}
