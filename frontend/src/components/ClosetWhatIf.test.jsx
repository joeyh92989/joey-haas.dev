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
      query.includes('day=2026-11-12')
        ? reply(422, { detail: 'That date is outside the closet’s window.' })
        : reply(200, answers.forecast),
    )
    renderAt()
    const date = await screen.findByLabelText('Date')
    // A date input takes a value through a change event.
    fireEvent.change(date, { target: { value: '2026-11-12' } })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That date is outside the closet’s window.',
    )
    expect(screen.getByText(copy.staleResult)).toBeInTheDocument()
    expect(
      screen.getByRole('region', { name: 'The picks' }),
    ).toBeInTheDocument()
  })

  it('a date outside the range is not sent; the client says the range', async () => {
    const fetchMock = serve(reply(200, answers.forecast))
    renderAt()
    const date = await screen.findByLabelText('Date')
    // A half-typed year: 0002-11-10, then 2028-01-01 (past the last day).
    fireEvent.change(date, { target: { value: '0002-11-10' } })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Pick a day from Nov 3, 2026 to Nov 10, 2027',
    )
    expect(date).toHaveAttribute('aria-invalid', 'true')
    expect(date).toHaveValue('0002-11-10')
    fireEvent.change(date, { target: { value: '2028-01-01' } })
    expect(queries(fetchMock)).toEqual([''])
    expect(screen.getByText(copy.staleResult)).toBeInTheDocument()
    // A day inside the range goes out and clears it.
    fireEvent.change(date, { target: { value: '2026-11-12' } })
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(queries(fetchMock).at(-1)).toBe('day=2026-11-12')
  })

  it('a date problem marks only the date field invalid', async () => {
    serve(reply(200, answers.forecast))
    renderAt()
    const date = await screen.findByLabelText('Date')
    fireEvent.change(date, { target: { value: '0002-11-10' } })
    await screen.findByRole('alert')
    expect(date).toHaveAttribute('aria-invalid', 'true')
    for (const name of ['Low, °F', 'High, °F']) {
      const field = screen.getByLabelText(name)
      expect(field).not.toHaveAttribute('aria-invalid')
      expect(field).not.toHaveAttribute('aria-describedby')
    }
  })

  it('clearing an out-of-range date empties the field and the alert', async () => {
    serve(reply(200, answers.forecast))
    renderAt()
    const date = await screen.findByLabelText('Date')
    fireEvent.change(date, { target: { value: '0002-11-10' } })
    await screen.findByRole('alert')
    fireEvent.change(date, { target: { value: '' } })
    expect(date).toHaveValue('')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(date).not.toHaveAttribute('aria-invalid')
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

describe('ClosetWhatIf temperature fields', () => {
  it('clearing a prefilled field mid-edit shows no alert; blur does', async () => {
    const fetchMock = serve(reply(200, answers.forecast))
    renderAt()
    const low = await screen.findByLabelText('Low, °F')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.clear(low)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450)
    })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(queries(fetchMock)).toEqual([''])
    await user.tab()
    // Tabbing to High keeps the pair open; leaving the pair checks it.
    expect(screen.queryByRole('alert')).toBeNull()
    await user.tab()
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.needBoth)
    vi.useRealTimers()
  })

  it('Enter sends at once, and leaving the pair sends without the wait', async () => {
    const fetchMock = serve((query) =>
      reply(
        200,
        query.includes('low=') ? answers.typed_cold : answers.forecast,
      ),
    )
    renderAt()
    const low = await screen.findByLabelText('Low, °F')
    await userEvent.clear(low)
    await userEvent.type(low, '20{Enter}')
    await waitFor(() =>
      expect(queries(fetchMock).at(-1)).toBe('low=20&high=48'),
    )
    const high = screen.getByLabelText('High, °F')
    await userEvent.clear(high)
    await userEvent.type(high, '40')
    await userEvent.tab()
    await userEvent.tab()
    await waitFor(() =>
      expect(queries(fetchMock).at(-1)).toBe('low=20&high=40'),
    )
  })

  it('shows the typed wording as soon as a temperature is typed', async () => {
    serve(reply(200, answers.forecast))
    renderAt()
    const low = await screen.findByLabelText('Low, °F')
    expect(
      screen.getByText('Temperatures from the forecast for that day.'),
    ).toBeInTheDocument()
    await userEvent.type(low, '5')
    expect(
      screen.getByText('Temperatures you typed. A typed day is dry.'),
    ).toBeInTheDocument()
  })

  it('the alert sits directly under the Low and High row, and the fields describe it', async () => {
    serve(reply(200, answers.forecast))
    renderAt('/admin/closet/week?view=whatif&low=90&high=40')
    const alert = await screen.findByRole('alert')
    const low = screen.getByLabelText('Low, °F')
    expect(alert.previousElementSibling).toContainElement(low)
    expect(low).toHaveAttribute('aria-describedby', alert.id)
  })

  it('a URL problem shows the raw values, with no forecast prefill in the other field', async () => {
    serve(reply(200, answers.forecast))
    renderAt('/admin/closet/week?view=whatif&low=20')
    await screen.findByRole('region', { name: 'The picks' })
    expect(screen.getByLabelText('Low, °F')).toHaveValue(20)
    expect(screen.getByLabelText('High, °F')).toHaveValue(null)
    expect(screen.getByRole('alert')).toHaveTextContent(copy.needBoth)
  })

  it('a URL pair out of order shows both raw values', async () => {
    serve(reply(200, answers.forecast))
    renderAt('/admin/closet/week?view=whatif&low=90&high=40')
    await screen.findByRole('region', { name: 'The picks' })
    expect(screen.getByLabelText('Low, °F')).toHaveValue(90)
    expect(screen.getByLabelText('High, °F')).toHaveValue(40)
  })

  it('a URL temperature outside the range gets the range line', async () => {
    serve(reply(200, answers.forecast))
    renderAt('/admin/closet/week?view=whatif&low=500&high=600')
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.needRange)
    expect(screen.getByLabelText('Low, °F')).toHaveValue(500)
  })
})

