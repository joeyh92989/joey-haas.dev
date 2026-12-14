import '@testing-library/jest-dom'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import RoomRail from './RoomRail.jsx'

const sections = [
  { id: 'platform-nintendo-switch', label: 'Nintendo Switch', count: 63 },
  { id: 'platform-nintendo-64', label: 'Nintendo 64', count: 31 },
  { id: 'mixed', label: 'Mixed', count: 1 },
]

function setup(props = {}) {
  const onTarget = vi.fn()
  render(
    <RoomRail
      sections={sections}
      target={null}
      onTarget={onTarget}
      playing={{ title: 'Hades' }}
      cartridge={{ title: 'Body Harvest' }}
      {...props}
    />,
  )
  return { onTarget }
}

describe('RoomRail', () => {
  it('is a labelled nav with a Games group and a room group', () => {
    setup()
    const nav = screen.getByRole('navigation', {
      name: 'Zoom to a place in the room',
    })
    const groups = within(nav).getAllByRole('group')
    expect(groups.map((g) => g.getAttribute('aria-labelledby'))).toEqual([
      'shelf3d-rail-games',
      'shelf3d-rail-room',
    ])
    expect(
      within(groups[0])
        .getAllByRole('button')
        .map((b) => b.getAttribute('data-rail-id')),
    ).toEqual(['all', ...sections.map((s) => s.id)])
    expect(
      within(groups[1])
        .getAllByRole('button')
        .map((b) => b.getAttribute('data-rail-id')),
    ).toEqual(['room', 'tv', 'n64', 'board'])
  })

  it('is 168 px wide, with no dock, snow scene or rug entry', () => {
    setup()
    expect(screen.getByRole('navigation')).toHaveClass('w-[168px]')
    expect(screen.queryByText(/Switch dock|Snow scene|Rug build/)).toBeNull()
  })

  it('adds extra room entries after the tally board', () => {
    setup({ extraRoomEntries: [{ id: 'want', label: 'Want list' }] })
    const ids = [...document.querySelectorAll('[data-rail-id]')].map((b) =>
      b.getAttribute('data-rail-id'),
    )
    expect(ids.slice(-2)).toEqual(['board', 'want'])
  })

  it('shows each section with its count', () => {
    setup()
    expect(
      screen.getByRole('button', { name: 'Nintendo 64, 31 games' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Nintendo Switch, 63 games' }),
    ).toBeInTheDocument()
  })

  it('repeats the TV and the console in text', () => {
    setup()
    expect(screen.getByText('Now playing: Hades')).toBeInTheDocument()
    expect(screen.getByText('In the console: Body Harvest')).toBeInTheDocument()
  })

  it('has no note for a TV with nothing playing or a console with no game', () => {
    setup({ playing: null, cartridge: null })
    expect(screen.queryByText(/Now playing/)).toBeNull()
    expect(screen.queryByText(/In the console/)).toBeNull()
    expect(screen.getByRole('button', { name: 'TV' })).toBeInTheDocument()
  })

  it('names the tally board with its figures as text', () => {
    setup({
      figures: {
        owned: 109,
        finished: 64,
        finishedOwned: 58,
        finishedThisYear: 9,
      },
    })
    expect(
      screen.getByRole('button', { name: /^Tally board/ }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('109 owned, 58 of them finished, 9 this year'),
    ).toBeInTheDocument()
  })

  it('has no note on the tally board before the figures arrive', () => {
    setup()
    expect(screen.queryByText(/owned,/)).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Tally board' }),
    ).toBeInTheDocument()
  })

  it('marks the whole room current with no target', () => {
    setup({ target: null })
    expect(screen.getByRole('button', { name: 'Whole room' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(document.querySelectorAll('[aria-current]')).toHaveLength(1)
  })

  it('marks the target current, and only it', () => {
    setup({ target: 'n64' })
    const current = document.querySelectorAll('[aria-current]')
    expect(current).toHaveLength(1)
    expect(current[0]).toHaveAttribute('data-rail-id', 'n64')
    setup({ target: 'platform-nintendo-64' })
    expect(
      document.querySelector('[aria-current][data-rail-id^="platform"]'),
    ).not.toBeNull()
  })

  it('calls onTarget with the id, and null for the whole room', () => {
    const { onTarget } = setup({ target: 'tv' })
    fireEvent.click(screen.getByRole('button', { name: /^Console/ }))
    expect(onTarget).toHaveBeenLastCalledWith('n64')
    fireEvent.click(screen.getByRole('button', { name: 'Whole room' }))
    expect(onTarget).toHaveBeenLastCalledWith(null)
    fireEvent.click(screen.getByRole('button', { name: 'All games' }))
    expect(onTarget).toHaveBeenLastCalledWith('all')
    fireEvent.click(screen.getByRole('button', { name: /Nintendo 64/ }))
    expect(onTarget).toHaveBeenLastCalledWith('platform-nintendo-64')
  })

  it('every entry is a real button', () => {
    setup()
    for (const b of screen.getAllByRole('button')) {
      expect(b.tagName).toBe('BUTTON')
      expect(b).toHaveAttribute('type', 'button')
    }
  })

  it('says the TV shows the Daily when nothing is played and the Daily can be (#855)', () => {
    setup({ playing: null, daily: true })
    expect(screen.getByRole('button', { name: /^TV/ })).toHaveTextContent(
      'Nothing on; today’s Daily',
    )
  })

  it('has no TV note with nothing played and no Daily, and the game’s while one is on', () => {
    setup({ playing: null, daily: false })
    expect(screen.getByRole('button', { name: /^TV/ })).toHaveTextContent(
      /^TV$/,
    )
    cleanup()
    setup({ daily: true })
    expect(screen.getByRole('button', { name: /^TV/ })).toHaveTextContent(
      'Now playing: Hades',
    )
  })
})
