import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../lib/webgl.js', () => ({ hasWebGL: () => true }))
vi.mock('../components/shelf3d/Scene.jsx', () => ({
  default: () => <p>scene</p>,
}))

const games = [
  { id: 'a', slug: 'a', title: 'Alpha', status: 'finished', type: 'game' },
  { id: 'b', slug: 'b', title: 'Bravo', status: 'active', type: 'game' },
  { id: 'c', slug: 'c', title: 'Charlie', status: 'backlog', type: 'game' },
]
vi.mock('../lib/useGamesShelf.js', () => ({
  useGamesShelf: () => ({
    itemsRead: { data: games },
    failed: false,
    liveItems: null,
    visible: games,
    numbers: new Map([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ]),
  }),
}))

import Shelf3D from './Shelf3D.jsx'

function setup() {
  render(
    <MemoryRouter>
      <Shelf3D />
    </MemoryRouter>,
  )
  return screen.getByRole('listbox')
}

describe('Shelf3D list and drawer', () => {
  it('shows no drawer until a game is selected', () => {
    setup()
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('selects from the list, opens the drawer, and Next moves it', () => {
    const list = setup()
    list.focus()
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(screen.getByRole('region', { name: 'Alpha' })).toBeInTheDocument()
    expect(list).toHaveFocus()
    expect(screen.getByRole('option', { name: /Alpha/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('region', { name: 'Bravo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous' })).toBeEnabled()
  })

  it('Enter focuses the drawer; Escape closes it and returns focus to the list', () => {
    const list = setup()
    list.focus()
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    fireEvent.keyDown(list, { key: 'Enter' })
    expect(screen.getByRole('heading', { name: 'Alpha' })).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('region'), { key: 'Escape' })
    expect(screen.queryByRole('region')).toBeNull()
    expect(list).toHaveFocus()
  })

  it('the skip link focuses the list', () => {
    const list = setup()
    fireEvent.click(
      screen.getByRole('link', { name: 'Skip to the list of games' }),
    )
    expect(list).toHaveFocus()
  })
})
