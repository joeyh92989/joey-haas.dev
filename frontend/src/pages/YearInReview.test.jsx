import '@testing-library/jest-dom'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { flaky } from '../lib/flaky.test-util.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DIARY_FAILED } from '../content/status.js'
import YearInReview from './YearInReview.jsx'
import { axeViolations } from '../lib/axe.test-util.js'

const answer = vi.hoisted(() => ({
  value: { data: null, live: false, failed: false },
}))
vi.mock('../lib/useSnapshotThenLive.js', () => ({
  useSnapshotThenLive: () =>
    typeof answer.value === 'function' ? answer.value() : answer.value,
}))
const card = vi.hoisted(() => ({
  renderYearCard: vi.fn(),
}))
vi.mock('../lib/libraryCard.js', () => card)
const diary = vi.hoisted(() => ({ rows: [], failed: false, retry: vi.fn() }))
vi.mock('../lib/usePublicDiary.js', () => ({
  usePublicDiaryState: () => ({
    sessions: diary.rows,
    settled: true,
    failed: diary.failed,
    retry: diary.retry,
  }),
}))

const ITEMS = [
  {
    id: 'a',
    type: 'game',
    title: 'Hades II',
    wanted: false,
    favorite: true,
    rating: 10,
    community_score: 88,
    time_to_beat_hours: 30,
    genres: ['Roguelike'],
    finished_at: '2026-09-30',
    cover_url: null,
    status: 'finished',
  },
  {
    id: 'b',
    type: 'game',
    title: 'Pikmin 4',
    wanted: false,
    favorite: false,
    rating: 8,
    community_score: null,
    time_to_beat_hours: null,
    genres: ['Strategy'],
    finished_at: '2025-03-02',
    cover_url: null,
    status: 'finished',
  },
]

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/shelf/year/:year" element={<YearInReview />} />
      </Routes>
    </MemoryRouter>,
  )
}

afterEach(() => {
  answer.value = { data: null, live: false, failed: false }
  diary.rows = []
  diary.failed = false
})

