import '@testing-library/jest-dom'
import { screen, waitFor } from '@testing-library/react'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import HistoryEditorSheet from './HistoryEditorSheet.jsx'
import { adminCopy } from '../content/adminCopy.js'
import { ownerDay } from '../lib/formatDate.js'

const copy = adminCopy.closetHistory.editor

const GARMENTS = [
  g('t1', 'top', 'Test oxford shirt'),
  g('t2', 'top', 'Test henley'),
  g('b1', 'bottom', 'Test indigo jeans'),
  g('s1', 'shoes', 'Test brown derbies'),
  g('o1', 'outer', 'Test field jacket'),
]

function g(id, category, name) {
  return {
    id,
    category,
    name,
    status: 'active',
    primary_hex: '#334455',
    image: null,
    wears_12mo: 2,
    seasons: [],
  }
}

const chip = (n) => {
  const d = new Date(daysAgo(n))
  return `${d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })}, ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`
}

function json(body, status = 200) {
  return { ok: status < 300, status, json: async () => body }
}

function daysAgo(n) {
  const d = new Date(ownerDay())
  d.setUTCDate(d.getUTCDate() - n)
  return d.toISOString().slice(0, 10)
}

/** A fetch stub: `wore` and `del` answer the writes; `recorded` the history. */
function stub({
  wore = () => json({ moved: [] }, 201),
  del,
  recorded = [],
} = {}) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      const path = String(url)
      const method = init.method ?? 'GET'
      calls.push({ path, method, body: init.body && JSON.parse(init.body) })
      if (path.includes('/api/closet/garments'))
        return json({ garments: GARMENTS, counts: {} })
      if (path.includes('/api/closet/history'))
        return json({
          days: recorded.map((day) => ({ day, garments: [] })),
          total: recorded.length,
          limit: 30,
          offset: 0,
        })
      if (method === 'POST') return wore()
      if (method === 'DELETE') return del()
      throw new Error(`unexpected ${method} ${path}`)
    }),
  )
  return calls
}

const INITIAL = {
  day: daysAgo(2),
  occasion: 'wfh',
  bike: true,
  source: 'own',
  garments: [
    { slot: 'top', id: 't1' },
    { slot: 'bottom', id: 'b1' },
  ],
}

function mount(props = {}) {
  const onClose = vi.fn()
  const onSaved = vi.fn()
  renderWithAdminClient(
    <HistoryEditorSheet
      open
      day={null}
      initial={null}
      onClose={onClose}
      onSaved={onSaved}
      {...props}
    />,
  )
  return { onClose, onSaved }
}

const choose = (name) => userEvent.click(screen.getByRole('button', { name }))

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function close() {
    this.removeAttribute('open')
  }
})
afterEach(() => vi.unstubAllGlobals())

describe('HistoryEditorSheet add', () => {
  it('offers only the unrecorded days and records the chosen one', async () => {
    const calls = stub({ recorded: [daysAgo(0), daysAgo(1)] })
    const { onSaved } = mount()
    await screen.findByRole('button', { name: copy.save })
    const group = screen.getByRole('group', { name: copy.day })
    expect(group.querySelectorAll('button')).toHaveLength(13)
    expect(
      screen.queryByRole('button', { name: new RegExp(`^${chip(0)}`) }),
    ).toBeNull()
    expect(screen.getByRole('button', { name: copy.save })).toBeDisabled()
    expect(screen.getByText(copy.atLeastOne)).toBeInTheDocument()

    await choose(/^Top/)
    await choose(/^Test henley/)
    await choose(/^Bottom/)
    await choose(/^Test indigo/)
    await choose('Weekend')
    await choose('By bike')
    await userEvent.click(screen.getByRole('button', { name: copy.save }))

    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    const post = calls.find((c) => c.method === 'POST')
    expect(post.body).toEqual({
      day: daysAgo(2),
      occasion: 'weekend',
      bike: true,
      source: 'own',
      garments: [
        { slot: 'top', id: 't2' },
        { slot: 'bottom', id: 'b1' },
      ],
    })
    expect(onSaved.mock.calls[0][0].day).toBe(daysAgo(2))
    expect(onSaved.mock.calls[0][0].text).toMatch(/^Recorded /)
  })

  it('says so when every day in the window is recorded', async () => {
    stub({ recorded: Array.from({ length: 15 }, (_, i) => daysAgo(i)) })
    mount()
    expect(await screen.findByText(copy.noDays)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: copy.save })).toBeDisabled()
  })

  it('takes a piece out of an optional slot with the none choice', async () => {
    stub()
    mount()
    await screen.findByRole('button', { name: copy.save })
    await choose(/^Outer/)
    await choose(/^Test field jacket/)
    expect(screen.getByText('Test field jacket', { selector: 'strong' }))
    await choose(/^No outer/)
    expect(screen.getByText(copy.noneChosen('Outer'))).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^No outer/ })).toBeNull()
  })

  it('refuses a day with no piece', async () => {
    stub()
    mount()
    await screen.findByRole('button', { name: copy.save })
    expect(screen.getByRole('button', { name: copy.save })).toBeDisabled()
    await choose(/^Top/)
    await choose(/^Test oxford/)
    expect(screen.getByRole('button', { name: copy.save })).toBeEnabled()
  })
})

