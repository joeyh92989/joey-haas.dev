import '@testing-library/jest-dom'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import NeverRules from './NeverRules.jsx'

const row = (id, name, occasion, extra = {}) => ({
  id,
  garment_id: `g-${id}`,
  kind: 'never_for_occasion',
  occasion,
  day: null,
  created_at: '2026-11-21T12:00:00Z',
  name,
  slot: 'bottom',
  primary_color: 'black',
  primary_hex: '#111111',
  ...extra,
})

const RULES = [
  row('r1', 'grey chinos', 'weekend'),
  row('r2', 'black jeans', 'office'),
  row('r3', 'tan trench coat', 'weekend', { slot: 'outer' }),
  // A day row is not a rule; the panel ignores it.
  row('d1', 'white tee', null, { kind: 'not_today', day: '2026-11-29' }),
]

function reply(body, status = 200) {
  return { ok: status < 300, status, json: async () => body }
}

/** Stubs fetch; `state.rows` is what GET /feedback answers. */
function stub({ rows = RULES, remove, failReads = 0 } = {}) {
  const state = { rows, calls: [], failReads }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, options = {}) => {
      const method = options.method ?? 'GET'
      const path = new URL(String(url), 'http://x').pathname
      state.calls.push(`${method} ${path}`)
      if (method === 'GET' && path === '/api/closet/feedback') {
        if (state.failReads > 0) {
          state.failReads -= 1
          return reply({ detail: 'down' }, 500)
        }
      }
      if (method === 'GET' && path === '/api/closet/feedback')
        return reply({ day: '2026-11-29', feedback: state.rows })
      if (method === 'DELETE') {
        if (remove) return remove(path)
        state.rows = state.rows.filter(
          (r) => path.endsWith(`/${r.id}`) === false,
        )
        return reply(null, 204)
      }
      return reply({ detail: 'not stubbed' }, 404)
    }),
  )
  return state
}

const toggle = () => screen.getByRole('button', { name: /^Never rules/ })

afterEach(() => vi.unstubAllGlobals())

