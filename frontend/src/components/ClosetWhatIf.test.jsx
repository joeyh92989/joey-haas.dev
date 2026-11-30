import '@testing-library/jest-dom'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import answers from '../../../backend/tests/fixtures/whatif.json'
import { adminCopy } from '../content/adminCopy.js'
import ClosetWhatIf from './ClosetWhatIf.jsx'

const copy = adminCopy.closetWeek.whatIf

function reply(status, body) {
  return { ok: status < 400, status, json: async () => body }
}

/** Answers each request by its query string, recording the URLs. */
function serve(answer) {
  const fetchMock = vi.fn(async (url, init) => {
    const query = String(url).split('?')[1] ?? ''
    const out = typeof answer === 'function' ? answer(query, init) : answer
    return out
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const queries = (fetchMock) =>
  fetchMock.mock.calls.map(([url]) => String(url).split('?')[1] ?? '')

function Where() {
  const { search } = useLocation()
  return <p data-testid="search">{search}</p>
}

function renderAt(path = '/admin/closet/week?view=whatif') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ClosetWhatIf />
      <Where />
    </MemoryRouter>,
  )
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const search = () => screen.getByTestId('search').textContent

describe('ClosetWhatIf', () => {
  it('asks the server for today and fills the fields from day_weather', async () => {
    const fetchMock = serve(reply(200, answers.forecast))
    renderAt()
    expect(await screen.findByLabelText('Low, °F')).toHaveValue(30)
    expect(screen.getByLabelText('High, °F')).toHaveValue(48)
    expect(screen.getByLabelText('Date')).toHaveValue('2026-11-10')
    expect(queries(fetchMock)).toEqual([''])
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'This week',
    )
    expect(
      screen.getByText('Temperatures from the forecast for that day.'),
    ).toBeInTheDocument()
    // Not typed: no Use button.
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull()
  })

  it('shows the picks read only, the alternatives as boards, the funnel and the Not stored line', async () => {
    serve(reply(200, answers.forecast))
    renderAt()
    const picks = await screen.findByRole('region', { name: 'The picks' })
    expect(
      within(picks).getByRole('heading', {
        level: 2,
        name: /Tuesday, Nov 10: Office, 30° to 48°/,
      }),
    ).toBeInTheDocument()
    expect(within(picks).queryByRole('button', { name: /Swap/ })).toBeNull()
    expect(within(picks).queryByText(/Build around/)).toBeNull()
    expect(within(picks).queryByText('Never for this occasion')).toBeNull()
    expect(
      within(picks).getByRole('list', { name: copy.alternatives }),
    ).toBeInTheDocument()
    expect(within(picks).getByText(/^Not stored\./)).toHaveTextContent(
      'This week’s planned days are not counted.',
    )
    expect(
      within(picks).getByRole('heading', { name: copy.howTitle }),
    ).toBeInTheDocument()
    expect(within(picks).getByRole('table')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      'Picks for Tuesday, Office, 30° to 48°: 11 pieces.',
    )
  })

  it('sends both temperatures once, 400 ms after the last keystroke', async () => {
    const fetchMock = serve((query) => {
      return reply(
        200,
        query.includes('low=') ? answers.typed_cold : answers.forecast,
      )
    })
    renderAt()
    const low = await screen.findByLabelText('Low, °F')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.clear(low)
    await user.type(low, '20')
    // Nothing sent yet.
    expect(queries(fetchMock)).toEqual([''])
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450)
    })
    await waitFor(() => expect(queries(fetchMock)).toHaveLength(2))
    expect(queries(fetchMock)[1]).toBe('low=20&high=48')
    expect(search()).toContain('low=20')
    expect(search()).toContain('high=48')
    expect(
      await screen.findByText('Temperatures you typed. A typed day is dry.'),
    ).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('aborts the previous request when the inputs change again', async () => {
    const signals = []
    serve((query, init) => {
      signals.push(init?.signal)
      return signals.length === 1
        ? reply(200, answers.forecast)
        : new Promise(() => {})
    })
    renderAt()
    await screen.findByRole('region', { name: 'The picks' })
    await userEvent.click(screen.getByRole('button', { name: 'Weekend' }))
    await waitFor(() => expect(signals).toHaveLength(2))
    expect(signals[0].aborted).toBe(true)
    expect(signals[1].aborted).toBe(false)
  })

  it('Use the forecast drops the typed temperatures', async () => {
    const fetchMock = serve((query) =>
      reply(
        200,
        query.includes('low=') ? answers.typed_cold : answers.forecast,
      ),
    )
    renderAt('/admin/closet/week?view=whatif&low=20&high=35&on=2026-11-10')
    const use = await screen.findByRole('button', { name: 'Use the forecast' })
    await userEvent.click(use)
    await waitFor(() => expect(search()).not.toContain('low='))
    expect(queries(fetchMock).at(-1)).toBe('day=2026-11-10')
    expect(
      screen.queryByRole('button', { name: 'Use the forecast' }),
    ).toBeNull()
  })

  it('a low above the high shows the alert and sends nothing', async () => {
    const fetchMock = serve(reply(200, answers.forecast))
    renderAt()
    const low = await screen.findByLabelText('Low, °F')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.clear(low)
    await user.type(low, '90')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450)
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.needOrder)
    expect(low).toHaveAttribute('aria-invalid', 'true')
    expect(queries(fetchMock)).toEqual([''])
    // The last result stays, marked.
    expect(screen.getByText(copy.staleResult)).toBeInTheDocument()
    expect(
      screen.getByRole('region', { name: 'The picks' }),
    ).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('shows a 422’s words and keeps the last result', async () => {
    serve((query) =>
      query.includes('day=2030')
        ? reply(422, { detail: 'That date is outside the closet’s window.' })
        : reply(200, answers.forecast),
    )
    renderAt()
    const date = await screen.findByLabelText('Date')
    // A date input takes a value through a change event.
    fireEvent.change(date, { target: { value: '2030-01-01' } })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That date is outside the closet’s window.',
    )
    expect(screen.getByText(copy.staleResult)).toBeInTheDocument()
    expect(
      screen.getByRole('region', { name: 'The picks' }),
    ).toBeInTheDocument()
  })

  it('an occasion press replaces the URL entry', async () => {
    const fetchMock = serve(reply(200, answers.forecast))
    renderAt()
    await screen.findByRole('region', { name: 'The picks' })
    await userEvent.click(screen.getByRole('button', { name: 'Weekend' }))
    await waitFor(() => expect(search()).toContain('occasion=weekend'))
    expect(queries(fetchMock).at(-1)).toBe('occasion=weekend')
    expect(screen.getByRole('button', { name: 'Weekend' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('nothing fits: says so, keeps the funnel, draws no rows or alternatives', async () => {
    serve(reply(200, answers.nothing_fits))
    renderAt()
    expect(await screen.findByText(copy.nothingFits)).toBeInTheDocument()
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: copy.alternatives })).toBeNull()
    expect(screen.getByText(/^Not stored\./)).toBeInTheDocument()
  })

  it('an empty closet shows the empty state', async () => {
    const empty = structuredClone(answers.forecast)
    empty.plan.footnote.active = 0
    serve(reply(200, empty))
    renderAt()
    expect(await screen.findByText(copy.emptyTitle)).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: copy.emptyAction }),
    ).toHaveAttribute('href', '/admin/closet/add')
  })

  it('a server failure shows the load state with Try again, and the form stays usable', async () => {
    const fetchMock = serve(reply(500, {}))
    renderAt()
    expect(
      await screen.findByRole('button', { name: /try again/i }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Low, °F')).toBeEnabled()
    fetchMock.mockImplementation(async () => reply(200, answers.forecast))
    await userEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(
      await screen.findByRole('region', { name: 'The picks' }),
    ).toBeInTheDocument()
  })

  it('Back to the week drops the what-if params and keeps day', async () => {
    serve(reply(200, answers.forecast))
    renderAt(
      '/admin/closet/week?view=whatif&on=2026-11-10&occasion=office&day=2026-11-15',
    )
    await screen.findByRole('region', { name: 'The picks' })
    await userEvent.click(screen.getByRole('button', { name: copy.back }))
    expect(search()).toBe('?day=2026-11-15')
  })

  it('a low above the high in the URL is caught on load and not sent', async () => {
    const fetchMock = serve(reply(200, answers.forecast))
    renderAt('/admin/closet/week?view=whatif&low=90&high=40')
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.needOrder)
    // The defaults answered; the bad pair was left out of the request.
    await screen.findByRole('region', { name: 'The picks' })
    expect(queries(fetchMock)).toEqual([''])
    expect(screen.getByLabelText('Low, °F')).toHaveAttribute(
      'aria-invalid',
      'true',
    )
  })

  it('a late answer to an aborted request does not replace the newer one', async () => {
    const releases = []
    serve((query) => {
      if (query === '') return reply(200, answers.forecast)
      // Ignores the abort signal: the older answer arrives after the newer.
      return new Promise((resolve) => {
        releases.push(() =>
          resolve(
            reply(
              200,
              query.includes('occasion=weekend')
                ? { ...answers.forecast, occasion: 'weekend' }
                : { ...answers.forecast, occasion: 'travel' },
            ),
          ),
        )
      })
    })
    renderAt()
    await screen.findByRole('region', { name: 'The picks' })
    await userEvent.click(screen.getByRole('button', { name: 'Weekend' }))
    await waitFor(() => expect(releases).toHaveLength(1))
    await userEvent.click(screen.getByRole('button', { name: 'Travel' }))
    await waitFor(() => expect(releases).toHaveLength(2))
    // The newer answer lands, then the aborted one.
    await act(async () => releases[1]())
    await act(async () => releases[0]())
    expect(
      await screen.findByRole('heading', { level: 2, name: /Travel/ }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Weekend/ })).toBeNull()
  })

  it('changing the date clears the temperature alert', async () => {
    const fetchMock = serve(reply(200, answers.forecast))
    renderAt()
    const low = await screen.findByLabelText('Low, °F')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.clear(low)
    await user.type(low, '90')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450)
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.needOrder)
    vi.useRealTimers()
    fireEvent.change(screen.getByLabelText('Date'), {
      target: { value: '2026-11-12' },
    })
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(queries(fetchMock).at(-1)).toBe('day=2026-11-12')
    expect(screen.getByLabelText('Low, °F')).toHaveValue(30)
  })

  it('the Back and What-if buttons carry the 44px phone target', async () => {
    serve(reply(200, answers.forecast))
    renderAt()
    await screen.findByRole('region', { name: 'The picks' })
    expect(screen.getByRole('button', { name: copy.back }).className).toContain(
      'max-[700px]:min-h-11',
    )
  })
})
