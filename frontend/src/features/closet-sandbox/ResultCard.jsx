import { CLOSET_SANDBOX as copy } from '../../content/closetSandbox.js'
import { Card } from '../../components/ui/card.jsx'
import { cx } from '../../lib/cx.js'
import GarmentTile from './GarmentTile.jsx'
import {
  SANDBOX_ALT,
  SANDBOX_ALT_TEXT,
  SANDBOX_ALT_TITLE,
  SANDBOX_FIT,
  SANDBOX_FIT_ITEM,
  SANDBOX_FIT_SLOT,
  SANDBOX_FIT_TILE,
  SANDBOX_MINIS,
  SANDBOX_MINI_TILE,
  SANDBOX_MONO,
  SANDBOX_RESULT,
  SANDBOX_RESULT_GRID,
  SANDBOX_RESULT_TITLE,
  SANDBOX_TILE_RING,
} from './sandboxClasses.js'

/**
 * The day's sentence, the picked outfit large, and the next two choices.
 *
 * @param {object} props
 * @param {string} props.sentence
 * @param {object[][]} props.outfits - Up to three, the picked one first.
 */
export default function ResultCard({ sentence, outfits }) {
  const [picked, ...others] = outfits
  const names = [copy.result.second, copy.result.third]
  return (
    <Card
      role="region"
      aria-label={copy.result.today}
      className={SANDBOX_RESULT}
    >
      <h2 className={SANDBOX_RESULT_TITLE}>{sentence}</h2>
      <div className={SANDBOX_RESULT_GRID}>
        <ul
          className={SANDBOX_FIT}
          style={{ '--n': picked.length }}
          aria-label={copy.result.ariaLabel}
        >
          {picked.map((piece) => (
            <li key={piece.id} className={SANDBOX_FIT_ITEM}>
              <GarmentTile
                piece={piece}
                className={cx(SANDBOX_FIT_TILE, SANDBOX_TILE_RING)}
              />
              {piece.name}
              <span className={SANDBOX_FIT_SLOT}>
                {copy.slots[piece.category].singular}
              </span>
            </li>
          ))}
        </ul>
        <div>
          {others.map((outfit, i) => (
            <div key={names[i]} className={SANDBOX_ALT}>
              <h3 className={SANDBOX_ALT_TITLE}>{names[i]}</h3>
              <div className={SANDBOX_MINIS} aria-hidden="true">
                {outfit.map((piece) => (
                  <GarmentTile
                    key={piece.id}
                    piece={piece}
                    className={cx(SANDBOX_MINI_TILE, SANDBOX_TILE_RING)}
                  />
                ))}
              </div>
              <p className={SANDBOX_ALT_TEXT}>
                {outfit.map((piece) => piece.name).join(', ')}.
              </p>
            </div>
          ))}
        </div>
      </div>
      <p className={cx(SANDBOX_MONO, 'mt-3')}>{copy.result.footnote}</p>
    </Card>
  )
}
