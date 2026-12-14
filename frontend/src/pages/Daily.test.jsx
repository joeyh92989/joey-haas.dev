import '@testing-library/jest-dom'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import { MAX_GUESSES, dailyPool, picksThrough } from '../lib/daily.js'
import { ARCHIVE_KEY } from '../lib/dailyArchive.js'
import { STORAGE_KEY } from '../lib/dailyStorage.js'
import { ownerDay } from '../lib/formatDate.js'
import { readSnapshot } from '../lib/snapshot.js'
import Daily from './Daily.jsx'

vi.mock('../lib/dailyConfig.js', () => ({ DAILY_SALT: 'test' }))
vi.mock('../lib/snapshot.js', async (importOriginal) => ({
  ...(await importOriginal()),
  readSnapshot: vi.fn(),
}))

const TITLES = [
  'Astral Chain',
  'Bayonetta 3',
  'Celeste',
  'Dead Cells',
  'Hades',
  'Metroid Dread',
  'Octopath Traveler',
  'Pikmin 4',
  'Sea of Stars',
  'Tunic',
]

const ITEMS = [
  ...TITLES.map((title, index) => ({
    id: index + 1,
    type: 'game',
    title,
    wanted: false,
    platform: index % 2 ? 'Nintendo Switch' : 'Nintendo Switch 2',
    year: 2015 + index,
    release_date: `${2015 + index}-05-01`,
    genres: index % 3 ? ['Adventure'] : ['Platform', 'Indie'],
    time_to_beat_hours: 4 + index * 3,
  })),
  // Never in the pool: a want, a book, and a game with no size.
  { id: 90, type: 'game', title: 'Wanted Game', wanted: true },
  { id: 91, type: 'book', title: 'A Book' },
  { id: 92, type: 'game', title: 'No Size', platform: 'PC', year: 2020 },
]

// Noon in Denver on 12 November 2026: day 3 from the epoch.
const NOON = new Date('2026-11-12T19:00:00Z')

function picks() {
  return picksThrough(ownerDay(), dailyPool(ITEMS), 'test')
}

function answer() {
  return picks().at(-1).item
}

function wrong(count) {
  return dailyPool(ITEMS)
    .filter((item) => item.id !== answer().id)
    .slice(0, count)
}

function renderPage(url = '/daily') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Daily />
    </MemoryRouter>,
  )
}

async function guess(user, title) {
  const box = screen.getByRole('combobox', { name: 'Your guess' })
  await user.clear(box)
  await user.type(box, `${title}{Enter}`)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOON)
  vi.mocked(readSnapshot).mockReset()
  vi.mocked(readSnapshot).mockImplementation(async (name) =>
    name === 'items' ? ITEMS : null,
  )
})

afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
})

