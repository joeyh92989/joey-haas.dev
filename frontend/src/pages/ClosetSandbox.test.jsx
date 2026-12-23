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
    day: { ...START_DAY, ...day },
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
    ).toHaveTextContent('40°F')
    expect(
      screen.getByRole('group', { name: copy.controls.afternoon }),
    ).toHaveTextContent('60°F')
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
    expect(screen.getByRole('status')).toHaveTextContent('45° to 60° · Office.')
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

  const slotHeight = () => screen.getByTestId('day-slot').style.minHeight
  const toggle = () =>
    screen.getByRole('button', { name: new RegExp(copy.dock.change) })
  const office = () =>
    screen.getByRole('radio', { name: copy.occasions.office })

  it('hands focus to the card when a scroll takes the dock away', async () => {
    media.narrow = true
    render(<ClosetSandbox />)
    const radio = office()
    const focus = vi.spyOn(radio, 'focus')
    scrollPast(-1)
    toggle().focus()
    scrollPast(200)
    expect(radio).toHaveFocus()
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('starts over after the screen widens and narrows again', async () => {
    media.narrow = true
    const { rerender } = render(<ClosetSandbox />)
    scrollPast(-1)
    await press(copy.dock.change)
    media.narrow = false
    rerender(<ClosetSandbox />)
    // Focus was on the dock's button, which is gone.
    expect(office()).toHaveFocus()
    office().blur()
    media.narrow = true
    rerender(<ClosetSandbox />)
    scrollPast(-1)
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
  })

  it('measures the held place again on a resize, keeping the dock as it was', () => {
    media.narrow = true
    let natural = 300
    const spy = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockImplementation(function () {
        // The place has the card's height only while the card is in it.
        if (this.dataset.testid !== 'day-slot') return 120
        const card = this.firstElementChild
        return card.classList.contains('fixed') ? 0 : natural
      })
    render(<ClosetSandbox />)
    scrollPast(-1)
    expect(slotHeight()).toBe('300px')
    toggle().focus()
    natural = 180
    fireEvent.resize(window)
    expect(slotHeight()).toBe('180px')
    expect(toggle()).toHaveFocus()
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(
      screen.queryByRole('button', { name: warmer }),
    ).not.toBeInTheDocument()
    expect(document.body.style.paddingBottom).toBe('120px')
    spy.mockRestore()
  })

  /** Says whether the focused element shows a focus ring; jsdom cannot. */
  const focusRing = (shown) => {
    const real = Element.prototype.matches
    return vi
      .spyOn(Element.prototype, 'matches')
      .mockImplementation(function (selector) {
        return selector === ':focus-visible' ? shown : real.call(this, selector)
      })
  }

  it('docks closed after a tap, moving focus to the dock’s button', async () => {
    media.narrow = true
    const ring = focusRing(false)
    render(<ClosetSandbox />)
    await press(copy.controls.byBike)
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    scrollPast(-1)
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(toggle()).toHaveFocus()
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
    focus.mockRestore()
    ring.mockRestore()
  })

  it('docks open around a control reached by keyboard', async () => {
    media.narrow = true
    const ring = focusRing(true)
    render(<ClosetSandbox />)
    await press(copy.controls.byBike)
    const bike = screen.getByRole('button', { name: copy.controls.byBike })
    scrollPast(-1)
    expect(
      screen.getByRole('button', { name: copy.dock.done }),
    ).toHaveAttribute('aria-expanded', 'true')
    expect(bike).toHaveFocus()
    ring.mockRestore()
  })

  it('measures the card as it looks undocked, and keeps its scroll', () => {
    media.narrow = true
    const measured = []
    const card = () => screen.getByTestId('day-slot').firstElementChild
    const label = () => screen.getByText(copy.controls.gettingThere)
    const spy = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockImplementation(function () {
        if (this.dataset.testid === 'day-slot')
          measured.push({
            card: card().className,
            label: [...label().classList],
          })
        return 120
      })
    render(<ClosetSandbox />)
    const undocked = card().className
    scrollPast(-1)
    let scrolled = 40
    const scroll = vi.fn((value) => (scrolled = value))
    Object.defineProperty(card(), 'scrollTop', {
      get: () => scrolled,
      set: scroll,
    })
    measured.length = 0
    fireEvent.resize(window)
    expect(measured.at(-1).card).toBe(undocked)
    expect(undocked.split(' ')).toContain('border')
    expect(measured.at(-1).label).not.toContain('sr-only')
    expect(scroll).toHaveBeenCalledWith(40)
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
