import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import { flaky } from '../lib/flaky.test-util.js'
import { useSnapshotThenLive } from '../lib/useSnapshotThenLive.js'
import { LOAD_ERROR } from '../content/status.js'
import { spine } from '../content/spine.js'
import Lists from './Lists.jsx'

vi.mock('../lib/useSnapshotThenLive.js', () => ({
  useSnapshotThenLive: vi.fn(),
}))

const copy = spine.lists

const ROWS = [
  {
    slug: 'best-of-2026',
    title: 'Best of 2026',
    description: 'What I finished this year, best first.',
    count: 5,
    covers: ['https://img.example/1.jpg', 'https://img.example/2.jpg'],
  },
  { slug: 'solo', title: 'Solo', description: null, count: 1, covers: [] },
]

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/shelf/lists']}>
      <Routes>
        <Route path="shelf/lists" element={<Lists />} />
        <Route path="shelf/lists/:slug" element={<p>A list page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

const answer = (data, extra = {}) =>
  vi.mocked(useSnapshotThenLive).mockReturnValue({
    data,
    live: true,
    failed: false,
    retry: () => {},
    ...extra,
  })

afterEach(() => vi.mocked(useSnapshotThenLive).mockReset())

describe('Lists', () => {
  it('reads the lists snapshot, then live, and sets the page title', () => {
    answer(ROWS)
    renderPage()
    expect(useSnapshotThenLive).toHaveBeenCalledWith('lists')
    expect(document.title).toBe('Lists · My Shelf')
    expect(
      screen.getByRole('heading', { level: 1, name: copy.title }),
    ).toBeInTheDocument()
    expect(screen.getByText(copy.lede)).toBeInTheDocument()
  })

  it('draws each list as a card: title link, description, count', async () => {
    answer(ROWS)
    renderPage()
    const link = screen.getByRole('link', { name: 'Best of 2026' })
    expect(link).toHaveAttribute('href', '/shelf/lists/best-of-2026/')
    expect(
      screen.getByText('What I finished this year, best first.'),
    ).toBeInTheDocument()
    expect(screen.getByText('5 games')).toBeInTheDocument()
    expect(screen.getByText('1 game')).toBeInTheDocument()
    await userEvent.click(link)
    expect(screen.getByText('A list page')).toBeInTheDocument()
  })

  it('shows a strip of covers only for a list that has them', () => {
    answer(ROWS)
    const { container } = renderPage()
    const cards = container.querySelectorAll('.list-card')
    expect(cards).toHaveLength(2)
    expect(cards[0].querySelectorAll('img')).toHaveLength(2)
    expect(cards[1].querySelectorAll('img')).toHaveLength(0)
  })

  it('shows at most five covers', () => {
    answer([
      {
        ...ROWS[0],
        covers: Array.from(
          { length: 8 },
          (_, n) => `https://img.example/${n}.jpg`,
        ),
      },
    ])
    const { container } = renderPage()
    expect(container.querySelectorAll('.list-card img')).toHaveLength(5)
  })

  it('says there are no lists yet, for an empty answer', () => {
    answer([])
    renderPage()
    expect(screen.getByText(copy.empty)).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  it('waits with the status line while nothing has arrived', () => {
    answer(null, { live: false })
    renderPage()
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.queryByText(copy.empty)).not.toBeInTheDocument()
  })

  it('fails with Try again, which brings the lists back', async () => {
    vi.mocked(useSnapshotThenLive).mockImplementation(flaky({ data: ROWS }))
    renderPage()
    expect(screen.getByRole('alert')).toHaveTextContent(LOAD_ERROR)
    await userEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(
      await screen.findByRole('link', { name: 'Best of 2026' }),
    ).toBeInTheDocument()
  })

  it('has no axe violations', async () => {
    answer(ROWS)
    const { container } = renderPage()
    expect(await axeViolations(container)).toEqual([])
  })
})
