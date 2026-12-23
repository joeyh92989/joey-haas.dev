import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import data from '../../content/closet-sandbox.json'
import { CLOSET_SANDBOX as copy } from '../../content/closetSandbox.js'
import { START_DAY, viewDay } from '../../lib/sandbox.js'
import Wardrobe from './Wardrobe.jsx'

const draw = (more) => {
  const day = { ...START_DAY, ...more }
  const view = viewDay(data, day)
  render(<Wardrobe view={view} day={day} constants={data.constants} />)
  return view
}

describe('Wardrobe', () => {
  it('heads each slot, and says why a layer is not needed', () => {
    const view = draw({ low: 70, high: 75 })
    for (const { slot } of view.slots)
      expect(
        screen.getByRole('region', { name: copy.slots[slot].plural }),
      ).toBeInTheDocument()
    const outer = screen.getByRole('region', { name: copy.slots.outer.plural })
    expect(outer).toHaveTextContent(copy.slotNotNeeded)
    expect(outer).toHaveTextContent(copy.layers.none(view.layers))
  })

  it('heads the slots, so they do not sit under the weather sentence', () => {
    draw({})
    const [first] = screen.getAllByRole('heading')
    expect(first.tagName).toBe('H2')
    expect(first).toHaveTextContent(copy.wardrobeHeading)
    expect(first).toHaveClass('sr-only')
  })

  it('says what was loosened, with the file’s numbers', () => {
    // The first day in the file that loosens a rule.
    const { temps, occasions } = data.inputs
    let found
    for (const occasion of occasions)
      for (const low of temps) {
        const view = viewDay(data, { ...START_DAY, occasion, low, high: 100 })
        const slot = view.slots.find((s) => s.loosened.length)
        if (slot) found ??= { day: { occasion, low, high: 100 }, slot }
      }
    draw(found.day)
    const { strict, used } = found.slot.range
    const steps = found.slot.loosened.map((step) =>
      step === 'formality'
        ? copy.loosened.stepFormality({
            lo: strict[0],
            hi: strict[1],
            lo2: used[0],
            hi2: used[1],
          })
        : copy.loosened.stepSeason,
    )
    const body = copy.loosened.body({
      min: data.constants.min_pool,
      plural: copy.slots[found.slot.slot].plural,
      steps: steps.join(copy.loosened.joiner),
    })
    expect(
      screen.getByRole('region', {
        name: copy.slots[found.slot.slot].plural,
      }),
    ).toHaveTextContent(`${copy.loosened.heading} ${body}`)
  })
})