describe('ClosetWhatIf layout and words', () => {
  it('moves focus to the view’s heading on open', async () => {
    serve(reply(200, answers.forecast))
    renderAt()
    await screen.findByRole('region', { name: 'The picks' })
    expect(
      screen.getByRole('heading', { level: 2, name: copy.title }),
    ).toHaveFocus()
  })

  it('labels the alternatives with a visible Or', async () => {
    serve(reply(200, answers.forecast))
    renderAt()
    const picks = await screen.findByRole('region', { name: 'The picks' })
    const label = within(picks).getByText('Or')
    expect(label).toBeVisible()
    expect(within(picks).getByRole('list', { name: 'Or' })).toBeInTheDocument()
  })

  it('names the what-if’s day in the short lines, and every short slot the funnel marks', async () => {
    serve(reply(200, answers.forecast))
    renderAt()
    const picks = await screen.findByRole('region', { name: 'The picks' })
    // Outer, Mid, Bottom and Shoes are short in the fixture, as its funnel says.
    for (const line of [
      'Only 2 outer pieces fit on Tuesday.',
      'Only 2 mid layers fit on Tuesday.',
      'Only 2 bottoms fit on Tuesday.',
      'Only 2 pairs of shoes fit on Tuesday.',
    ]) {
      expect(within(picks).getByText(line)).toBeInTheDocument()
    }
    expect(within(picks).queryByText(/fits? today/)).toBeNull()
    const shortCells = within(picks).getAllByText(/^short$/)
    expect(shortCells).toHaveLength(4)
  })

  it('nothing fits: the Not stored line says nothing was picked', async () => {
    serve(reply(200, answers.nothing_fits))
    renderAt()
    expect(await screen.findByText(/^Not stored\./)).toHaveTextContent(
      'Nothing was picked for Tuesday; its plan is unchanged.',
    )
  })

  it('has no stray margin between the form and the picks', async () => {
    serve(reply(200, answers.forecast))
    renderAt()
    const picks = await screen.findByRole('region', { name: 'The picks' })
    expect(picks.className).toContain('mt-0')
    expect(
      screen.getByRole('region', { name: copy.title }).className,
    ).toContain('mt-0')
  })

  it('narrow-view targets follow the view’s width: chips, Bike, Back and Use the usual', async () => {
    serve(
      reply(200, {
        ...answers.forecast,
        defaults: { occasion: 'wfh', bike: false },
      }),
    )
    renderAt()
    await screen.findByRole('region', { name: 'The picks' })
    const tap = '@max-[700px]:min-h-11'
    for (const name of ['Office', 'Bike', copy.back, copy.useUsual]) {
      expect(screen.getByRole('button', { name }).className).toContain(tap)
    }
    expect(
      screen.getByRole('button', { name: copy.useUsual }).className,
    ).toContain('min-h-7')
    // The view is its own container, header included.
    expect(
      screen.getByRole('button', { name: copy.back }).closest('.\\@container'),
    ).not.toBeNull()
  })
})
