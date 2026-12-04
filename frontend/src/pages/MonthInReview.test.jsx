import '@testing-library/jest-dom'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { flaky } from '../lib/flaky.test-util.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DIARY_FAILED } from '../content/status.js'
import MonthInReview from './MonthInReview.jsx'
import { axeViolations } from '../lib/axe.test-util.js'

const answer = vi.hoisted(() => ({
  value: { data: null, live: false, failed: false },
}))
vi.mock('../lib/useSnapshotThenLive.js', () => ({
  useSnapshotThenLive: () =>
    typeof answer.value === 'function' ? answer.value() : answer.value,
}))
const diary = vi.hoisted(() => ({
  rows: [],
  settled: true,
  failed: false,
  nearby: [],
  retry: vi.fn(),
}))
vi.mock('../lib/usePublicDiary.js', () => ({
  usePublicDiaryState: (year) =>
    year === 2026
      ? {
          sessions: diary.rows,
          settled: diary.settled,
          failed: diary.failed,
          retry: diary.retry,
        }
      : {
          sessions: diary.nearby,
          settled: true,
          failed: false,
          retry: vi.fn(),
        },
}))

function game(id, title, finishedAt) {
  return {
    id,
    type: 'game',
    title,
    wanted: false,
    favorite: false,
    rating: null,
    finished_at: finishedAt,
    cover_url: null,
    status: 'finished',
  }
}

const ITEMS = [
  game('a', 'Hades II', '2026-10-03'),
  game('b', 'Pikmin 4', '2026-08-02'),
]

const SESSIONS = [
  { item_id: 'a', title: 'Hades II', played_on: '2026-10-03', minutes: 45 },
  { item_id: 'b', title: 'Pikmin 4', played_on: '2026-10-01', minutes: null },
]

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/shelf/journal/:month" element={<MonthInReview />} />
      </Routes>
    </MemoryRouter>,
  )
}

afterEach(() => {
  answer.value = { data: null, live: false, failed: false }
  Object.assign(diary, { rows: [], settled: true, failed: false, nearby: [] })
})

