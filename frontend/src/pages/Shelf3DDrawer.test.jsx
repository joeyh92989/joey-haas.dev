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
const shown = vi.hoisted(() => ({ ids: null }))
vi.mock('../lib/useGamesShelf.js', () => ({
  useGamesShelf: () => ({
    itemsRead: { data: games },
    failed: false,
    liveItems: null,
    visible: shown.ids ? games.filter((g) => shown.ids.includes(g.id)) : games,
    numbers: new Map([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ]),
  }),
}))

import Shelf3D from './Shelf3D.jsx'

const page = () => (
  <MemoryRouter>
    <Shelf3D />
  </MemoryRouter>
)

let rerenderPage

function setup() {
  shown.ids = null
  rerenderPage = render(page()).rerender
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

  it('clears the selection when its game leaves the visible list', () => {
    const list = setup()
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    expect(screen.getByRole('region', { name: 'Alpha' })).toBeInTheDocument()
    shown.ids = ['b', 'c']
    rerenderPage(page())
    expect(screen.queryByRole('region')).toBeNull()
    // Alpha returns: a dangling selection would reopen its drawer.
    shown.ids = null
    rerenderPage(page())
    expect(screen.queryByRole('region', { name: 'Alpha' })).toBeNull()
  })
})
