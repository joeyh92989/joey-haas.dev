import '@testing-library/jest-dom'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import KitchenRecipe from './KitchenRecipe.jsx'
import { axeViolations } from '../lib/axe.test-util.js'
import { recipeBySlug } from '../content/kitchen.js'

const CORN = 'cast-iron-skillet-cornbread'
const NOODLES = 'weeknight-chili-crisp-noodles'
const CHICKPEAS = 'sheet-pan-harissa-chickpeas-and-carrots'

let sentinel
let request

function stubWakeLock(impl) {
  sentinel = {
    released: false,
    release: vi.fn(() => {
      sentinel.released = true
      return Promise.resolve()
    }),
  }
  request = vi.fn(impl ?? (() => Promise.resolve(sentinel)))
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: { request },
  })
}

function renderRecipe(slug = CORN) {
  return render(
    <MemoryRouter initialEntries={[`/kitchen/${slug}`]}>
      <Routes>
        <Route path="/kitchen/:slug" element={<KitchenRecipe />} />
      </Routes>
      <Link to={`/kitchen/${CHICKPEAS}`}>go chickpeas</Link>
    </MemoryRouter>,
  )
}

const flush = () => act(async () => {})
const chip = (name) => screen.getByRole('button', { name })
const flourRow = () => screen.getByText('all-purpose flour').closest('li')
const cookToggle = () => chip('Cook mode')
const makesTile = () => screen.getByText('Makes').parentElement
const wakeStatus = () => screen.getByText(/couldn’t keep the screen awake/)

beforeEach(() => {
  sessionStorage.clear()
  stubWakeLock()
})
afterEach(() => {
  cleanup()
  delete navigator.wakeLock
  sessionStorage.clear()
})

