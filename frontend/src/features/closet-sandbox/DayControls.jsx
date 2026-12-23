import { useEffect, useId, useRef, useState } from 'react'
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
  SANDBOX_DOCKED,
  SANDBOX_FINE,
  SANDBOX_HEADING,
  SANDBOX_LABEL,
  SANDBOX_MONO,
  SANDBOX_RADIO,
  SANDBOX_TEMPS,
} from './sandboxClasses.js'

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

  useEffect(() => {
    if (!narrow) return undefined
    const check = () => {
      const past = place.current.getBoundingClientRect().bottom < 0
      setState((now) => {
        if (past === now.docked) return now
        return {
          docked: past,
          // A control in use stays on screen.
          open: past && card.current.contains(document.activeElement),
          held: past ? place.current.offsetHeight : 0,
        }
      })
    }
    check()
    window.addEventListener('scroll', check, { passive: true })
    window.addEventListener('resize', check)
    return () => {
      window.removeEventListener('scroll', check)
      window.removeEventListener('resize', check)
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
  const { place, card, toggle, docked, open, held, setOpen } = useDock()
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
        className={cn('gap-0 px-4 py-4 text-[1rem]', docked && SANDBOX_DOCKED)}
        onKeyDown={escape}
      >
        {docked && (
          <div className={SANDBOX_DOCKBAR}>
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
          </div>
        )}
        <div
          id={id}
          hidden={docked && !open}
          className={cn(
            'grid gap-4 [@media(max-width:900px)]:gap-3',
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
            <span className={cn(SANDBOX_LABEL, docked && 'sr-only')}>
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
