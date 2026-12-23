import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { CLOSET_SANDBOX as copy } from '../../content/closetSandbox.js'
import { canStep } from '../../lib/sandbox.js'
import { useMediaQuery } from '../../lib/useMediaQuery.js'
import { Button } from '../../components/ui/button.jsx'
import { Card } from '../../components/ui/card.jsx'
import { buttonVariants } from '../../components/ui/button-variants.js'
import { cn } from '../../lib/utils.js'
import TempStepper from './TempStepper.jsx'
import {
  SANDBOX_CHIP,
  SANDBOX_CHIPS,
  SANDBOX_DOCKBAR,
  SANDBOX_DOCK_HIDDEN,
  SANDBOX_DOCKED,
  SANDBOX_FINE,
  SANDBOX_HEADING,
  SANDBOX_LABEL,
  SANDBOX_MONO,
  SANDBOX_RADIO,
  SANDBOX_TEMPS,
} from './sandboxClasses.js'

const CARD = 'gap-0 px-4 py-4 text-[1rem]'
const BODY = 'grid gap-4 [@media(max-width:900px)]:gap-3'

/**
 * Whether an element is showing its focus ring: reached by keyboard, not left
 * focused by a tap. False where the selector is not known (jsdom).
 */
function focusVisible(element) {
  try {
    return element.matches(':focus-visible')
  } catch {
    return false
  }
}

/**
 * The height a docked card would have back in its place, at this width. The
 * card takes the classes it had there, is read and put back in one go, so
 * nothing is painted, and the dock's button is only lifted out of the flow,
 * so it keeps focus.
 */
function naturalHeight(place, card, undocked) {
  const [bar, body] = card.children
  const was = [card.className, body.className, body.hidden]
  const scrolled = card.scrollTop
  const height = place.style.minHeight
  card.className = undocked
  body.className = BODY
  body.hidden = false
  bar.style.position = 'absolute'
  place.style.minHeight = ''
  const natural = place.offsetHeight
  ;[card.className, body.className, body.hidden] = was
  bar.style.position = ''
  place.style.minHeight = height
  card.scrollTop = scrolled
  return natural
}

/**
 * The dock's summary and button. Should they go while one has focus (a scroll
 * back up, or a wider screen), `lost` says so: this cleanup runs while they
 * are still on the page.
 */
function DockBar({ lost, children }) {
  const bar = useRef(null)
  useLayoutEffect(() => {
    const element = bar.current
    return () => {
      if (element.contains(document.activeElement)) lost.current = true
    }
  }, [lost])
  return (
    <div ref={bar} className={SANDBOX_DOCKBAR}>
      {children}
    </div>
  )
}

const TEMPS = [
  ['low', 'morning'],
  ['high', 'afternoon'],
]

/**
 * Docking on a narrow screen: once the controls' place has scrolled off the
 * top, the card is fixed to the bottom edge, its place is held open, and the
 * page takes the dock's height as bottom padding so nothing ends up under it.
 */
function useDock() {
  const narrow = useMediaQuery('(max-width: 900px)')
  const place = useRef(null)
  const card = useRef(null)
  const toggle = useRef(null)
  const [state, setState] = useState({ docked: false, open: false, held: 0 })
  const docked = narrow && state.docked
  const lost = useRef(false)
  // The card's classes in its place, as they were before it last docked.
  const undocked = useRef('')

  // A closed dock is about to hide the control that has focus.
  const hiding = useRef(false)

  // Focus follows the dock: to its button when it closes over a control, and
  // back to the card's own controls when the button goes.
  useLayoutEffect(() => {
    const [wanted, target] = docked
      ? [hiding, toggle.current]
      : [lost, card.current.querySelector('input:checked')]
    if (!wanted.current) return
    wanted.current = false
    target.focus({ preventScroll: true })
  }, [docked])

  useEffect(() => {
    if (!narrow) return undefined
    const check = () => {
      const past = place.current.getBoundingClientRect().bottom < 0
      // No dock button: the card is in its place.
      if (!toggle.current) undocked.current = card.current.className
      // A control reached by keyboard stays on screen. One left focused by a
      // tap does not hold the dock open over the page.
      const focused = document.activeElement
      const inside = card.current.contains(focused)
      const keyboard = inside && focusVisible(focused)
      if (past && !toggle.current && inside && !keyboard) hiding.current = true
      setState((now) => {
        if (past === now.docked) return now
        return {
          docked: past,
          open: past && keyboard,
          held: past ? place.current.offsetHeight : 0,
        }
      })
    }
    const resize = () => {
      // The held place is the height at the old width.
      if (card.current.contains(toggle.current)) {
        const held = naturalHeight(
          place.current,
          card.current,
          undocked.current,
        )
        place.current.style.minHeight = `${held}px`
        setState((now) => ({ ...now, held }))
      }
      check()
    }
    check()
    window.addEventListener('scroll', check, { passive: true })
    window.addEventListener('resize', resize)
    return () => {
      window.removeEventListener('scroll', check)
      window.removeEventListener('resize', resize)
      setState({ docked: false, open: false, held: 0 })
    }
  }, [narrow])

  useEffect(() => {
    if (!docked) return undefined
    const root = document.documentElement
    const pad = () => {
      const height = `${card.current.offsetHeight}px`
      document.body.style.paddingBottom = height
      // So a focused control further down is not scrolled under the dock.
      root.style.scrollPaddingBottom = height
    }
    pad()
    const watch =
      typeof ResizeObserver === 'function' ? new ResizeObserver(pad) : null
    watch?.observe(card.current)
    return () => {
      watch?.disconnect()
      document.body.style.paddingBottom = ''
      root.style.scrollPaddingBottom = ''
    }
  }, [docked, state.open])

  const setOpen = (open) => setState((now) => ({ ...now, open }))
  return {
    place,
    card,
    toggle,
    lost,
    docked,
    open: docked && state.open,
    held: docked ? state.held : 0,
    setOpen,
  }
}

