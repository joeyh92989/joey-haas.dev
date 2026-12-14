import { shelf3dLamp } from '../../content/shelf3d.js'
import { PRESSED_FILL } from '../shelfClasses.js'
import { cn } from '../../lib/utils.js'
import { Button } from '../ui/button.jsx'

/**
 * The bedroom lamp's switch (#854): a toggle button over the stage, labelled
 * "Lamp", with `aria-pressed` for on. It sits outside the zoom rail (a stateful
 * switch is not a place to zoom to) and shows on every viewport, so a touch
 * screen or a narrow window can switch the lamp too. Pressed is the ink as a
 * fill with the page colour on it (`PRESSED_FILL`, the shelf's toggle look,
 * measured in `contrast.test.js` in both themes), which is not the rail's
 * `aria-current` look (a muted fill with a border).
 *
 * @param {object} props
 * @param {boolean} props.on The lamp is on.
 * @param {() => void} props.onToggle
 */
export default function LampToggle({ on, onToggle }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="lg"
      data-lamp-toggle
      aria-pressed={on}
      className={cn(
        'absolute left-2 top-2 z-10 min-h-11 bg-background/90',
        PRESSED_FILL,
      )}
      onClick={onToggle}
    >
      {shelf3dLamp.label}
    </Button>
  )
}
