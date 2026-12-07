import '@testing-library/jest-dom'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import RoomFacts from './RoomFacts.jsx'

afterEach(cleanup)

const figures = { owned: 109, finishedOwned: 58, finishedThisYear: 9 }

describe('RoomFacts', () => {
  it('shows each row under the In the room heading', () => {
    render(
      <RoomFacts
        playing={{ title: 'Celeste' }}
        cartridge={{ title: 'Body Harvest' }}
        figures={figures}
      />,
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
    render(<RoomFacts playing={{ title: 'Celeste' }} />)
    const block = screen.getByRole('region', { name: 'In the room' })
    expect(block).toHaveTextContent('Celeste')
    expect(block).not.toHaveTextContent('In the console')
    expect(block).not.toHaveTextContent('owned')
  })

  it('renders nothing when every value is missing', () => {
    const { container } = render(<RoomFacts />)
    expect(container).toBeEmptyDOMElement()
  })
})