/**
 * The day: morning, afternoon, occasion and bike.
 *
 * @param {object} props
 * @param {object} props.data - The answers file.
 * @param {{low: number, high: number, occasion: string, bike: boolean}} props.day
 * @param {string} props.note - What the last step did to the other temperature.
 * @param {(which: 'low' | 'high', by: -1 | 1) => void} props.onStep
 * @param {(patch: object) => void} props.onChange
 */
export default function DayControls({ data, day, note, onStep, onChange }) {
  const id = useId()
  const { place, card, toggle, lost, docked, open, held, setOpen } = useDock()
  const { temps, occasions } = data.inputs
  const step = temps[1] - temps[0]

  const escape = (event) => {
    if (event.key !== 'Escape' || !open) return
    setOpen(false)
    toggle.current.focus()
  }

  return (
    <div
      ref={place}
      data-testid="day-slot"
      style={held ? { minHeight: held } : undefined}
    >
      <Card
        ref={card}
        role="region"
        aria-label={copy.controls.heading}
        className={cn(CARD, docked && SANDBOX_DOCKED)}
        onKeyDown={escape}
      >
        {docked && (
          <DockBar lost={lost}>
            <span className={SANDBOX_MONO}>{copy.dock.summary(day)}</span>
            <Button
              ref={toggle}
              variant="outline"
              className="min-h-11"
              aria-expanded={open}
              aria-controls={id}
              onClick={() => setOpen(!open)}
            >
              {open ? copy.dock.done : copy.dock.change}
            </Button>
          </DockBar>
        )}
        <div
          id={id}
          hidden={docked && !open}
          className={cn(
            BODY,
            docked && 'mt-2 gap-2 border-t border-line-card py-3',
          )}
        >
          <h2 className={SANDBOX_HEADING}>{copy.controls.heading}</h2>
          <div className={SANDBOX_TEMPS}>
            {TEMPS.map(([which, name]) => (
              <TempStepper
                key={which}
                label={copy.controls[name]}
                value={day[which]}
                step={step}
                // `from` asks about a value not yet rendered.
                can={(by, from = day[which]) =>
                  canStep(data, { ...day, [which]: from }, which, by)
                }
                onStep={(by) => onStep(which, by)}
              />
            ))}
          </div>
          {note && (
            <p className={SANDBOX_FINE} aria-hidden="true">
              {note}
            </p>
          )}
          <fieldset className="min-w-0">
            <legend className={SANDBOX_LABEL}>{copy.controls.occasion}</legend>
            <div className={SANDBOX_CHIPS}>
              {occasions.map((key) => (
                <label
                  key={key}
                  className={cn(
                    buttonVariants({ variant: 'chip', size: 'chip' }),
                    SANDBOX_RADIO,
                  )}
                  data-checked={day.occasion === key}
                >
                  <input
                    type="radio"
                    name={`${id}-occasion`}
                    value={key}
                    checked={day.occasion === key}
                    onChange={() => onChange({ occasion: key })}
                  />
                  {copy.occasions[key]}
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <span className={cn(SANDBOX_LABEL, SANDBOX_DOCK_HIDDEN)}>
              {copy.controls.gettingThere}
            </span>
            <Button
              variant="chip"
              size="chip"
              className={SANDBOX_CHIP}
              aria-pressed={day.bike}
              onClick={() => onChange({ bike: !day.bike })}
            >
              {copy.controls.byBike}
            </Button>
          </div>
        </div>
      </Card>
    </div>
  )
}