describe('YearInReview', () => {
  it('draws a highlights strip from the year', () => {
    answer.value = {
      data: [
        {
          ...ITEMS[0],
          slug: 'hades-ii',
          tags: [{ group: 'play_style', tag: 'roguelike' }],
        },
      ],
      live: true,
      failed: false,
    }
    renderAt('/shelf/year/2026')

    const strip = screen
      .getByRole('heading', { level: 2, name: 'Highlights' })
      .closest('section')
    for (const link of within(strip).getAllByRole('link', {
      name: /Hades II/,
    })) {
      expect(link).toHaveAttribute('href', '/shelf/hades-ii/')
    }
    expect(within(strip).getByText('Roguelike')).toBeInTheDocument()
    expect(
      within(strip).getByText(/about 30 hours to beat, by IGDB.s estimate/),
    ).toBeInTheDocument()
    // No finish has a take, so there is no takes block.
    expect(within(strip).queryByText(/take/i)).toBeNull()
  })

  it('shows a take only when a finish has one', () => {
    answer.value = {
      data: [{ ...ITEMS[0], take: 'Worth every run.' }],
      live: true,
      failed: false,
    }
    renderAt('/shelf/year/2026')
    expect(screen.getByText(/Worth every run\./)).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 3, name: 'My takes' }),
    ).toBeInTheDocument()
  })

  it('offers Save card in the title row when the year has a finish', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    renderAt('/shelf/year/2026')
    const button = screen.getByRole('button', { name: 'Save card' })
    expect(button).toBeInTheDocument()
    expect(
      within(
        screen.getByRole('heading', { level: 1 }).closest('header'),
      ).getByRole('button', { name: 'Save card' }),
    ).toBe(button)
  })

  it("draws the year card from the year's numbers when Save card is pressed", async () => {
    card.renderYearCard.mockResolvedValue({
      blob: new Blob(['png']),
      mode: 0,
    })
    URL.createObjectURL = vi.fn(() => 'blob:card')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    answer.value = {
      data: [
        {
          ...ITEMS[0],
          slug: 'hades-ii',
          tags: [{ group: 'play_style', tag: 'roguelike' }],
        },
      ],
      live: true,
      failed: false,
    }
    renderAt('/shelf/year/2026')
    await userEvent.click(screen.getByRole('button', { name: 'Save card' }))
    await waitFor(() => expect(card.renderYearCard).toHaveBeenCalledTimes(1))
    expect(card.renderYearCard).toHaveBeenCalledWith({
      year: 2026,
      count: 1,
      averageRating: 10,
      topFinishes: [expect.objectContaining({ title: 'Hades II', rating: 10 })],
      favouriteTags: [{ key: 'roguelike', label: 'Roguelike', count: 1 }],
    })
  })

  it('offers no Save card for a year with no finishes', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    renderAt('/shelf/year/2023')
    expect(screen.queryByRole('button', { name: 'Save card' })).toBeNull()
  })

  it('draws no strip for a year with no finishes', () => {
    answer.value = { data: [ITEMS[1]], live: true, failed: false }
    renderAt('/shelf/year/2026')
    expect(screen.queryByRole('heading', { name: 'Highlights' })).toBeNull()
  })

  it('lists a game finished twice in the year twice, the second as again', () => {
    answer.value = {
      data: [
        {
          ...ITEMS[0],
          finishes: ['2026-02-10', '2026-09-30'],
          times_completed: 2,
        },
      ],
      live: true,
      failed: false,
    }
    renderAt('/shelf/year/2026')

    const rows = screen
      .getByRole('heading', { name: 'Finishes' })
      .nextSibling.querySelectorAll('li')
    expect([...rows].map((row) => row.textContent)).toEqual([
      'Sep 30Hades II again★10',
      'Feb 10Hades II★10',
    ])
  })

  it('shows a cover for each finish, and a placeholder without one', () => {
    answer.value = {
      data: [
        { ...ITEMS[0], cover_url: 'https://img.test/hades.jpg' },
        { ...ITEMS[1], finished_at: '2026-03-02', cover_url: null },
      ],
      live: true,
      failed: false,
    }
    renderAt('/shelf/year/2026')
    const rows = screen
      .getByRole('heading', { name: 'Finishes' })
      .nextSibling.querySelectorAll('li')
    expect(rows[0].querySelector('img')).toHaveAttribute(
      'src',
      'https://img.test/hades.jpg',
    )
    expect(rows[1].querySelector('img')).toBeNull()
    expect(rows[1].querySelector('.cover-placeholder')).not.toBeNull()
    expect(rows[1].children).toHaveLength(3)
  })

  it('keeps the again tag inside the title cell', () => {
    answer.value = {
      data: [
        {
          ...ITEMS[0],
          finishes: ['2026-02-10', '2026-09-30'],
          times_completed: 2,
        },
      ],
      live: true,
      failed: false,
    }
    renderAt('/shelf/year/2026')

    const row = screen
      .getByRole('heading', { name: 'Finishes' })
      .nextSibling.querySelector('li')
    expect(row.children).toHaveLength(3)
    expect(row.children[1]).toContainElement(within(row).getByText('again'))
    expect(row.children[1]).toContainElement(
      within(row).getByRole('link', { name: 'Hades II' }),
    )
  })

  it('shows the year’s numbers, diary and the other years', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    renderAt('/shelf/year/2026')

    expect(
      screen.getByRole('heading', { level: 1, name: '2026 in review' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Finished').nextSibling).toHaveTextContent('1')
    expect(screen.getByText('Hours to beat').nextSibling).toHaveTextContent(
      '30',
    )
    expect(
      screen.getByRole('link', { name: 'Sep 2026: 1 finished' }),
    ).toHaveAttribute('href', '/shelf/journal/2026-09/')
    expect(
      screen.getByRole('img', { name: 'Aug 2026: 0 finished' }),
    ).toBeInTheDocument()
    const finished = screen.getByRole('heading', { name: 'Finishes' })
    expect(finished.nextSibling).toHaveTextContent('Sep 30Hades II★10')
    expect(screen.getByRole('link', { name: '2025' })).toHaveAttribute(
      'href',
      '/shelf/year/2025/',
    )
    expect(
      screen.getByText(/higher than the crowd on 1 and lower on 0/),
    ).toBeInTheDocument()
  })

  it('lays the months and finishes beside the genres and the crowd', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    renderAt('/shelf/year/2026')

    const columns = document.querySelector('.year-columns')
    expect(columns.children).toHaveLength(2)
    const [left, right] = columns.children
    expect(
      within(left).getByRole('heading', { name: 'By month' }),
    ).toBeInTheDocument()
    expect(
      within(left).getByRole('heading', { name: 'Finishes' }),
    ).toBeInTheDocument()
    expect(
      within(right).getByRole('heading', { name: 'Most played genres' }),
    ).toBeInTheDocument()
    expect(
      within(right).getByRole('heading', { name: 'Against the crowd' }),
    ).toBeInTheDocument()
  })

  it('draws the genres as a bar list', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    renderAt('/shelf/year/2026')

    const genres = screen.getByRole('list', { name: 'Most played genres' })
    expect(genres).toHaveClass('bar-list')
    expect(within(genres).getByText('Roguelike')).toBeInTheDocument()
  })

  it('writes my rating as a star and the number, the crowd as NN / 100', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    renderAt('/shelf/year/2026')

    const average = screen.getByText('Average rating').nextSibling
    expect(
      within(average).getByRole('img', { name: '10 out of 10' }),
    ).toHaveTextContent('★10')
    const crowd = screen.getByText(/higher than the crowd/)
    expect(
      within(crowd).getByRole('img', { name: '10 out of 10' }),
    ).toBeInTheDocument()
    expect(crowd).toHaveTextContent('the community gave it 88 / 100.')
    expect(crowd).not.toHaveTextContent('10/10')
  })

  it('counts rated finishes in the plural, and one in the singular', () => {
    answer.value = {
      data: [
        ITEMS[0],
        {
          ...ITEMS[1],
          id: 'c',
          title: 'Pentiment',
          community_score: 85,
          finished_at: '2026-05-01',
        },
      ],
      live: true,
      failed: false,
    }
    const { unmount } = renderAt('/shelf/year/2026')
    expect(
      screen.getByText(/Of 2 rated finishes with an IGDB community score/),
    ).toBeInTheDocument()
    unmount()

    answer.value = { data: ITEMS, live: true, failed: false }
    renderAt('/shelf/year/2026')
    expect(
      screen.getByText(/Of 1 rated finish with an IGDB community score/),
    ).toBeInTheDocument()
  })

  it('shows days played and the sessions from the public diary', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    diary.rows = [
      { item_id: 'a', title: 'Hades II', played_on: '2026-09-29', minutes: 60 },
      {
        item_id: 'a',
        title: 'Hades II',
        played_on: '2026-09-28',
        minutes: null,
      },
      { item_id: 'b', title: 'Pikmin 4', played_on: '2026-09-28', minutes: 30 },
    ]
    renderAt('/shelf/year/2026')
    expect(screen.getByText('Days played').nextSibling).toHaveTextContent('2')
    const section = screen.getByRole('heading', {
      name: 'Played',
    }).parentElement
    expect(section).toHaveTextContent('2 days with a session logged.')
    const played = section.querySelector('ol')
    expect(played).toHaveTextContent('Sep 29Hades II60 min')
  })

  it('says the diary did not load, with Try again, where Played would be', async () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    diary.failed = true
    diary.retry = vi.fn()
    renderAt('/shelf/year/2026')
    expect(screen.getByRole('alert')).toHaveTextContent(DIARY_FAILED)
    expect(screen.queryByRole('heading', { name: 'Played' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(diary.retry).toHaveBeenCalledTimes(1)
  })

  it('links a month with sessions but no finish to its journal page', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    diary.rows = [
      { item_id: 'a', title: 'Hades II', played_on: '2026-07-04', minutes: 20 },
    ]
    renderAt('/shelf/year/2026')
    expect(
      screen.getByRole('link', { name: 'Jul 2026: 0 finished, played' }),
    ).toHaveAttribute('href', '/shelf/journal/2026-07/')
  })

  it('makes each active month a full-height link with its count drawn at rest', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    renderAt('/shelf/year/2026')
    const links = document.querySelectorAll('a.month-bar')
    expect(links.length).toBeGreaterThan(0)
    for (const link of links) {
      // The link is the column (44px or more), the painted bar sits inside.
      expect(link).toHaveClass('h-full', 'min-h-11')
      expect(link.querySelector('.month-bar-fill')).not.toBeNull()
      const count = link.querySelector('.rating-bar-count')
      if (count.textContent !== '0') expect(count).toHaveClass('opacity-100')
    }
  })

  it('says so when a year has no finishes', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    renderAt('/shelf/year/2023')
    expect(screen.getByText(/No finishes recorded in 2023/)).toBeInTheDocument()
    // The way back to a year that has some, as every January needs.
    expect(screen.getByRole('link', { name: 'See 2026' })).toHaveAttribute(
      'href',
      '/shelf/year/2026/',
    )
    expect(
      screen.getByRole('navigation', { name: 'Years' }),
    ).toBeInTheDocument()
  })

  it('reports a failed load', () => {
    answer.value = { data: null, live: false, failed: true }
    renderAt('/shelf/year/2026')
    expect(screen.getByRole('alert')).toHaveTextContent('didn’t load')
    expect(
      screen.getByRole('heading', { level: 1, name: '2026 in review' }),
    ).toBeInTheDocument()
  })

  it('shows the year after Try again', async () => {
    answer.value = flaky({ data: ITEMS, live: true })
    renderAt('/shelf/year/2026')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getAllByText('Hades II').length).toBeGreaterThan(0)
  })

  it('treats a year that is not a year as not found', () => {
    renderAt('/shelf/year/latest')
    expect(screen.queryByRole('heading', { name: /in review/ })).toBeNull()
  })

  it('has no axe violations', async () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    const { container } = renderAt('/shelf/year/2026')
    expect(await axeViolations(container)).toEqual([])
  })
})
