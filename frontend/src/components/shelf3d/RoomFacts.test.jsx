import '@testing-library/jest-dom'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it } from 'vitest'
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
})
