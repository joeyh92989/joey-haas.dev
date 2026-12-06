import '@testing-library/jest-dom'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  SelectionProvider,
  useShelfSelectionActions,
} from './SelectionContext.jsx'
import { WallCard, WallHeader, WallKeys } from './CoverWallUi.jsx'
import { layoutWall, wallGame } from './room/coverWall.js'

const items = Array.from({ length: 40 }, (_, i) => ({
  id: `g${i}`,
  title: `Game ${i}`,
  status: i === 1 ? 'finished' : 'backlog',
  rating: i === 1 ? 9 : null,
  favorite: i === 1,
  year: 2001,
  creator: 'Studio',
}))
const numbers = new Map(items.map((item, i) => [item.id, i + 1]))
const wallAt = (page = 0) =>
  layoutWall({
    games: items.map((item) => wallGame(item.id, [1, 1.8, 1.4])),
    aspect: 16 / 9,
    page,
  })

describe('WallHeader', () => {
  it('names the section, counts it and turns the page', () => {
    const onPage = vi.fn()
    render(
      <WallHeader
        name="Switch"
        total={40}
        page={0}
        pages={2}
        onPage={onPage}
      />,
    )
    expect(screen.getByText('Switch')).toBeInTheDocument()
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(onPage).toHaveBeenCalledWith(1)
  })

  it('says no page count for one page, and disables Next at the end', () => {
    render(
      <WallHeader name="N64" total={7} page={0} pages={1} onPage={() => {}} />,
    )
    expect(screen.queryByText(/Page/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()
  })
})

function Keys({
  page = 0,
  onOpen = () => {},
  onRing = () => {},
  disabled = false,
}) {
  const wall = wallAt(page)
  const [focusId, setFocusId] = useState(null)
  const [at, setAt] = useState(page)
  const shown = at === page ? wall : wallAt(at)
  return (
    <WallKeys
      wall={shown}
      name="Switch"
      items={items}
      numbers={numbers}
      focusId={focusId}
      disabled={disabled}
      onFocus={(id, next) => {
        setFocusId(id)
        setAt(next)
      }}
      onOpen={onOpen}
      onRing={onRing}
    />
  )
}

describe('WallKeys', () => {
  it('is one labelled tab stop that turns the ring on and off with focus', () => {
    const onRing = vi.fn()
    render(<Keys onRing={onRing} />)
    const keys = screen.getByRole('group', { name: /Switch: \d+ covers/ })
    expect(keys).toHaveAttribute('tabindex', '0')
    act(() => keys.focus())
    expect(onRing).toHaveBeenLastCalledWith(true)
    act(() => keys.blur())
    expect(onRing).toHaveBeenLastCalledWith(false)
  })

  it('starts the highlight on the first cover and reads it as one polite line', () => {
    render(<Keys />)
    act(() => screen.getByRole('group').focus())
    const line = screen.getByRole('status')
    expect(line).toHaveTextContent('No. 001')
    expect(line).toHaveTextContent('Game 0')
  })

  it('moves along a ledge with the arrows and reads each', () => {
    render(<Keys />)
    const keys = screen.getByRole('group')
    act(() => keys.focus())
    fireEvent.keyDown(keys, { key: 'ArrowRight' })
    const line = screen.getByRole('status')
    expect(line).toHaveTextContent('Game 1')
    expect(line).toHaveTextContent('Finished')
    expect(line).toHaveTextContent('9')
  })

  it('turns the page on Page Down and Page Up', () => {
    render(<Keys />)
    const keys = screen.getByRole('group')
    act(() => keys.focus())
    fireEvent.keyDown(keys, { key: 'PageDown' })
    const second = wallAt(1).pageIds[1][0]
    const title = `Game ${Number(second.slice(1))},`
    expect(screen.getByRole('status')).toHaveTextContent(title)
    fireEvent.keyDown(keys, { key: 'PageUp' })
    expect(screen.getByRole('status')).toHaveTextContent('Game 0,')
  })

  it('opens the highlighted cover on Enter and Space, and nothing without one', () => {
    const onOpen = vi.fn()
    render(<Keys onOpen={onOpen} />)
    const keys = screen.getByRole('group')
    fireEvent.keyDown(keys, { key: 'Enter' })
    expect(onOpen).not.toHaveBeenCalled()
    act(() => keys.focus())
    fireEvent.keyDown(keys, { key: 'ArrowRight' })
    fireEvent.keyDown(keys, { key: 'Enter' })
    expect(onOpen).toHaveBeenLastCalledWith('g1')
    fireEvent.keyDown(keys, { key: ' ' })
    expect(onOpen).toHaveBeenCalledTimes(2)
  })

  it('ignores keys while a case is shown, and with a modifier', () => {
    const onOpen = vi.fn()
    const { rerender } = render(<Keys onOpen={onOpen} disabled />)
    const keys = screen.getByRole('group')
    act(() => keys.focus())
    fireEvent.keyDown(keys, { key: 'Enter' })
    expect(onOpen).not.toHaveBeenCalled()
    rerender(<Keys onOpen={onOpen} />)
    fireEvent.keyDown(keys, { key: 'ArrowRight', ctrlKey: true })
    expect(screen.getByRole('status')).not.toHaveTextContent('Game 1')
  })
})

function Card({ ring, focusId = 'g1' }) {
  const cardRef = { current: null }
  const ringRef = { current: null }
  return (
    <WallCard
      wall={wallAt()}
      items={items}
      numbers={numbers}
      focusId={focusId}
      ring={ring}
      cardRef={cardRef}
      ringRef={ringRef}
    />
  )
}

describe('WallCard', () => {
  it('shows the keyboard highlight while the ring is on, and clears it on blur', () => {
    const { container, rerender } = render(
      <SelectionProvider>
        <Card ring />
      </SelectionProvider>,
    )
    const card = () => container.querySelector('[data-wall-card]')
    expect(card()).toHaveAttribute('data-wall-card', 'g1')
    expect(card()).toHaveTextContent('Game 1')
    expect(card()).toHaveTextContent('Click to open')
    expect(card()).toHaveAttribute('aria-hidden', 'true')
    rerender(
      <SelectionProvider>
        <Card ring={false} />
      </SelectionProvider>,
    )
    expect(card()).toBeNull()
    expect(container).not.toHaveTextContent('Game 1')
  })

  it('follows the pointer hover over the keyboard', () => {
    function Hover() {
      const { hover } = useShelfSelectionActions()
      return <button onClick={() => hover('g5')}>hover</button>
    }
    const { container } = render(
      <SelectionProvider>
        <Hover />
        <Card ring />
      </SelectionProvider>,
    )
    fireEvent.click(screen.getByText('hover'))
    expect(container.querySelector('[data-wall-card]')).toHaveAttribute(
      'data-wall-card',
      'g5',
    )
  })
})
