import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../../lib/axe.test-util.js'
import ShelfList from './ShelfList.jsx'

const items = [
  { id: 'a', title: 'Alpha', status: 'finished', type: 'game' },
  { id: 'b', title: 'Bravo', status: 'active', type: 'game' },
  { id: 'c', title: 'Charlie', status: 'backlog', type: 'game' },
]
const numbers = new Map([
  ['a', 1],
  ['b', 2],
  ['c', 3],
])

function setup(props = {}) {
  const onSelect = vi.fn()
  const onOpen = vi.fn()
  const view = render(
    <ShelfList
      items={items}
      numbers={numbers}
      selectedId="b"
      onSelect={onSelect}
      onOpen={onOpen}
      {...props}
    />,
  )
  return { onSelect, onOpen, ...view }
}

describe('ShelfList', () => {
  it('renders an option per item with number, title and status word', () => {
    setup()
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(3)
    expect(options[0]).toHaveTextContent('No. 001')
    expect(options[0]).toHaveTextContent('Alpha')
    expect(options[0]).toHaveTextContent('Finished')
    expect(options[1]).toHaveTextContent('Playing')
  })

  it('names each option with its number, title and status', () => {
    setup()
    expect(
      screen.getByRole('option', { name: 'No. 001, Alpha, Finished' }),
    ).toBeInTheDocument()
  })

  it('marks the selection and points activedescendant at it', () => {
    setup()
    const options = screen.getAllByRole('option')
    expect(options[1]).toHaveAttribute('aria-selected', 'true')
    expect(options[0]).toHaveAttribute('aria-selected', 'false')
    const box = screen.getByRole('listbox')
    expect(box).toHaveAttribute('aria-activedescendant', options[1].id)
    expect(options[1].id).toBeTruthy()
  })

  it('has no activedescendant without a selection', () => {
    setup({ selectedId: null })
    expect(screen.getByRole('listbox')).not.toHaveAttribute(
      'aria-activedescendant',
    )
  })

  it('moves the selection with arrows, Home and End, clamped', () => {
    const { onSelect, rerender } = setup()
    const box = screen.getByRole('listbox')
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(onSelect).toHaveBeenLastCalledWith('c')
    fireEvent.keyDown(box, { key: 'ArrowUp' })
    expect(onSelect).toHaveBeenLastCalledWith('a')
    fireEvent.keyDown(box, { key: 'Home' })
    expect(onSelect).toHaveBeenLastCalledWith('a')
    fireEvent.keyDown(box, { key: 'End' })
    expect(onSelect).toHaveBeenLastCalledWith('c')
    onSelect.mockClear()
    rerender(
      <ShelfList
        items={items}
        numbers={numbers}
        selectedId="c"
        onSelect={onSelect}
        onOpen={() => {}}
      />,
    )
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('selects the first item on ArrowDown with no selection', () => {
    const { onSelect } = setup({ selectedId: null })
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowDown' })
    expect(onSelect).toHaveBeenCalledWith('a')
  })

  it('opens on Enter', () => {
    const { onOpen } = setup()
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Enter' })
    expect(onOpen).toHaveBeenCalledWith('b')
  })

  it('selects on click', () => {
    const { onSelect } = setup()
    fireEvent.click(screen.getAllByRole('option')[2])
    expect(onSelect).toHaveBeenCalledWith('c')
  })

  it('has no axe violations', async () => {
    const { container } = setup()
    expect(await axeViolations(container)).toEqual([])
  })

  it('scrolls only its own container, never the window', () => {
    const scrollTo = vi.fn()
    const scrollIntoView = vi.fn()
    window.scrollTo = scrollTo
    Element.prototype.scrollIntoView = scrollIntoView
    const { rerender } = setup({ selectedId: 'a' })
    const list = screen.getByRole('listbox')
    Object.defineProperty(list, 'clientHeight', {
      value: 100,
      configurable: true,
    })
    for (const o of screen.getAllByRole('option')) {
      const n = ['a', 'b', 'c'].indexOf(o.id.replace('shelf3d-option-', ''))
      Object.defineProperty(o, 'offsetTop', {
        value: n * 60,
        configurable: true,
      })
      Object.defineProperty(o, 'offsetHeight', {
        value: 60,
        configurable: true,
      })
    }
    list.scrollTop = 0
    rerender(
      <ShelfList
        items={items}
        numbers={numbers}
        selectedId="c"
        onSelect={vi.fn()}
      />,
    )
    // option c spans 120..180; viewport 0..100 -> bottom aligns at 80
    expect(list.scrollTop).toBe(80)
    expect(scrollTo).not.toHaveBeenCalled()
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('never reads "No. undefined" for a missing number', () => {
    setup({ numbers: new Map() })
    for (const o of screen.getAllByRole('option')) {
      expect(o.getAttribute('aria-label')).not.toMatch(/undefined/)
    }
  })
})