describe('HistoryEditorSheet edit', () => {
  it('starts from the recorded pieces with the day fixed', async () => {
    const calls = stub({
      wore: () => json({ moved: ['2026-12-10', '2026-12-11'] }, 201),
    })
    const { onSaved } = mount({ day: INITIAL.day, initial: INITIAL })
    await screen.findByText('Test oxford shirt', { selector: 'strong' })
    expect(screen.queryByRole('group', { name: copy.day })).toBeNull()
    await choose(/^Bottom/)
    expect(
      screen.getByText('Test indigo jeans', { selector: 'strong' }),
    ).toBeInTheDocument()
    await choose(/^Top/)
    await choose(/^Test henley/)
    await userEvent.click(screen.getByRole('button', { name: copy.saveEdit }))

    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    const post = calls.find((c) => c.method === 'POST')
    expect(post.body).toMatchObject({
      day: INITIAL.day,
      occasion: 'wfh',
      bike: true,
      garments: [
        { slot: 'top', id: 't2' },
        { slot: 'bottom', id: 'b1' },
      ],
    })
    expect(calls.some((c) => c.path.includes('/history'))).toBe(false)
    expect(onSaved.mock.calls[0][0].text).toMatch(/^Saved /)
    expect(onSaved.mock.calls[0][0].text).toContain('Also moved 2 later days')
  })

  it('keeps the choices on a busy answer and retries', async () => {
    let busy = true
    const calls = stub({
      wore: () => (busy ? json({}, 409) : json({ moved: [] }, 201)),
    })
    const { onSaved } = mount({ day: INITIAL.day, initial: INITIAL })
    await screen.findByText('Test oxford shirt', { selector: 'strong' })
    await choose(/^Top/)
    await choose(/^Test henley/)
    await userEvent.click(screen.getByRole('button', { name: copy.saveEdit }))

    expect(await screen.findByRole('alert')).toHaveTextContent(copy.busy)
    expect(onSaved).not.toHaveBeenCalled()
    expect(
      screen.getByText('Test henley', { selector: 'strong' }),
    ).toBeInTheDocument()

    busy = false
    await userEvent.click(screen.getByRole('button', { name: copy.retry }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    const posts = calls.filter((c) => c.method === 'POST')
    expect(posts).toHaveLength(2)
    expect(posts[1].body.garments[0]).toEqual({ slot: 'top', id: 't2' })
  })

  it('confirms the undo in the sheet, then reports it', async () => {
    const calls = stub({ del: () => json({}, 200) })
    const { onSaved } = mount({ day: INITIAL.day, initial: INITIAL })
    await screen.findByText('Test oxford shirt', { selector: 'strong' })
    await userEvent.click(screen.getByRole('button', { name: copy.undo }))
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    expect(screen.getByRole('group', { name: copy.undo })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: copy.undo }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(calls.find((c) => c.method === 'DELETE').path).toContain(
      `/api/closet/wore/${INITIAL.day}`,
    )
    expect(onSaved.mock.calls[0][0].day).toBe(INITIAL.day)
  })

  it('keeps the wear when the owner backs out of the undo', async () => {
    const calls = stub({ del: () => json({}, 200) })
    mount({ day: INITIAL.day, initial: INITIAL })
    await screen.findByText('Test oxford shirt', { selector: 'strong' })
    await userEvent.click(screen.getByRole('button', { name: copy.undo }))
    await userEvent.click(screen.getByRole('button', { name: copy.keep }))
    expect(screen.queryByRole('group', { name: copy.undo })).toBeNull()
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  })

  it('treats a 404 on undo as already gone', async () => {
    stub({ del: () => json({}, 404) })
    const { onSaved } = mount({ day: INITIAL.day, initial: INITIAL })
    await screen.findByText('Test oxford shirt', { selector: 'strong' })
    await userEvent.click(screen.getByRole('button', { name: copy.undo }))
    await userEvent.click(screen.getByRole('button', { name: copy.undo }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
  })

  it('shows an undo failure as an alert and stays open', async () => {
    stub({ del: () => json({}, 500) })
    const { onSaved } = mount({ day: INITIAL.day, initial: INITIAL })
    await screen.findByText('Test oxford shirt', { selector: 'strong' })
    await userEvent.click(screen.getByRole('button', { name: copy.undo }))
    await userEvent.click(screen.getByRole('button', { name: copy.undo }))
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.undoFailed)
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('retries the undo, never the save, after an undo failure', async () => {
    let fail = true
    const calls = stub({ del: () => json({}, fail ? 500 : 200) })
    const { onSaved } = mount({ day: INITIAL.day, initial: INITIAL })
    await screen.findByText('Test oxford shirt', { selector: 'strong' })
    await userEvent.click(screen.getByRole('button', { name: copy.undo }))
    await userEvent.click(screen.getByRole('button', { name: copy.undo }))
    await screen.findByRole('alert')
    expect(screen.queryByRole('button', { name: copy.retry })).toBeNull()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: copy.undo }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(2)
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('says a rejected day was not accepted', async () => {
    stub({ wore: () => json({}, 422) })
    mount({ day: INITIAL.day, initial: INITIAL })
    await screen.findByText('Test oxford shirt', { selector: 'strong' })
    await userEvent.click(screen.getByRole('button', { name: copy.saveEdit }))
    expect(await screen.findByRole('alert')).toHaveTextContent(copy.rejected)
  })
})
