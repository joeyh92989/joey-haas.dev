import '@testing-library/jest-dom'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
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

const snapshot = vi.hoisted(() => ({ comics: null, read: vi.fn() }))
vi.mock('../lib/snapshot.js', () => ({
  readSnapshot: (name) => {
    snapshot.read(name)
    return snapshot.comics instanceof Promise
      ? snapshot.comics
      : Promise.resolve(snapshot.comics)
  },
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

// The year is drawn once the comics snapshot read has settled.
async function renderAt(path) {
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/shelf/year/:year" element={<YearInReview />} />
      </Routes>
    </MemoryRouter>,
  )
  await act(async () => {})
  return view
}

afterEach(() => {
  answer.value = { data: null, live: false, failed: false }
  diary.rows = []
  diary.failed = false
  snapshot.comics = null
  snapshot.read.mockClear()
})

describe('YearInReview', () => {
  it('draws a highlights strip from the year', async () => {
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
    await renderAt('/shelf/year/2026')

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

  it('shows a take only when a finish has one', async () => {
    answer.value = {
      data: [{ ...ITEMS[0], take: 'Worth every run.' }],
      live: true,
      failed: false,
    }
    await renderAt('/shelf/year/2026')
    expect(screen.getByText(/Worth every run\./)).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 3, name: 'My takes' }),
    ).toBeInTheDocument()
  })

  it('offers Save card in the title row when the year has a finish', async () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    await renderAt('/shelf/year/2026')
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
    await renderAt('/shelf/year/2026')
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

  it('offers no Save card for a year with no finishes', async () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    await renderAt('/shelf/year/2023')
    expect(screen.queryByRole('button', { name: 'Save card' })).toBeNull()
  })

  it('draws no strip for a year with no finishes', async () => {
    answer.value = { data: [ITEMS[1]], live: true, failed: false }
    await renderAt('/shelf/year/2026')
    expect(screen.queryByRole('heading', { name: 'Highlights' })).toBeNull()
  })

  it('lists a game finished twice in the year twice, the second as again', async () => {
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
    await renderAt('/shelf/year/2026')

    const rows = screen
      .getByRole('heading', { name: 'Finishes' })
      .nextSibling.querySelectorAll('li')
    expect([...rows].map((row) => row.textContent)).toEqual([
      'Sep 30Hades II again★10',
      'Feb 10Hades II★10',
    ])
  })

  it('shows a cover for each finish, and a placeholder without one', async () => {
    answer.value = {
      data: [
        { ...ITEMS[0], cover_url: 'https://img.test/hades.jpg' },
        { ...ITEMS[1], finished_at: '2026-03-02', cover_url: null },
      ],
      live: true,
      failed: false,
    }
    await renderAt('/shelf/year/2026')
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

  it('keeps the again tag inside the title cell', async () => {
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
    await renderAt('/shelf/year/2026')

    const row = screen
      .getByRole('heading', { name: 'Finishes' })
      .nextSibling.querySelector('li')
    expect(row.children).toHaveLength(3)
    expect(row.children[1]).toContainElement(within(row).getByText('again'))
    expect(row.children[1]).toContainElement(
      within(row).getByRole('link', { name: 'Hades II' }),
    )
  })

  it('shows the year’s numbers, diary and the other years', async () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    await renderAt('/shelf/year/2026')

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

  it('lays the months and finishes beside the genres and the crowd', async () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    await renderAt('/shelf/year/2026')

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

  it('draws the genres as a bar list', async () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    await renderAt('/shelf/year/2026')

    const genres = screen.getByRole('list', { name: 'Most played genres' })
    expect(genres).toHaveClass('bar-list')
    expect(within(genres).getByText('Roguelike')).toBeInTheDocument()
  })

  it('writes my rating as a star and the number, the crowd as NN / 100', async () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    await renderAt('/shelf/year/2026')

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

  it('counts rated finishes in the plural, and one in the singular', async () => {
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
    const { unmount } = await renderAt('/shelf/year/2026')
    expect(
      screen.getByText(/Of 2 rated finishes with an IGDB community score/),
    ).toBeInTheDocument()
    unmount()

    answer.value = { data: ITEMS, live: true, failed: false }
    await renderAt('/shelf/year/2026')
    expect(
      screen.getByText(/Of 1 rated finish with an IGDB community score/),
    ).toBeInTheDocument()
  })

  it('shows days played and the sessions from the public diary', async () => {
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
    await renderAt('/shelf/year/2026')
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
    await renderAt('/shelf/year/2026')
    expect(screen.getByRole('alert')).toHaveTextContent(DIARY_FAILED)
    expect(screen.queryByRole('heading', { name: 'Played' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(diary.retry).toHaveBeenCalledTimes(1)
  })

  it('links a month with sessions but no finish to its journal page', async () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    diary.rows = [
      { item_id: 'a', title: 'Hades II', played_on: '2026-07-04', minutes: 20 },
    ]
    await renderAt('/shelf/year/2026')
    expect(
      screen.getByRole('link', { name: 'Jul 2026: 0 finished, played' }),
    ).toHaveAttribute('href', '/shelf/journal/2026-07/')
  })

  it('makes each active month a full-height link with its count drawn at rest', async () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    await renderAt('/shelf/year/2026')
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

  it('says so when a year has no finishes', async () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    await renderAt('/shelf/year/2023')
    expect(screen.getByText(/Nothing finished in 2023 yet/)).toBeInTheDocument()
    // The way back to a year that has some, as every January needs.
    expect(screen.getByRole('link', { name: 'See 2026' })).toHaveAttribute(
      'href',
      '/shelf/year/2026/',
    )
    expect(
      screen.getByRole('navigation', { name: 'Years' }),
    ).toBeInTheDocument()
  })

  it('reports a failed load', async () => {
    answer.value = { data: null, live: false, failed: true }
    await renderAt('/shelf/year/2026')
    expect(screen.getByRole('alert')).toHaveTextContent('didn’t load')
    expect(
      screen.getByRole('heading', { level: 1, name: '2026 in review' }),
    ).toBeInTheDocument()
  })

  it('shows the year after Try again', async () => {
    answer.value = flaky({ data: ITEMS, live: true })
    await renderAt('/shelf/year/2026')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getAllByText('Hades II').length).toBeGreaterThan(0)
  })

  it('treats a year that is not a year as not found', async () => {
    await renderAt('/shelf/year/latest')
    expect(screen.queryByRole('heading', { name: /in review/ })).toBeNull()
  })

  it('has no axe violations', async () => {
    answer.value = { data: ITEMS, live: true, failed: false }
    const { container } = await renderAt('/shelf/year/2026')
    expect(await axeViolations(container)).toEqual([])
  })
})

const read = (over) => ({
  kind: 'issues',
  item_id: 'c1',
  item_slug: 'lantern-ward',
  title: 'Lantern Ward',
  numbers: [1],
  volume_slug: null,
  label: null,
  cover_url: null,
  read_on: '2026-03-04',
  ...over,
})
const READS = [
  read({ read_on: '2026-09-02', numbers: [2, 3, 5] }),
  read({
    kind: 'book',
    item_id: 'c2',
    item_slug: 'salt-road',
    title: 'Salt Road',
    numbers: [],
    volume_slug: 'book-one',
    label: 'Salt Road, Book One',
    read_on: '2026-03-10',
  }),
  read({ read_on: '2026-03-04' }),
]
const comicsBody = (reads = READS, undated = 0) => ({
  reads,
  undated_issues_read: undated,
})
const loaded = (data = ITEMS) => ({ data, live: true, failed: false })
const tile = (label) => screen.getByText(label, { selector: 'dt' }).nextSibling
const tabs = () => screen.queryByRole('tablist', { name: '2026 by type' })

describe('YearInReview with comics', () => {
  it('reads comics from the snapshot and draws nothing until it settles', async () => {
    let settle
    snapshot.comics = new Promise((resolve) => (settle = resolve))
    answer.value = loaded()
    await renderAt('/shelf/year/2026')
    expect(snapshot.read).toHaveBeenCalledWith('comics')
    expect(screen.getByRole('status')).toHaveTextContent('Loading')
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Years' })).toBeNull()
    await act(async () => settle(comicsBody()))
    expect(tabs()).toBeInTheDocument()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it.each([
    ['no snapshot', null],
    ['a snapshot from before reads', {}],
    ['no read in the year', comicsBody([read({ read_on: '2025-01-01' })])],
  ])('draws a games year without tabs: %s', async (_, body) => {
    snapshot.comics = body
    answer.value = loaded()
    await renderAt('/shelf/year/2026')
    expect(tabs()).toBeNull()
    expect(screen.queryByRole('tabpanel')).toBeNull()
    expect(
      screen.getByRole('heading', { name: 'Highlights' }),
    ).toBeInTheDocument()
  })

  it('puts the two types in tabs, Games first, each with its count', async () => {
    snapshot.comics = comicsBody()
    answer.value = loaded()
    diary.rows = [
      { item_id: 'a', title: 'Hades II', played_on: '2026-09-29', minutes: 60 },
    ]
    await renderAt('/shelf/year/2026')
    const [games, comics] = within(tabs()).getAllByRole('tab')
    expect(games).toHaveAccessibleName(/^Games\s*, 1 in 2026$/)
    expect(comics).toHaveAccessibleName(/^Comics\s*, 3 in 2026$/)
    expect(games).toHaveAttribute('aria-selected', 'true')
    const panel = screen.getByRole('tabpanel')
    for (const name of ['Highlights', 'Finishes', 'Favorites', 'Played']) {
      expect(within(panel).getByRole('heading', { name })).toBeInTheDocument()
    }
    expect(screen.queryByRole('heading', { name: 'Read' })).toBeNull()

    await userEvent.click(comics)
    expect(screen.queryByRole('heading', { name: 'Highlights' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Played' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Read' })).toBeInTheDocument()
  })

  it('moves between tabs with the arrows, Home and End', async () => {
    snapshot.comics = comicsBody()
    answer.value = loaded()
    await renderAt('/shelf/year/2026')
    const [games, comics] = screen.getAllByRole('tab')
    act(() => games.focus())
    for (const [key, tab] of [
      ['{ArrowRight}', comics],
      ['{ArrowLeft}', games],
      ['{End}', comics],
      ['{Home}', games],
    ]) {
      await userEvent.keyboard(key)
      await waitFor(() => expect(tab).toHaveFocus())
      expect(tab).toHaveAttribute('aria-selected', 'true')
    }
  })

  it('goes back to Games when the year changes', async () => {
    snapshot.comics = comicsBody([
      ...READS,
      read({ read_on: '2025-06-01', numbers: [9] }),
    ])
    answer.value = loaded()
    await renderAt('/shelf/year/2026')
    await userEvent.click(screen.getByRole('tab', { name: /Comics/ }))
    await userEvent.click(screen.getByRole('link', { name: '2025' }))
    expect(screen.getByRole('tab', { name: /Games/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('shows the comics numbers, months and reads without tabs', async () => {
    snapshot.comics = comicsBody(READS, 22)
    answer.value = loaded([])
    await renderAt('/shelf/year/2026')
    expect(tabs()).toBeNull()
    expect(tile('Issues read')).toHaveTextContent('4')
    expect(tile('Books read')).toHaveTextContent('1')
    expect(tile('Series')).toHaveTextContent('2')
    expect(
      screen.getByText(
        '22 issues I read before I started saving dates aren’t counted.',
      ),
    ).toBeInTheDocument()

    const march = screen.getByRole('img', { name: 'Mar 2026: 1 issue read' })
    expect(march).toHaveAttribute('tabindex', '0')
    expect(march).toHaveTextContent('1')
    expect(
      screen.getByRole('img', { name: 'Jan 2026: 0 issues read' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /2026:/ })).toBeNull()
    expect(
      within(screen.getByRole('list', { name: 'Key' })).getByRole('listitem'),
    ).toHaveTextContent('Issues read')

    const rows = screen
      .getByRole('heading', { level: 2, name: 'Read' })
      .nextSibling.querySelectorAll('li')
    expect([...rows].map((row) => row.textContent)).toEqual([
      'Sep 2Lantern Ward #2 to #3, #5',
      'Mar 10Salt Road, Book One',
      'Mar 4Lantern Ward #1',
    ])
    const links = [...rows].map((row) => within(row).getByRole('link'))
    expect(links[1]).toHaveAttribute(
      'href',
      expect.stringContaining('book-one'),
    )
    expect(rows[0].querySelector('.cover-comic')).not.toBeNull()
  })

  it('counts books by month in a year of books only', async () => {
    snapshot.comics = comicsBody([READS[1]])
    answer.value = loaded([])
    await renderAt('/shelf/year/2026')
    expect(screen.queryByText('Issues read', { selector: 'dt' })).toBeNull()
    expect(tile('Books read')).toHaveTextContent('1')
    expect(
      screen.getByRole('img', { name: 'Mar 2026: 1 book read' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Key' })).toHaveTextContent(
      'Books read',
    )
    expect(screen.queryByText(/saving dates/)).toBeNull()
  })

  it('keeps Played below the comics of a year with no finishes', async () => {
    snapshot.comics = comicsBody()
    answer.value = loaded([])
    diary.rows = [
      { item_id: 'a', title: 'Hades II', played_on: '2026-09-29', minutes: 60 },
    ]
    await renderAt('/shelf/year/2026')
    const names = screen
      .getAllByRole('heading', { level: 2 })
      .map((heading) => heading.textContent)
    expect(names.slice(-2)).toEqual(['Read', 'Played'])
  })

  it('shows the comics beside the error when items did not load', async () => {
    snapshot.comics = comicsBody()
    answer.value = { data: null, live: false, failed: true }
    await renderAt('/shelf/year/2026')
    expect(screen.getByRole('alert')).toHaveTextContent('didn’t load')
    expect(screen.getByRole('heading', { name: 'Read' })).toBeInTheDocument()
    expect(tabs()).toBeNull()
  })

  it('lists the years of both types and links an empty year to the latest', async () => {
    snapshot.comics = comicsBody([read({ read_on: '2027-01-02' })])
    answer.value = loaded()
    await renderAt('/shelf/year/2023')
    const nav = screen.getByRole('navigation', { name: 'Years' })
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['2027', '2026', '2025'])
    expect(
      screen.getByText(/Nothing finished or read in 2023 yet/),
    ).toHaveTextContent('Nothing finished or read in 2023 yet. See 2027.')
  })

  it.each([
    ['no snapshot', null, 'Nothing finished in 2023 yet.'],
    ['a snapshot from before reads', {}, 'Nothing finished in 2023 yet.'],
    ['reads', comicsBody(), 'Nothing finished or read in 2023 yet.'],
  ])('words an empty year with %s', async (_, body, line) => {
    snapshot.comics = body
    answer.value = loaded()
    await renderAt('/shelf/year/2023')
    expect(screen.getByText(/^Nothing finished/)).toHaveTextContent(line)
  })

  it('keeps the comics and year links drawn while items are retried', async () => {
    snapshot.comics = comicsBody([
      ...READS,
      read({ read_on: '2025-06-01', numbers: [9] }),
    ])
    // A retry clears the failure while there is still no data.
    answer.value = function useRetrying() {
      const [failed, setFailed] = useState(true)
      return {
        data: null,
        live: false,
        failed,
        retry: () => setFailed(false),
      }
    }
    await renderAt('/shelf/year/2026')
    const heading = screen.getByRole('heading', { name: 'Read' })
    const nav = screen.getByRole('navigation', { name: 'Years' })

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('Loading')
    expect(heading).toBeInTheDocument()
    expect(nav).toBeInTheDocument()
  })

  it('links back to the shelf when no year has anything', async () => {
    answer.value = loaded([])
    await renderAt('/shelf/year/2026')
    expect(
      screen.getByRole('link', { name: 'Back to the shelf' }),
    ).toBeInTheDocument()
  })

  it('has no axe violations with tabs and on the comics tab', async () => {
    snapshot.comics = comicsBody(READS, 1)
    answer.value = loaded()
    const { container } = await renderAt('/shelf/year/2026')
    expect(await axeViolations(container)).toEqual([])
    await userEvent.click(screen.getByRole('tab', { name: /Comics/ }))
    expect(await axeViolations(container)).toEqual([])
  })
})

describe('YearInReview Save card with comics', () => {
  async function save() {
    card.renderYearCard.mockReset()
    card.renderYearCard.mockResolvedValue({ blob: new Blob(['png']), mode: 0 })
    URL.createObjectURL = vi.fn(() => 'blob:card')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    await userEvent.click(screen.getByRole('button', { name: 'Save card' }))
    await waitFor(() => expect(card.renderYearCard).toHaveBeenCalledTimes(1))
    return card.renderYearCard.mock.calls[0][0]
  }

  it('passes the counts and the three newest reads', async () => {
    snapshot.comics = comicsBody([
      ...READS,
      read({ read_on: '2026-01-02', numbers: [9], cover_url: 'x.jpg' }),
    ])
    answer.value = loaded()
    await renderAt('/shelf/year/2026')
    const data = await save()
    expect(data.count).toBeGreaterThan(0)
    expect(data.comics).toEqual({
      issues: 5,
      books: 1,
      latest: [
        { title: 'Lantern Ward #2 to #3, #5', cover_url: null },
        { title: 'Salt Road, Book One', cover_url: null },
        { title: 'Lantern Ward #1', cover_url: null },
      ],
    })
  })

  it('offers Save card for a year with comics only', async () => {
    snapshot.comics = comicsBody()
    answer.value = loaded([])
    await renderAt('/shelf/year/2026')
    const data = await save()
    expect(data).toMatchObject({ year: 2026, count: 0, topFinishes: [] })
    expect(data.comics.latest).toHaveLength(3)
  })

  it('passes no comics for a year without reads', async () => {
    snapshot.comics = comicsBody([read({ read_on: '2025-01-01' })])
    answer.value = loaded()
    await renderAt('/shelf/year/2026')
    expect(await save()).not.toHaveProperty('comics')
  })

  it('offers no Save card before the comics read has settled', async () => {
    snapshot.comics = new Promise(() => {})
    answer.value = loaded()
    await renderAt('/shelf/year/2026')
    expect(screen.queryByRole('button', { name: 'Save card' })).toBeNull()
  })
})

describe('YearInReview Save card while items load', () => {
  it('offers no Save card when the items read failed', async () => {
    snapshot.comics = comicsBody()
    answer.value = { data: null, live: false, failed: true }
    await renderAt('/shelf/year/2026')
    expect(screen.getByRole('heading', { name: 'Read' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save card' })).toBeNull()
  })

  it('offers no Save card while items are pending, though comics settled', async () => {
    snapshot.comics = comicsBody()
    answer.value = { data: null, live: false, failed: false }
    await renderAt('/shelf/year/2026')
    expect(snapshot.read).toHaveBeenCalledWith('comics')
    expect(screen.queryByRole('button', { name: 'Save card' })).toBeNull()
  })
})
