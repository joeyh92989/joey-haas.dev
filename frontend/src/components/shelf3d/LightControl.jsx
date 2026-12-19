import { useEffect, useRef, useState } from 'react'
import { shelf3dLight } from '../../content/shelf3d.js'
import { cn } from '../../lib/utils.js'
import { TAB_CHECKED, TAB_LOOK } from '../ui/tabsClasses.js'
import { LIGHT_CHOICES } from './lightPresets.js'

/**
 * The room's Light control (#856): a row under the stage with a caption
 * ("Light: Auto (Golden)") and a radiogroup of Auto, Morning, Golden, Dusk and
 * Night. Checked is the Tabs look (weight 500 and a 3px accent bar), so it is
 * never colour alone. One tab stop, on the checked radio; the arrows move and
 * choose (wrapping), Home and End jump, Space or Enter chooses. The visible
 * caption is `aria-hidden`: a screen-reader-only polite region is the one
 * announcer, empty on mount and set to the caption once per change after it,
 * Auto moving to another preset included. Options are at least 44px high.
 *
 * @param {object} props
 * @param {string} props.choice `auto` or a preset name.
 * @param {string} props.preset The preset in effect.
 * @param {(next: string) => void} props.onChange
 */
export default function LightControl({ choice, preset, onChange }) {
  const radios = useRef([])

  function choose(index) {
    onChange(LIGHT_CHOICES[index])
    radios.current[index]?.focus()
  }

  function onKeyDown(event) {
    const at = LIGHT_CHOICES.indexOf(choice)
    const last = LIGHT_CHOICES.length - 1
    const moves = {
      ArrowRight: at === last ? 0 : at + 1,
      ArrowDown: at === last ? 0 : at + 1,
      ArrowLeft: at === 0 ? last : at - 1,
      ArrowUp: at === 0 ? last : at - 1,
      Home: 0,
      End: last,
    }
    if (event.key in moves) {
      event.preventDefault()
      choose(moves[event.key])
    }
  }

  const line = shelf3dLight.line(choice, preset)
  // Empty on mount; set only when the line changes after it (a ref, so a
  // StrictMode re-run of the effect does not announce the first render).
  const [spoken, setSpoken] = useState('')
  const lastLine = useRef(line)
  useEffect(() => {
    if (lastLine.current !== line) {
      lastLine.current = line
      setSpoken(line)
    }
  }, [line])
  return (
    <div
      data-light-row
      className="mt-2 flex flex-wrap items-center gap-x-4 border-b border-border"
    >
      <p aria-hidden="true" className="m-0 min-w-[13.5em] py-2.5 text-sm">
        <span className="font-semibold">{shelf3dLight.lead}</span>{' '}
        {shelf3dLight.current(choice, preset)}
      </p>
      {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus -- a radiogroup with roving tabIndex: the checked radio (a button inside) takes focus, not this wrapper; the handler only moves it */}
      <div
        role="radiogroup"
        aria-label={shelf3dLight.label}
        onKeyDown={onKeyDown}
        className="flex min-w-[min(100%,340px)] max-w-[460px] flex-1"
      >
        {LIGHT_CHOICES.map((value, index) => {
          const checked = value === choice
          return (
            <button
              key={value}
              ref={(node) => {
                radios.current[index] = node
              }}
              type="button"
              role="radio"
              data-light-option={value}
              aria-checked={checked}
              aria-label={
                value === 'auto' ? shelf3dLight.autoName(preset) : undefined
              }
              tabIndex={checked ? 0 : -1}
              className={cn(
                TAB_LOOK,
                TAB_CHECKED,
                'min-h-11 flex-1 px-1.5 py-0',
              )}
              onClick={() => choose(index)}
            >
              {shelf3dLight.names[value]}
            </button>
          )
        })}
      </div>
      <p className="sr-only" aria-live="polite">
        {spoken}
      </p>
    </div>
  )
}
