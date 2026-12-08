import { shelf3dCopy } from '../../content/shelf3d.js'
import CatalogueNumber from '../CatalogueNumber.jsx'
import { Button } from '../ui/button.jsx'

/**
 * The phone's pick bar (#745): names the case a tap pulled out (its number and
 * title), with Previous and Next buttons that step the pulled case along the
 * shelf and a Show button that opens it. A labelled region; every button has a
 * 44 px target. Plain DOM over the bottom of the stage, so it takes taps
 * itself and the canvas never sees them. The title is a live region: a step
 * is announced.
 *
 * @param {object} props
 * @param {string} props.title
 * @param {number|string|null} [props.number] The catalogue number.
 * @param {() => void} props.onPrevious
 * @param {() => void} props.onNext
 * @param {() => void} props.onShow
 */
export default function PickBar({ title, number, onPrevious, onNext, onShow }) {
  const barButton =
    'min-h-11 min-w-11 bg-background/90 px-3 text-xl leading-none'
  return (
    <div
      role="region"
      aria-label={shelf3dCopy.pickLabel}
      className="absolute inset-x-2 bottom-2 z-10 flex items-center gap-1.5"
    >
      <Button
        type="button"
        variant="outline"
        size="lg"
        className={barButton}
        aria-label={shelf3dCopy.pickPrevious}
        onClick={onPrevious}
      >
        <span aria-hidden="true">&lsaquo;</span>
      </Button>
      <p
        aria-live="polite"
        className="m-0 flex min-h-11 min-w-0 flex-1 flex-col justify-center border border-border bg-background/90 px-2.5 py-0.5"
      >
        {number != null && (
          <CatalogueNumber
            n={number}
            className="text-xs text-muted-foreground"
          />
        )}
        <span className="truncate">{title}</span>
      </p>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className={barButton}
        aria-label={shelf3dCopy.pickNext}
        onClick={onNext}
      >
        <span aria-hidden="true">&rsaquo;</span>
      </Button>
      <Button
        type="button"
        size="lg"
        className="min-h-11 min-w-11 px-4 font-semibold"
        onClick={onShow}
      >
        {shelf3dCopy.pickShow}
      </Button>
    </div>
  )
}
