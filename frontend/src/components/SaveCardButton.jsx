import { useEffect, useRef, useState } from 'react'
import { buttonVariants } from './ui/button-variants.js'
import { cx } from '../lib/cx.js'
import { libraryCard } from '../content/libraryCard.js'

const STATES = ['idle', 'working', 'done', 'failed']
const SAVED_FOR_MS = 2500

/** Saves a PNG blob as a file: an object URL on a temporary download link. */
function download(blob, fileName) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * "Save card": draws a Library Card and downloads it (#863).
 *
 * The drawing code is `lib/libraryCard.js`, loaded with `import()` on the first
 * press, so its bytes stay out of the entry chunk and the page chunks. `draw`
 * gets that module and returns `{ blob }`.
 *
 * The four labels sit stacked in one grid cell, so the button is as wide as the
 * longest and nothing around it moves. The accessible name stays "Save card"
 * in every state; the state is `aria-disabled` plus the live region. While drawing it is `aria-disabled`, not
 * `disabled`, so focus stays on it. The outcome goes to a polite live region.
 *
 * @param {object} props
 * @param {(mod: typeof import('../lib/libraryCard.js')) => Promise<{blob: Blob}>} props.draw
 * @param {string} props.fileName The downloaded file's name.
 * @param {string} [props.className]
 */
export default function SaveCardButton({ draw, fileName, className }) {
  const [state, setState] = useState('idle')
  const timer = useRef(null)
  const busy = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      clearTimeout(timer.current)
    }
  }, [])

  async function save() {
    if (busy.current) return
    busy.current = true
    clearTimeout(timer.current)
    setState('working')
    try {
      const mod = await import('../lib/libraryCard.js')
      const { blob } = await draw(mod)
      if (!mounted.current) return
      download(blob, fileName)
      setState('done')
      timer.current = setTimeout(() => setState('idle'), SAVED_FOR_MS)
    } catch (err) {
      console.warn('Save card failed', err)
      if (mounted.current) setState('failed')
    } finally {
      busy.current = false
    }
  }

  return (
    <>
      <button
        type="button"
        className={cx(
          'save-card',
          buttonVariants({
            variant: state === 'failed' ? 'outline' : 'quiet',
            size: 'sm',
          }),
          'max-[700px]:min-h-11 aria-disabled:cursor-progress aria-disabled:hover:border-muted-foreground aria-disabled:hover:bg-transparent',
          className,
        )}
        data-state={state}
        aria-disabled={state === 'working' ? 'true' : undefined}
        aria-label={libraryCard.labels.idle}
        onClick={save}
      >
        <span className="grid justify-items-center" aria-hidden="true">
          {STATES.map((name) => (
            <span
              key={name}
              data-label={name}
              className={cx(
                'col-start-1 row-start-1',
                name !== state && 'invisible',
              )}
            >
              {libraryCard.labels[name]}
            </span>
          ))}
        </span>
      </button>
      <span className="visually-hidden save-card-live" aria-live="polite">
        {libraryCard.announce[state]}
      </span>
    </>
  )
}