describe('Daily', () => {
  it('opens on an empty board for today, reading only the snapshot', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const { container } = renderPage()
    expect(
      screen.getByRole('heading', { level: 1, name: 'Daily game' }),
    ).toBeInTheDocument()
    expect(await screen.findByText('Day 3 · Nov 12')).toBeInTheDocument()
    expect(screen.getByText(/Guess the game on my shelf in six/)).toBeVisible()
    expect(screen.getByRole('table')).toHaveAccessibleName(
      `0 of ${MAX_GUESSES} guesses`,
    )
    // No streak row before the first finished day.
    expect(screen.queryByText('Streak')).toBeNull()
    expect(readSnapshot).toHaveBeenCalledWith('items')
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(await axeViolations(container)).toEqual([])
    fetchSpy.mockRestore()
  })

  it('puts the guess input above the board', async () => {
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    const input = screen.getByRole('combobox', { name: 'Your guess' })
    const board = screen.getByRole('table')
    expect(
      input.compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('puts the legend above the board and explains the arrows', async () => {
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    const legend = document.getElementById('daily-legend')
    const board = screen.getByRole('table')
    expect(
      legend.compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(legend).toHaveTextContent('↑ later or longer')
    expect(legend).toHaveTextContent('↓ earlier or shorter')
  })

  it('grades a miss, announces it and keeps it for a reload', async () => {
    const user = userEvent.setup()
    const [miss] = wrong(1)
    const { unmount } = renderPage()
    await screen.findByText('Day 3 · Nov 12')
    await guess(user, miss.title)

    expect(screen.getByRole('status')).toHaveTextContent(
      `Guess 1, ${miss.title}, graded.`,
    )
    // Read aloud, never drawn as body text under the board (#650).
    expect(screen.getByRole('status')).toHaveClass('visually-hidden')
    // Genre's column is the wider one on a phone, for words like Simulation.
    expect(screen.getByRole('columnheader', { name: 'Genre' })).toHaveClass(
      '[@media(max-width:34rem)]:w-[21%]',
    )
    const table = screen.getByRole('table')
    expect(table).toHaveAccessibleName(`1 of ${MAX_GUESSES} guesses`)
    expect(within(table).getByText(miss.title)).toBeInTheDocument()
    expect(screen.getByText(`Guess 2 of ${MAX_GUESSES}`)).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)).days[3]).toEqual({
      guesses: [miss.id],
      won: null,
    })

    unmount()
    renderPage()
    expect(
      await within(await screen.findByRole('table')).findByText(miss.title),
    ).toBeInTheDocument()
  })

  it('takes a guessed title out of the suggestions', async () => {
    const user = userEvent.setup()
    const [miss] = wrong(1)
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    await guess(user, miss.title)
    await user.type(screen.getByRole('combobox'), miss.title.slice(0, 4))
    expect(
      screen.queryByRole('option', { name: new RegExp(miss.title) }),
    ).toBeNull()
  })

  it('wins: shows the answer, the streak, and closes the input', async () => {
    const user = userEvent.setup()
    const { container } = renderPage()
    await screen.findByText('Day 3 · Nov 12')
    await guess(user, answer().title)

    expect(screen.getByRole('status')).toHaveTextContent('Solved in 1.')
    expect(
      screen.getByRole('heading', { name: 'Got it in 1.' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.getByText('Streak').parentElement).toHaveTextContent(
      'Streak 1',
    )
    expect(
      screen.getByRole('link', { name: 'See it on the shelf' }),
    ).toHaveAttribute('href', `/shelf/${answer().id}/`)
    expect(await axeViolations(container)).toEqual([])
  })

  it('moves focus to the outcome when the game ends, not on a restored day', async () => {
    const user = userEvent.setup()
    const { unmount } = renderPage()
    await screen.findByText('Day 3 · Nov 12')
    await guess(user, answer().title)
    expect(screen.getByRole('heading', { name: 'Got it in 1.' })).toHaveFocus()

    unmount()
    renderPage()
    const heading = await screen.findByRole('heading', { name: 'Got it in 1.' })
    expect(heading).not.toHaveFocus()
  })

  it('loses after six misses and names the answer', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    for (const item of wrong(MAX_GUESSES)) await guess(user, item.title)

    expect(screen.getByRole('status')).toHaveTextContent(
      `Out of guesses. The answer was ${answer().title}.`,
    )
    expect(
      screen.getByRole('heading', {
        name: `Not today. It was ${answer().title}.`,
      }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.getByText('Streak').parentElement).toHaveTextContent(
      'Streak 0',
    )
  })

  it('says so when a typed title is not on the shelf', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    await guess(user, 'Zelda Nonexistent')
    expect(screen.getByRole('status')).toHaveTextContent('Not on the shelf.')
    // A rejection is for sighted players too (#650 hid only the graded line).
    expect(screen.getByRole('status')).not.toHaveClass('visually-hidden')
    expect(screen.getByRole('table')).toHaveAccessibleName(
      `0 of ${MAX_GUESSES} guesses`,
    )
  })

  it('says so when a title was already guessed', async () => {
    const user = userEvent.setup()
    const [miss] = wrong(1)
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    await guess(user, miss.title)
    await guess(user, miss.title)
    expect(screen.getByRole('status')).toHaveTextContent(
      `Already guessed ${miss.title}.`,
    )
    expect(screen.getByRole('table')).toHaveAccessibleName(
      `1 of ${MAX_GUESSES} guesses`,
    )
  })

  it('keeps a lost day closed when a guessed game has left the pool', async () => {
    // Six guesses recorded, one of them a game no longer in the pool: the
    // board shows five rows, but the day is over.
    const guesses = [92, ...wrong(5).map((item) => item.id)]
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        lastDay: 3,
        streak: 0,
        played: 1,
        guessesTotal: 0,
        days: { 3: { guesses, won: false } },
      }),
    )
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(
      screen.getByRole('heading', {
        name: `Not today. It was ${answer().title}.`,
      }),
    ).toBeInTheDocument()
  })

  it("links yesterday's answer", async () => {
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    const yesterday = picks().at(-2).item
    expect(screen.getByText('Yesterday’s answer:')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: yesterday.title })).toHaveAttribute(
      'href',
      `/shelf/${yesterday.id}/`,
    )
  })

  it('has no Yesterday line on day one', async () => {
    vi.setSystemTime(new Date('2026-11-10T19:00:00Z'))
    renderPage()
    await screen.findByText('Day 1 · Nov 10')
    expect(screen.queryByText('Yesterday’s answer:')).toBeNull()
  })

  it('rolls over to the next day when the tab is looked at again', async () => {
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    vi.setSystemTime(new Date('2026-11-13T19:00:00Z'))
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(await screen.findByText('Day 4 · Nov 13')).toBeInTheDocument()
  })

  it('re-reads storage on rollover, so another tab’s day is not undone', async () => {
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    // Another tab plays day 4 to a win while this one sits in the background.
    vi.setSystemTime(new Date('2026-11-13T19:00:00Z'))
    const dayFour = answer()
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        lastDay: 4,
        streak: 1,
        played: 1,
        guessesTotal: 1,
        days: { 4: { guesses: [dayFour.id], won: true } },
      }),
    )
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await screen.findByText('Day 4 · Nov 13')
    expect(
      screen.getByRole('heading', { name: 'Got it in 1.' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it("clears the last day's status line when it rolls over", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    await guess(user, answer().title)
    expect(screen.getByRole('status')).toHaveTextContent('Solved in 1.')

    vi.setSystemTime(new Date('2026-11-13T19:00:00Z'))
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await screen.findByText('Day 4 · Nov 13')
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('says when the first puzzle opens, before the epoch', async () => {
    vi.setSystemTime(new Date('2026-11-09T19:00:00Z'))
    renderPage()
    expect(
      await screen.findByText(
        /The first daily game opens on November 10, 2026/,
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/No puzzle today/)).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('shows the empty line when there is no snapshot', async () => {
    vi.mocked(readSnapshot).mockResolvedValue(null)
    renderPage()
    expect(await screen.findByText(/No puzzle today/)).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('holds the kicker line, hidden from readers, only while the snapshot loads (#978)', async () => {
    renderPage()
    const held = document.querySelector('[data-kicker-placeholder]')
    expect(held).toHaveAttribute('aria-hidden', 'true')
    expect(held.closest('.kicker')).toHaveTextContent(/^\s*$/)
    expect(await screen.findByText('Day 3 · Nov 12')).toBeInTheDocument()
    expect(document.querySelector('[data-kicker-placeholder]')).toBeNull()
  })

  it('leaves no empty kicker once the load ends with no day', async () => {
    vi.mocked(readSnapshot).mockResolvedValue(null)
    renderPage()
    expect(document.querySelector('[data-kicker-placeholder]')).not.toBeNull()
    await screen.findByText(/No puzzle today/)
    expect(document.querySelector('[data-kicker-placeholder]')).toBeNull()
    expect(document.querySelector('.kicker')).toBeNull()
  })

  it('survives a throwing localStorage', async () => {
    const user = userEvent.setup()
    const getItem = vi
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('blocked')
      })
    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('blocked')
      })
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    await guess(user, answer().title)
    expect(
      screen.getByRole('heading', { name: 'Got it in 1.' }),
    ).toBeInTheDocument()
    getItem.mockRestore()
    setItem.mockRestore()
  })

  // #534: the page's header, board card and stats come from the design system.
  it('heads the page with the shared PageHeader, the day above the title', async () => {
    renderPage()
    const day = await screen.findByText('Day 3 · Nov 12')
    const h1 = screen.getByRole('heading', { level: 1, name: 'Daily game' })
    const header = h1.closest('header.page-header')
    expect(header).not.toBeNull()
    expect(header).toContainElement(day)
    expect(
      day.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(header.querySelector('.daily-lede')).not.toBeNull()
  })

  it('keeps the card at body size and lets the suggestion list overflow it', async () => {
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    const card = screen.getByRole('table').closest('[data-slot="card"]')
    const classes = card.className.split(' ')
    expect(classes).toContain('text-[1rem]')
    expect(classes).not.toContain('text-sm')
    expect(classes).toContain('overflow-visible')
    expect(classes).not.toContain('overflow-hidden')
  })

  it('plays inside one card, and shows the streak as badges', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    const card = screen.getByRole('table').closest('[data-slot="card"]')
    expect(card).not.toBeNull()
    expect(card).toContainElement(screen.getByRole('combobox'))
    await guess(user, answer().title)
    const streak = screen.getByText('Streak')
    expect(streak.closest('[data-slot="badge"]')).not.toBeNull()
  })
})

// #864: past days as practice at /daily?day=YYYY-MM-DD.
describe('Daily practice', () => {
  const DAY = '2026-11-11'

  function practiceAnswer(isoDay = DAY) {
    return picksThrough(isoDay, dailyPool(ITEMS), 'test').at(-1).item
  }

  function practiceWrong(count, isoDay = DAY) {
    return dailyPool(ITEMS)
      .filter((item) => item.id !== practiceAnswer(isoDay).id)
      .slice(0, count)
  }

  it('plays a past day as practice, labelled, with no share button', async () => {
    const user = userEvent.setup()
    renderPage(`/daily?day=${DAY}`)
    expect(await screen.findByText('Practice · Nov 11')).toBeInTheDocument()
    expect(screen.getByText(/doesn.t count toward your streak/)).toBeVisible()
    await guess(user, practiceAnswer().title)
    expect(
      screen.getByRole('heading', { name: 'Got it in 1.' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull()
    expect(
      screen.getByRole('link', { name: 'Back to today’s game' }),
    ).toHaveAttribute('href', '/daily')
  })

  it('records only to the archive and leaves daily:v1 and the streak alone', async () => {
    const user = userEvent.setup()
    const before = JSON.stringify({
      lastDay: 2,
      streak: 4,
      played: 5,
      guessesTotal: 12,
      days: { 2: { guesses: [1], won: true } },
    })
    localStorage.setItem(STORAGE_KEY, before)
    renderPage(`/daily?day=${DAY}`)
    await screen.findByText('Practice · Nov 11')
    await guess(user, practiceAnswer().title)

    expect(localStorage.getItem(STORAGE_KEY)).toBe(before)
    const archive = JSON.parse(localStorage.getItem(ARCHIVE_KEY))
    expect(archive.days[DAY]).toEqual({
      guesses: [practiceAnswer().id],
      won: true,
      answer_id: practiceAnswer().id,
    })
  })

  it('leaves daily:v1 unwritten through a lost practice game', async () => {
    const user = userEvent.setup()
    renderPage(`/daily?day=${DAY}`)
    await screen.findByText('Practice · Nov 11')
    for (const item of practiceWrong(MAX_GUESSES)) {
      await guess(user, item.title)
    }
    expect(
      screen.getByRole('heading', { name: /Not today/ }),
    ).toBeInTheDocument()
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
    const day = JSON.parse(localStorage.getItem(ARCHIVE_KEY)).days[DAY]
    expect(day.won).toBe(false)
    expect(day.answer_id).toBe(practiceAnswer().id)
  })

  it('restores a practice day on reload and keeps the answer id it recorded', async () => {
    // The day was recorded against an answer that is still in the pool but
    // is not what the pool picks now: the recorded one is what is shown.
    const recorded = practiceWrong(1)[0]
    localStorage.setItem(
      ARCHIVE_KEY,
      JSON.stringify({
        days: {
          [DAY]: { guesses: [recorded.id], won: true, answer_id: recorded.id },
        },
      }),
    )
    renderPage(`/daily?day=${DAY}`)
    expect(
      await screen.findByRole('heading', { name: 'Got it in 1.' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: recorded.title }),
    ).toBeInTheDocument()
  })

  it('shows no title when the recorded answer has left the pool', async () => {
    localStorage.setItem(
      ARCHIVE_KEY,
      JSON.stringify({
        days: {
          [DAY]: {
            guesses: [practiceWrong(1)[0].id],
            won: false,
            answer_id: 'gone',
          },
        },
      }),
    )
    renderPage(`/daily?day=${DAY}`)
    await screen.findByText('Practice · Nov 11')
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(
      screen.queryByRole('link', { name: 'See it on the shelf' }),
    ).toBeNull()
    expect(screen.getByText('This practice day is finished.')).toBeVisible()
  })

  it.each(['2026-11-12', '2026-11-13', '2026-11-09', 'banana', '2026-02-30'])(
    'falls back to today for ?day=%s',
    async (value) => {
      renderPage(`/daily?day=${value}`)
      expect(await screen.findByText('Day 3 · Nov 12')).toBeInTheDocument()
      expect(screen.queryByText(/Practice/)).toBeNull()
    },
  )

  it('plays the epoch itself as practice', async () => {
    renderPage('/daily?day=2026-11-10')
    expect(await screen.findByText('Practice · Nov 10')).toBeInTheDocument()
  })

  it('offers past days under a finished board, with played marks', async () => {
    const user = userEvent.setup()
    localStorage.setItem(
      ARCHIVE_KEY,
      JSON.stringify({
        days: { [DAY]: { guesses: [1], won: false, answer_id: 2 } },
      }),
    )
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    expect(screen.queryByText('Play a past day')).toBeNull()
    await guess(user, answer().title)
    expect(screen.getByText('Play a past day')).toBeVisible()
    const links = screen.getAllByRole('link', { name: /Nov 1[01] ·/ })
    expect(links.map((link) => link.textContent)).toEqual([
      'Nov 11 · played',
      'Nov 10 · unplayed',
    ])
    expect(links[0]).toHaveAttribute('href', '/daily?day=2026-11-11')
  })

  it('goes to a typed older day, and ignores an invalid one', async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    await guess(user, answer().title)
    const input = screen.getByLabelText('Pick a date')
    expect(input).toHaveAttribute('min', '2026-11-10')
    expect(input).toHaveAttribute('max', '2026-11-11')
    const go = screen.getByRole('button', { name: 'Go' })
    expect(go).toBeDisabled()
    await user.type(input, '2026-11-10')
    await user.click(go)
    expect(await screen.findByText('Practice · Nov 10')).toBeInTheDocument()
  })
  it('moves focus to the heading and scrolls up when the game changes', async () => {
    const user = userEvent.setup()
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    renderPage(`/daily?day=${DAY}`)
    await screen.findByText('Practice · Nov 11')
    expect(scroll).not.toHaveBeenCalled()
    expect(document.body).toHaveFocus()
    await user.click(screen.getByRole('link', { name: 'Back to today’s game' }))
    expect(await screen.findByText('Day 3 · Nov 12')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
    expect(scroll).toHaveBeenCalledWith(0, 0)
    scroll.mockRestore()
  })

  it('drops the practice status line when going back to today', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    renderPage(`/daily?day=${DAY}`)
    await screen.findByText('Practice · Nov 11')
    await guess(user, practiceWrong(1)[0].title)
    expect(screen.getByRole('status')).toHaveTextContent('Guess 1')
    await user.click(screen.getByRole('link', { name: 'Back to today’s game' }))
    await screen.findByText('Day 3 · Nov 12')
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(screen.getByRole('combobox', { name: 'Your guess' })).toHaveValue('')
  })

  it('says the allowed range beside the date input and marks in-progress days', async () => {
    const user = userEvent.setup()
    localStorage.setItem(
      ARCHIVE_KEY,
      JSON.stringify({
        days: { [DAY]: { guesses: [1], won: null, answer_id: null } },
      }),
    )
    renderPage()
    await screen.findByText('Day 3 · Nov 12')
    await guess(user, answer().title)
    expect(screen.getByLabelText('Pick a date')).toHaveAccessibleDescription(
      'Nov 10 to Nov 11',
    )
    expect(
      screen.getByRole('link', { name: 'Nov 11 · in progress' }),
    ).toBeInTheDocument()
  })
})