describe('MonthInReview', () => {
  it('shows the month’s finishes, sessions by day and its neighbours', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    diary.rows = SESSIONS
    renderAt('/shelf/journal/2026-10')

    expect(
      screen.getByRole('heading', { level: 1, name: 'October 2026' }),
    ).toBeInTheDocument()
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(
      within(crumbs).getByRole('link', { name: 'My Shelf' }),
    ).toHaveAttribute('href', '/shelf')
    expect(
      within(crumbs).getByRole('link', { name: '2026 in review' }),
    ).toHaveAttribute('href', '/shelf/year/2026/')
    expect(within(crumbs).getByText('October 2026')).toHaveAttribute(
      'aria-current',
      'page',
    )
    const finished = screen.getByRole('region', { name: 'Finished' })
    expect(within(finished).getByText('Hades II')).toBeInTheDocument()
    expect(within(finished).queryByText('Pikmin 4')).toBeNull()
    // A record card, with its status word beside the mark; no cover key.
    expect(finished.querySelectorAll('[data-slot="card"]')).toHaveLength(1)
    expect(finished.querySelector('[data-strip]')).toHaveTextContent('Finished')
    expect(
      within(finished).queryByRole('list', {
        name: 'Key to the marks on covers',
      }),
    ).toBeNull()

    const played = screen.getByRole('region', { name: 'Played' })
    expect(played).toHaveTextContent('2 days with a session logged')
    expect(within(played).getByText('45 min')).toBeInTheDocument()
    const days = within(played).getAllByRole('time')
    expect(days.map((day) => day.getAttribute('datetime'))).toEqual([
      '2026-10-03',
      '2026-10-01',
    ])

    const nav = screen.getByRole('navigation', { name: 'Months' })
    expect(
      within(nav).getByRole('link', { name: 'Previous month: August 2026' }),
    ).toHaveAttribute('href', '/shelf/journal/2026-08/')
    // The year link is the crumb's alone; the month nav does not repeat it.
    expect(
      screen.getAllByRole('link', { name: '2026 in review' }),
    ).toHaveLength(1)
    const list = within(nav).getByRole('list')
    expect(within(list).getAllByRole('listitem')).toHaveLength(12)
    expect(
      within(list).getByRole('link', { name: 'August 2026, 1 finished' }),
    ).toHaveAttribute('href', '/shelf/journal/2026-08/')
    expect(list.querySelector('[aria-current="page"]')).toHaveTextContent(
      'October 2026, 1 finished, played',
    )
  })

  it('shows finishes alone when the diary is empty', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    renderAt('/shelf/journal/2026-10')
    expect(screen.getByRole('region', { name: 'Finished' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Played' })).toBeNull()
  })

  it('says so when a month has nothing in it, in an EmptyState', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    const { container } = renderAt('/shelf/journal/2026-09')
    expect(
      screen.getByText('Nothing finished or played in September 2026.'),
    ).toHaveClass('empty-state-title')
    expect(container.querySelector('.empty-state')).not.toBeNull()
  })

  it('names the shelf’s owner once, above the trail', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    const { container } = renderAt('/shelf/journal/2026-10')
    expect(container.querySelectorAll('.shelf-byline')).toHaveLength(1)
    expect(
      screen.getAllByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveLength(1)
  })

  it('sizes a played row’s link for a phone', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    diary.rows = SESSIONS
    renderAt('/shelf/journal/2026-10')
    const row = screen
      .getByRole('region', { name: 'Played' })
      .querySelector('li li')
    expect(row.className).toContain('max-[700px]:[&_a]:min-h-11')
  })

  it('waits for the diary before saying a month is empty', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    diary.settled = false
    renderAt('/shelf/journal/2026-09')
    expect(screen.queryByText(/^Nothing/)).toBeNull()
  })

  it('claims only finishes when the diary failed', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    diary.failed = true
    renderAt('/shelf/journal/2026-09')
    expect(
      screen.getByText('Nothing finished in September 2026.'),
    ).toBeInTheDocument()
  })

  it('says the diary did not load, with Try again, instead of looking empty', async () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    diary.failed = true
    diary.retry = vi.fn()
    renderAt('/shelf/journal/2026-09')
    expect(screen.getByRole('alert')).toHaveTextContent(DIARY_FAILED)
    expect(screen.queryByText(/finished or played/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(diary.retry).toHaveBeenCalledTimes(1)
  })

  it('says at least when some sessions have no minutes', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    diary.rows = SESSIONS
    renderAt('/shelf/journal/2026-10')
    expect(screen.getByRole('region', { name: 'Played' })).toHaveTextContent(
      '2 days with a session logged, at least 45 minutes.',
    )
  })

  it('reaches into the next year from December', () => {
    answer.value = {
      data: [game('a', 'Hades II', '2026-12-03')],
      live: true,
      failed: false,
    }
    diary.nearby = [
      { item_id: 'a', title: 'Hades II', played_on: '2027-01-05', minutes: 5 },
    ]
    renderAt('/shelf/journal/2026-12')
    expect(
      screen.getByRole('link', { name: 'Next month: January 2027' }),
    ).toHaveAttribute('href', '/shelf/journal/2027-01/')
  })

  it('reports a failed load', () => {
    answer.value = { data: null, live: false, failed: true }
    renderAt('/shelf/journal/2026-10')
    expect(screen.getByRole('alert')).toHaveTextContent('didn’t load')
    expect(
      screen.getByRole('heading', { level: 1, name: 'October 2026' }),
    ).toBeInTheDocument()
  })

  it('shows the month after Try again', async () => {
    answer.value = flaky({ data: ITEMS, live: true })
    renderAt('/shelf/journal/2026-10')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getAllByText('Hades II').length).toBeGreaterThan(0)
  })

  it.each(['2026-13', 'october', '2026-1'])(
    'treats %s as not found',
    (month) => {
      renderAt(`/shelf/journal/${month}`)
      expect(
        screen.getByRole('heading', { level: 1, name: 'Not found' }),
      ).toBeInTheDocument()
      expect(screen.queryByRole('navigation', { name: 'Months' })).toBeNull()
    },
  )

  it('has no axe violations', async () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    diary.rows = SESSIONS
    const { container } = renderAt('/shelf/journal/2026-10')
    expect(await axeViolations(container)).toEqual([])
  })

  it('does not announce an empty month while the diary is unsettled', () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    diary.settled = false
    renderAt('/shelf/journal/2026-10')
    const nav = screen.getByRole('navigation', { name: 'Months' })
    expect(within(nav).queryByText(/nothing/)).toBeNull()
  })
})