describe('KitchenRecipe', () => {
  it('sets the title and has one h1', () => {
    renderRecipe()
    expect(document.title).toBe(
      'Cast-Iron Skillet Cornbread · Kitchen · Joey Haas',
    )
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'Kitchen' })).toHaveAttribute(
      'href',
      '/kitchen',
    )
  })

  it('has 1x pressed by default; 2x scales a row and the servings', () => {
    renderRecipe()
    expect(chip('1×')).toHaveAttribute('aria-pressed', 'true')
    expect(flourRow()).toHaveTextContent('1 cup')
    expect(within(makesTile()).getByText('8')).toBeInTheDocument()
    fireEvent.click(chip('2×'))
    expect(chip('2×')).toHaveAttribute('aria-pressed', 'true')
    expect(chip('1×')).toHaveAttribute('aria-pressed', 'false')
    expect(flourRow()).toHaveTextContent('2 cups')
    expect(within(makesTile()).getByText('16')).toBeInTheDocument()
  })

  it('keeps the pressed chip pressed when pressed again', () => {
    renderRecipe()
    fireEvent.click(chip('1×'))
    expect(chip('1×')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(chip('Imperial'))
    expect(chip('Imperial')).toHaveAttribute('aria-pressed', 'true')
  })

  it('Metric turns a cup row into grams', () => {
    renderRecipe()
    fireEvent.click(chip('Metric'))
    expect(chip('Metric')).toHaveAttribute('aria-pressed', 'true')
    expect(flourRow()).toHaveTextContent('120 g')
    expect(flourRow()).not.toHaveTextContent('cup')
  })

  it('names each chip row by its visible label', () => {
    renderRecipe()
    for (const name of ['Scale', 'Units'])
      expect(screen.getByRole('group', { name })).toBeInTheDocument()
  })

  it('announces Cook mode once: the button carries the name, no group', () => {
    renderRecipe()
    expect(screen.queryByRole('group', { name: 'Cook mode' })).toBeNull()
    expect(screen.getAllByText('Cook mode')).toHaveLength(2)
    const label = screen
      .getAllByText('Cook mode')
      .find((el) => el.tagName !== 'BUTTON')
    expect(label).toHaveAttribute('aria-hidden', 'true')
  })

  it('mounts the progress status before Cook mode turns on', async () => {
    renderRecipe()
    const before = screen.getAllByRole('status')
    expect(before).toHaveLength(2)
    expect(before.every((el) => el.textContent === '')).toBe(true)
    fireEvent.click(cookToggle())
    await flush()
    const after = screen.getAllByRole('status')
    expect(after).toHaveLength(2)
    expect(before.every((el) => after.includes(el))).toBe(true)
    expect(
      after.some((el) => /^0 of \d+ steps done$/.test(el.textContent)),
    ).toBe(true)
  })

  it('Cook mode toggles, shows checkboxes and holds the wake lock', async () => {
    renderRecipe()
    expect(cookToggle()).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    fireEvent.click(cookToggle())
    await flush()
    expect(cookToggle()).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('checkbox')).toHaveLength(
      recipeBySlug(CORN).steps.length,
    )
    expect(request).toHaveBeenCalledWith('screen')
    expect(screen.getByRole('button', { name: 'Start over' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  })

  it('releases the sentinel when Cook mode goes off', async () => {
    renderRecipe()
    fireEvent.click(cookToggle())
    await flush()
    fireEvent.click(cookToggle())
    await flush()
    expect(sentinel.release).toHaveBeenCalled()
  })

  it('ticking a step updates the progress line and sessionStorage', async () => {
    renderRecipe()
    fireEvent.click(cookToggle())
    await flush()
    const total = recipeBySlug(CORN).steps.length
    expect(screen.getByText(`0 of ${total} steps done`)).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('checkbox')[0])
    expect(screen.getByText(`1 of ${total} steps done`)).toBeInTheDocument()
    expect(JSON.parse(sessionStorage.getItem(`kitchen:steps:${CORN}`))).toEqual(
      [recipeBySlug(CORN).steps[0].id],
    )
  })

  it('starts in Cook mode with the box ticked after a remount', async () => {
    sessionStorage.setItem(
      `kitchen:steps:${CORN}`,
      JSON.stringify([recipeBySlug(CORN).steps[1].id]),
    )
    renderRecipe()
    await flush()
    expect(cookToggle()).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('checkbox')[1]).toBeChecked()
  })

  it('Start over clears the ticks', async () => {
    sessionStorage.setItem(
      `kitchen:steps:${CORN}`,
      JSON.stringify([recipeBySlug(CORN).steps[0].id]),
    )
    renderRecipe()
    await flush()
    const startOver = screen.getByRole('button', { name: 'Start over' })
    startOver.focus()
    fireEvent.click(startOver)
    expect(screen.getAllByRole('checkbox')[0]).not.toBeChecked()
    expect(sessionStorage.getItem(`kitchen:steps:${CORN}`)).toBeNull()
    expect(startOver).toHaveAttribute('aria-disabled', 'true')
    expect(document.activeElement).toBe(startOver)
    fireEvent.click(startOver)
    expect(screen.getAllByRole('checkbox')[0]).not.toBeChecked()
  })

  it('does not count a stale stored step id', async () => {
    sessionStorage.setItem(
      `kitchen:steps:${CORN}`,
      JSON.stringify(['gone', 'also-gone']),
    )
    renderRecipe()
    await flush()
    expect(cookToggle()).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(cookToggle())
    const total = recipeBySlug(CORN).steps.length
    expect(screen.getByText(`0 of ${total} steps done`)).toBeInTheDocument()
  })

  it('says so when there is no wake lock, and Cook mode still works', async () => {
    delete navigator.wakeLock
    renderRecipe()
    expect(screen.queryByText(/couldn’t keep the screen awake/)).toBeNull()
    fireEvent.click(cookToggle())
    await flush()
    expect(wakeStatus()).toHaveAttribute('role', 'status')
    expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0)
  })

  it('says so when the request is refused', async () => {
    stubWakeLock(() =>
      Promise.reject(
        Object.assign(new Error('no'), { name: 'NotAllowedError' }),
      ),
    )
    renderRecipe()
    fireEvent.click(cookToggle())
    await flush()
    expect(
      screen.getByText('Your browser couldn’t keep the screen awake.'),
    ).toBeInTheDocument()
    expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0)
  })

  it('renders Not found for an unknown slug, never asking for a wake lock', async () => {
    renderRecipe('nope')
    await flush()
    expect(
      screen.getByRole('heading', { level: 1, name: 'Not found' }),
    ).toBeInTheDocument()
    expect(document.title).toBe('Not found · Joey Haas')
    expect(request).not.toHaveBeenCalled()
  })

  it('resets scale and Cook mode when moving to another recipe', async () => {
    renderRecipe()
    fireEvent.click(chip('2×'))
    fireEvent.click(cookToggle())
    await flush()
    fireEvent.click(screen.getByRole('link', { name: 'go chickpeas' }))
    await flush()
    expect(chip('1×')).toHaveAttribute('aria-pressed', 'true')
    expect(cookToggle()).toHaveAttribute('aria-pressed', 'false')
  })

  it('shows Notes for the cornbread and not for the chickpeas', () => {
    renderRecipe(CORN)
    expect(
      screen.getByRole('heading', { level: 2, name: 'Notes' }),
    ).toBeInTheDocument()
    // A class constant imported from the wrong module is undefined in Vitest
    // and only fails in the browser: the notes keep their bullets.
    const notes = screen.getByText(/overmix/).closest('ul')
    expect(notes.className).toContain('list-disc')
    expect(document.querySelector('[class~="undefined"]')).toBeNull()
    cleanup()
    renderRecipe(CHICKPEAS)
    expect(screen.queryByRole('heading', { name: 'Notes' })).toBeNull()
  })

  it('reads 1 bowl for the noodles at 0.5x', () => {
    renderRecipe(NOODLES)
    fireEvent.click(chip('0.5×'))
    const makes = makesTile()
    expect(within(makes).getByText('1')).toBeInTheDocument()
    expect(within(makes).getByText('bowl')).toBeInTheDocument()
  })

  it('gives every button the tap-phone class', async () => {
    renderRecipe()
    fireEvent.click(cookToggle())
    await flush()
    for (const b of screen.getAllByRole('button'))
      expect(b).toHaveClass('tap-phone')
  })

  it('marks print-hidden parts', async () => {
    const { container } = renderRecipe()
    fireEvent.click(cookToggle())
    await flush()
    expect(container.querySelector('.kitchen')).not.toBeNull()
    expect(
      screen
        .getByRole('button', { name: 'Start over' })
        .closest('[data-print]'),
    ).toHaveAttribute('data-print', 'hide')
    expect(cookToggle().closest('[data-print]')).toHaveAttribute(
      'data-print',
      'hide',
    )
  })

  it('has no axe violations, Cook mode off and on', async () => {
    const { container } = renderRecipe()
    expect(await axeViolations(container)).toEqual([])
    fireEvent.click(cookToggle())
    await flush()
    fireEvent.click(screen.getAllByRole('checkbox')[0])
    expect(await axeViolations(container)).toEqual([])
  })
})
