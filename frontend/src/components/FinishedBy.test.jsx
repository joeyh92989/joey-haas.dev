import '@testing-library/jest-dom'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it } from 'vitest'
import FinishedBy from './FinishedBy.jsx'
import { BAR_FILL, BAR_TRACK } from './overview-classes.js'

afterEach(cleanup)

const game = (id, extra) => ({
  id,
  type: 'game',
  status: 'backlog',
  platform: 'Nintendo 64',
  year: 1998,
  creator: 'Rare',
  tags: [],
  ...extra,
})
const ITEMS = [
  game('1', { status: 'finished' }),
  game('2'),
  game('3', {
    platform: 'Nintendo Switch',
    year: 2021,
    creator: 'Nintendo',
    status: 'finished',
  }),
  game('4', { platform: 'Nintendo Switch', year: 2022, creator: 'Nintendo' }),
  game('5', { platform: 'Nintendo Switch', year: 2023, creator: 'Nintendo' }),
]

function show() {
  render(
    <MemoryRouter>
      <FinishedBy items={ITEMS} />
    </MemoryRouter>,
  )
}

describe('FinishedBy', () => {
  it('has a heading and tabs, hiding a tab with no rows', () => {
    show()
    expect(
      screen.getByRole('heading', { level: 3, name: 'Finished, by' }),
    ).toBeInTheDocument()
    const names = screen.getAllByRole('tab').map((t) => t.textContent)
    expect(names).toEqual(['Platform', 'Decade', 'Studio'])
  })

  it('reads each row as "N of M" in text and links it to the list', () => {
    show()
    const panel = screen.getByRole('tabpanel')
    const row = within(panel).getByRole('link', { name: 'Nintendo Switch' })
    expect(row).toHaveAttribute(
      'href',
      '/shelf/games?platform=Nintendo%20Switch',
    )
    expect(panel).toHaveTextContent('1 of 3')
    expect(panel).toHaveTextContent('1 of 2')
  })

  it('moves between tabs with the keyboard', async () => {
    show()
    screen.getByRole('tab', { name: 'Platform' }).focus()
    await userEvent.keyboard('{ArrowRight}{Enter}')
    const panel = screen.getByRole('tabpanel')
    expect(within(panel).getByRole('link', { name: '2020s' })).toHaveAttribute(
      'href',
      '/shelf/games?decade=2020s',
    )
  })

  it('leaves a row as plain text when the list offers no such filter', () => {
    render(
      <MemoryRouter>
        <FinishedBy items={[game('1', { status: 'finished' }), game('2')]} />
      </MemoryRouter>,
    )
    // One platform, one decade, one studio: no chip, so no link.
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Nintendo 64')
  })

  it('draws nothing without games', () => {
    const { container } = render(
      <MemoryRouter>
        <FinishedBy items={[]} />
      </MemoryRouter>,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('draws its bars with the shared track and fill (#782)', () => {
    show()
    const panel = screen.getByRole('tabpanel')
    const track = panel.querySelector('li [aria-hidden="true"]')
    for (const c of BAR_TRACK.split(' ')) expect(track).toHaveClass(c)
    for (const c of BAR_FILL.split(' ')) expect(track.firstChild).toHaveClass(c)
    expect(track).not.toHaveClass('bg-border')
  })

  it('gives row links the phone hit height (#791)', () => {
    show()
    const link = within(screen.getByRole('tabpanel')).getAllByRole('link')[0]
    expect(link).toHaveClass('max-[700px]:min-h-11')
  })
})
