import { adminCopy } from '../../../content/adminCopy.js'
import OutfitBoard from '../../../components/OutfitBoard.jsx'
import { outfitReason } from '../../../lib/closet.js'
import {
  btn,
  closetCard,
  TODAY_ALT,
  TODAY_ALT_NAMES,
  TODAY_ALT_REASON,
} from '../../../components/closetClasses.js'

/** An alternative: the small board, the names on one line, the reason. */
export function OutfitAlt({ outfit, busy, onWear }) {
  return (
    <li className={`${closetCard} today-alt ${TODAY_ALT}`}>
      <OutfitBoard garments={outfit.garments} />
      <p className={`today-alt-names ${TODAY_ALT_NAMES}`}>
        {outfit.garments.map((g) => g.name).join(' · ')}
      </p>
      <p className={`today-alt-reason ${TODAY_ALT_REASON}`}>
        {outfitReason(outfit)}
      </p>
      <button
        type="button"
        className={btn('plain', 'sm')}
        disabled={busy}
        onClick={onWear}
      >
        {adminCopy.closetToday.wearThisInstead}
      </button>
    </li>
  )
}
