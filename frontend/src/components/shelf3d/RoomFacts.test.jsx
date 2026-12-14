import '@testing-library/jest-dom'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import RoomFacts from './RoomFacts.jsx'

afterEach(cleanup)

const figures = { owned: 109, finishedOwned: 58, finishedThisYear: 9 }

describe('RoomFacts', () => {
  it('shows each row under the In the room heading', () => {
    render(
      <MemoryRouter>
        <RoomFacts
          playing={{ title: 'Celeste' }}
          cartridge={{ title: 'Body Harvest' }}
          figures={figures}
        />
      </MemoryRouter>,
    )
    const block = screen.getByRole('region', { name: 'In the room' })
    expect(block).toHaveTextContent('Now playing')
    expect(block).toHaveTextContent('Celeste')
    expect(block).toHaveTextContent('In the console')
    expect(block).toHaveTextContent('Body Harvest')
    expect(block).toHaveTextContent(
      '109 owned, 58 of them finished, 9 this year',
    )
  })

  it('leaves out a row with no value', () => {
    render(
      <MemoryRouter>
        <RoomFacts playing={{ title: 'Celeste' }} />
      </MemoryRouter>,
    )
    const block = screen.getByRole('region', { name: 'In the room' })
    expect(block).toHaveTextContent('Celeste')
    expect(block).not.toHaveTextContent('In the console')
    expect(block).not.toHaveTextContent('owned')
  })

  it('renders nothing when every value is missing', () => {
    const { container } = render(
      <MemoryRouter>
        <RoomFacts />
      </MemoryRouter>,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('links the games and the tally board when given a path builder', () => {
    render(
      <MemoryRouter>
        <RoomFacts
          playing={{ id: 'a', title: 'Celeste' }}
          cartridge={{ id: 'b', title: 'Body Harvest' }}
          figures={figures}
          linkFor={(g) => `/shelf/games/${g.id}?from=x`}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: 'Celeste' })).toHaveAttribute(
      'href',
      '/shelf/games/a?from=x',
    )
    expect(screen.getByRole('link', { name: 'Body Harvest' })).toHaveAttribute(
      'href',
      '/shelf/games/b?from=x',
    )
    expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'href',
      '/shelf/games#overview',
    )
  })

  it('says the TV shows today’s Daily, with the link, when nothing is played (#855)', () => {
    render(
      <MemoryRouter>
        <RoomFacts daily cartridge={{ title: 'Body Harvest' }} />
      </MemoryRouter>,
    )
    const block = screen.getByRole('region', { name: 'In the room' })
    expect(block).toHaveTextContent('Now playing')
    expect(block).toHaveTextContent('Nothing on; today’s Daily')
    expect(screen.getByRole('link', { name: 'today’s Daily' })).toHaveAttribute(
      'href',
      '/daily',
    )
  })

  it('names the game, not the Daily, while one is played', () => {
    render(
      <MemoryRouter>
        <RoomFacts daily playing={{ title: 'Celeste' }} />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('link', { name: 'today’s Daily' })).toBeNull()
    expect(screen.getByRole('region')).toHaveTextContent('Celeste')
  })

  it('offers Show N64 games beside the console’s game, as a toggle (#855)', () => {
    const onToggle = vi.fn()
    const { rerender } = render(
      <MemoryRouter>
        <RoomFacts
          cartridge={{ title: 'Body Harvest' }}
          n64={{ pressed: false, onToggle }}
        />
      </MemoryRouter>,
    )
    const toggle = screen.getByRole('button', { name: 'Show N64 games' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    // A 44 px target: the facts show on phones and touch screens.
    expect(toggle).toHaveClass('min-h-11')
    fireEvent.click(toggle)
    expect(onToggle).toHaveBeenCalledTimes(1)
    rerender(
      <MemoryRouter>
        <RoomFacts
          cartridge={{ title: 'Body Harvest' }}
          n64={{ pressed: true, onToggle }}
        />
      </MemoryRouter>,
    )
    expect(
      screen.getByRole('button', { name: 'Show N64 games' }),
    ).toHaveAttribute('aria-pressed', 'true')
  })

  it('has no N64 toggle without n64', () => {
    render(
      <MemoryRouter>
        <RoomFacts cartridge={{ title: 'Body Harvest' }} />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('button', { name: 'Show N64 games' })).toBeNull()
  })

  it('keeps the N64 toggle when no N64 game has a cover for the cartridge', () => {
    render(
      <MemoryRouter>
        <RoomFacts n64={{ pressed: false, onToggle: vi.fn() }} />
      </MemoryRouter>,
    )
    expect(
      screen.getByRole('button', { name: 'Show N64 games' }),
    ).toBeInTheDocument()
  })
})
