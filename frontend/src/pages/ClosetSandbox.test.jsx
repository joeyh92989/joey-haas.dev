import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import data from '../content/closet-sandbox.json'
import { CLOSET_SANDBOX as copy } from '../content/closetSandbox.js'
import { axeViolations } from '../lib/axe.test-util.js'
import { START_DAY, viewDay } from '../lib/sandbox.js'
import ClosetSandbox from './ClosetSandbox.jsx'

const media = vi.hoisted(() => ({ narrow: false }))
vi.mock('../lib/useMediaQuery.js', () => ({
  useMediaQuery: () => media.narrow,
}))

const at = (day) => viewDay(data, { ...START_DAY, ...day })
const said = (day, clampNote = '') => {
  const view = at(day)
  return copy.announcement({
    clampNote,
    sentence: view.sentence,
    names: view.outfits[0].map((p) => p.name),
  })
}
const press = (name) => userEvent.click(screen.getByRole('button', { name }))
const warmer = copy.controls.warmer(copy.controls.morning, 5)
const colder = copy.controls.colder(copy.controls.morning, 5)

beforeEach(() => {
  media.narrow = false
})

describe('/shelf/closet', () => {
  it('opens on the starting day, titled, with nothing announced', () => {
    render(<ClosetSandbox />)
    expect(document.title).toBe(`${copy.title} · My Shelf`)
    expect(
      screen.getByRole('heading', { level: 1, name: copy.title }),
    ).toBeInTheDocument()
    expect(screen.getByText(copy.lede(data.pieces.length))).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 2, name: at({}).sentence }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('group', { name: copy.controls.morning }),
    ).toHaveTextContent(copy.temperature(40))
    expect(
      screen.getByRole('group', { name: copy.controls.afternoon }),
    ).toHaveTextContent(copy.temperature(60))
    expect(
      screen.getByRole('radio', { name: copy.occasions.office }),
    ).toBeChecked()
    expect(
      screen.getByRole('button', { name: copy.controls.byBike }),
    ).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('lists the outfit, the other two choices and every piece', () => {
    render(<ClosetSandbox />)
    const outfit = screen.getByRole('list', { name: copy.result.ariaLabel })
    const [first] = at({}).outfits
    expect(within(outfit).getAllByRole('listitem')).toHaveLength(first.length)
    for (const piece of first) expect(outfit).toHaveTextContent(piece.name)
    for (const name of [copy.result.second, copy.result.third])
      expect(screen.getByRole('heading', { name })).toBeInTheDocument()
    for (const piece of data.pieces)
      expect(screen.getAllByText(piece.name).length).toBeGreaterThan(0)
    expect(
      screen.getByText(copy.wardrobeNote(data.pieces.length)),
    ).toBeInTheDocument()
  })

  it('rules the linen shirt out of a cold morning, in words', () => {
    render(<ClosetSandbox />)
    const linen = screen.getByText('Linen shirt').closest('li')
    expect(linen).toHaveAttribute('data-status', 'out')
    expect(linen).toHaveTextContent(copy.mark.ruledOut('season'))
    expect(linen).toHaveTextContent(
      copy.out.season({ min: data.constants.linen_min_low }),
    )
  })

  it('announces one line for each change, in one status region', async () => {
    render(<ClosetSandbox />)
    await press(warmer)
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent(said({ low: 45 }))
    await userEvent.click(
      screen.getByRole('radio', { name: copy.occasions.event }),
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      said({ low: 45, occasion: 'event' }),
    )
    const before = screen.getByRole('status').firstChild
    await press(copy.controls.byBike)
    expect(screen.getByRole('status')).toHaveTextContent(
      said({ low: 45, occasion: 'event', bike: true }),
    )
    // A new node each time, so an unchanged line is still read.
    expect(screen.getByRole('status').firstChild).not.toBe(before)
  })

  it('takes the afternoon along, and says so', async () => {
    render(<ClosetSandbox />)
    for (let i = 0; i < 5; i++) await press(warmer)
    const note = copy.clamp.afternoonRaised(65)
    expect(screen.getByText(note)).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      said({ low: 65, high: 65 }, note),
    )
    await press(copy.controls.byBike)
    expect(screen.queryByText(note)).not.toBeInTheDocument()
  })

  it('disables a stepper at the end and moves focus to the other way', async () => {
    render(<ClosetSandbox />)
    for (let i = 0; i < 8; i++) await press(colder)
    expect(screen.getByRole('button', { name: colder })).toBeDisabled()
    expect(screen.getByRole('button', { name: warmer })).toHaveFocus()
  })

  it('has no accessibility violations', async () => {
    const { container } = render(<ClosetSandbox />)
    expect(await axeViolations(container)).toEqual([])
  })
})

describe('the phone dock', () => {
  function scrollPast(bottom) {
    vi.spyOn(
      screen.getByTestId('day-slot'),
      'getBoundingClientRect',
    ).mockReturnValue({ bottom })
    fireEvent.scroll(window)
  }
  const height = () =>
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120)

  it('docks once scrolled past, opens, closes on Escape and pads the page', async () => {
    media.narrow = true
    const spy = height()
    const { unmount } = render(<ClosetSandbox />)
    expect(
      screen.queryByRole('button', { name: copy.dock.change }),
    ).not.toBeInTheDocument()
    scrollPast(-1)
    expect(document.body.style.paddingBottom).toBe('120px')
    expect(screen.getByText(copy.dock.summary(START_DAY))).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: warmer }),
    ).not.toBeInTheDocument()

    await press(copy.dock.change)
    const done = screen.getByRole('button', { name: copy.dock.done })
    expect(done).toHaveAttribute('aria-expanded', 'true')
    await press(warmer)
    await userEvent.keyboard('{Escape}')
    const change = screen.getByRole('button', { name: copy.dock.change })
    expect(change).toHaveAttribute('aria-expanded', 'false')
    expect(change).toHaveFocus()

    scrollPast(200)
    expect(document.body.style.paddingBottom).toBe('')
    scrollPast(-1)
    unmount()
    expect(document.body.style.paddingBottom).toBe('')
    expect(document.documentElement.style.scrollPaddingBottom).toBe('')
    spy.mockRestore()
  })

  it('never docks on a wide screen', () => {
    render(<ClosetSandbox />)
    scrollPast(-1)
    expect(
      screen.queryByRole('button', { name: copy.dock.change }),
    ).not.toBeInTheDocument()
  })
})