describe('NeverRules', () => {
  it('is shut and reads nothing until it is opened', async () => {
    const state = stub()
    render(<NeverRules occasion="office" />)
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(toggle()).toHaveTextContent(/^.?Never rules$/)
    expect(state.calls).toEqual([])
    expect(screen.queryByText('grey chinos')).toBeNull()
  })

  it('counts the chip, then all, and lists the chip occasion first', async () => {
    stub()
    render(<NeverRules occasion="office" />)
    await userEvent.click(toggle())
    expect(await screen.findByText('grey chinos')).toBeInTheDocument()
    expect(toggle()).toHaveTextContent('1 for Office · 3 in all')
    const titles = screen
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent)
    expect(titles).toEqual(['Never for Office', 'Never for Weekend'])
    expect(screen.queryByText('white tee')).toBeNull()
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
  })

  it('puts the weekend first when the weekend chip is in view', async () => {
    stub()
    render(<NeverRules occasion="weekend" />)
    await userEvent.click(toggle())
    await screen.findByText('grey chinos')
    const titles = screen
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent)
    expect(titles).toEqual(['Never for Weekend', 'Never for Office'])
    expect(toggle()).toHaveTextContent('2 for Weekend · 3 in all')
  })

  it('shows the empty state', async () => {
    stub({ rows: [] })
    render(<NeverRules occasion="office" />)
    await userEvent.click(toggle())
    expect(
      await screen.findByText(
        'No rules. Never for an occasion on a piece adds one.',
      ),
    ).toBeInTheDocument()
    expect(toggle()).toHaveTextContent('0 for Office · 0 in all')
  })

  it('asks first, then deletes, says so and moves focus to the line', async () => {
    const state = stub()
    render(<NeverRules occasion="office" />)
    await userEvent.click(toggle())
    await screen.findByText('black jeans')
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Remove the rule, black jeans never for Office',
      }),
    )
    expect(state.calls.filter((c) => c.startsWith('DELETE'))).toEqual([])
    expect(
      screen.getByText('The black jeans can be picked for Office again.'),
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Keep/ })).toHaveFocus(),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove the rule, black jeans' }),
    )
    await waitFor(() =>
      expect(state.calls.filter((c) => c.startsWith('DELETE'))).toEqual([
        'DELETE /api/closet/feedback/r2',
      ]),
    )
    const status = await screen.findByText(/^Removed\. The black jeans/)
    expect(status).toHaveFocus()
    expect(screen.queryByRole('button', { name: /black jeans/ })).toBeNull()
    expect(toggle()).toHaveTextContent('0 for Office · 2 in all')
    // Removing a rule asks the server for nothing but the delete and the list.
    expect(state.calls.every((c) => !c.includes('plan'))).toBe(true)
  })

  it('keeps the rule on Keep it and returns focus to Remove', async () => {
    const state = stub()
    render(<NeverRules occasion="office" />)
    await userEvent.click(toggle())
    await screen.findByText('black jeans')
    const arm = screen.getByRole('button', {
      name: 'Remove the rule, black jeans never for Office',
    })
    await userEvent.click(arm)
    await userEvent.click(screen.getByRole('button', { name: /^Keep/ }))
    expect(
      screen.getByRole('button', {
        name: 'Remove the rule, black jeans never for Office',
      }),
    ).toHaveFocus()
    expect(state.calls.some((c) => c.startsWith('DELETE'))).toBe(false)
    expect(screen.getByText('black jeans')).toBeInTheDocument()
  })

  it('shows the words of a failed delete and keeps the rule', async () => {
    stub({ remove: () => reply({ detail: 'No such feedback' }, 404) })
    render(<NeverRules occasion="office" />)
    await userEvent.click(toggle())
    await screen.findByText('black jeans')
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Remove the rule, black jeans never for Office',
      }),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove the rule, black jeans' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No such feedback',
    )
    expect(screen.getByText('black jeans')).toBeInTheDocument()
    expect(screen.queryByText(/^Removed\./)).toBeNull()
  })

  it('reads again when refreshKey changes, so a new rule appears', async () => {
    const state = stub({ rows: [] })
    const { rerender } = render(<NeverRules occasion="office" refreshKey={1} />)
    // Shut and never opened: a change reads nothing.
    rerender(<NeverRules occasion="office" refreshKey={2} />)
    expect(state.calls).toEqual([])
    await userEvent.click(toggle())
    await screen.findByText(/^No rules/)
    state.rows = [row('r9', 'navy chinos', 'office')]
    rerender(<NeverRules occasion="office" refreshKey={3} />)
    const list = await screen.findByRole('list')
    expect(within(list).getByText('navy chinos')).toBeInTheDocument()
    expect(toggle()).toHaveTextContent('1 for Office · 1 in all')
  })

  it('tries again after a failed first load, by reopening or by the button', async () => {
    const state = stub({ failReads: 2 })
    render(<NeverRules occasion="office" />)
    await userEvent.click(toggle())
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The rules could not be read.',
    )
    // Shut and open again: it reads again (still failing).
    await userEvent.click(toggle())
    await userEvent.click(toggle())
    await screen.findByRole('alert')
    expect(
      state.calls.filter((c) => c === 'GET /api/closet/feedback'),
    ).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('grey chinos')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says the removal failed on a network error, not that the read failed', async () => {
    stub({
      remove: () => {
        throw new Error('offline')
      },
    })
    render(<NeverRules occasion="office" />)
    await userEvent.click(toggle())
    await screen.findByText('black jeans')
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Remove the rule, black jeans never for Office',
      }),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove the rule, black jeans' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The rule could not be removed.',
    )
    expect(screen.getByText('black jeans')).toBeInTheDocument()
  })

  it('reads the list again when the delete finds the rule already gone', async () => {
    const state = stub({
      remove: () => {
        state.rows = state.rows.filter((r) => r.id !== 'r2')
        return reply({ detail: 'No such feedback' }, 404)
      },
    })
    render(<NeverRules occasion="office" />)
    await userEvent.click(toggle())
    await screen.findByText('black jeans')
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Remove the rule, black jeans never for Office',
      }),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove the rule, black jeans' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No such feedback',
    )
    await waitFor(() => expect(screen.queryByText('black jeans')).toBeNull())
    // The reload does not wipe the line, and focus lands on it.
    expect(screen.getByRole('alert')).toHaveFocus()
  })

  it('clears a removal error when a later read lands', async () => {
    stub({ remove: () => reply({ detail: 'No such feedback' }, 404) })
    const { rerender } = render(<NeverRules occasion="office" refreshKey={0} />)
    await userEvent.click(toggle())
    await screen.findByText('black jeans')
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Remove the rule, black jeans never for Office',
      }),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove the rule, black jeans' }),
    )
    await screen.findByRole('alert')
    rerender(<NeverRules occasion="office" refreshKey={1} />)
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})
