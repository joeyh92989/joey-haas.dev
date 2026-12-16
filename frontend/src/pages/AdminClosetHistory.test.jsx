import '@testing-library/jest-dom'
import { screen, waitFor, within } from '@testing-library/react'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AdminClosetHistory from './AdminClosetHistory.jsx'
import { adminCopy } from '../content/adminCopy.js'
import { ownerDay } from '../lib/formatDate.js'

const editor = vi.hoisted(() => ({ props: null }))
vi.mock('../components/HistoryEditorSheet.jsx', () => ({
  default: (props) => {
    editor.props = props
    return null
  },
}))

const copy = adminCopy.closetHistory

const GARMENTS = [
  { id: 'g1', name: 'Test oxford shirt', primary_hex: '#f4f4f0', image: null },
  { id: 'g2', name: 'Test indigo jeans', primary_hex: '#232c44', image: null },
  { id: 'g3', name: 'Test brown derbies', primary_hex: '#6b4a2e', image: null },
]

function day(date, extra = {}) {
  return {
    day: date,
    occasion: 'office',
    bike: false,
    source: 'own',
    editable: true,
    garments: [
      { slot: 'top', id: 'g1' },
      { slot: 'bottom', id: 'g2' },
    ],
    ...extra,
  }
}

function json(body, status = 200) {
  return { ok: status < 300, status, json: async () => body }
}

/** A fetch stub: `history` is called with the offset, `garments` is the list. */
function stub({ history, garments = GARMENTS } = {}) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      const path = String(url)
      calls.push(path)
      if (path.includes('/api/closet/garments')) {
        return json({ garments, counts: {} })
      }
      if (path.includes('/api/closet/history')) {
        const offset = Number(
          new URL(path, 'http://x').searchParams.get('offset'),
        )
        return history(offset)
      }
      return json({}, 404)
    }),
  )
  return calls
}

function renderPage() {
  return renderWithAdminClient(
    <MemoryRouter>
      <AdminClosetHistory />
    </MemoryRouter>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('AdminClosetHistory', () => {
  it('says it is loading, then lists worn days newest first', async () => {
    stub({
      history: () =>
        json({
          days: [day('2026-12-13'), day('2026-12-11', { bike: true })],
          total: 2,
          limit: 30,
          offset: 0,
        }),
    })
    renderPage()
    expect(screen.getByRole('status')).toHaveTextContent('Loading…')
    const rows = await screen.findAllByRole('heading', { level: 2 })
    expect(rows.map((h) => h.textContent)).toEqual([
      expect.stringContaining('Sun'),
      expect.stringContaining('Fri'),
    ])
    const list = screen.getByRole('list')
    const first = within(list).getAllByRole('listitem')[0]
    expect(first).toHaveTextContent('Dec 13')
    expect(first).toHaveTextContent('Office')
    expect(first).toHaveTextContent('2 pieces')
    expect(first).toHaveTextContent('Test oxford shirt, Test indigo jeans')
    expect(within(list).getAllByRole('listitem')[1]).toHaveTextContent(
      'Office, by bike',
    )
    expect(screen.getByText(copy.allShown(2))).toBeInTheDocument()
    expect(document.title).toContain('History')
  })

  it('names a piece that is no longer in the closet', async () => {
    stub({
      garments: [GARMENTS[0]],
      history: () =>
        json({ days: [day('2026-12-13')], total: 1, limit: 30, offset: 0 }),
    })
    renderPage()
    expect(await screen.findByText(/Test oxford shirt/)).toHaveTextContent(
      copy.unknownPiece,
    )
  })

  it('shows the failure with Try again, and recovers', async () => {
    let fail = true
    stub({
      history: () =>
        fail
          ? json({}, 500)
          : json({ days: [day('2026-12-13')], total: 1, limit: 30, offset: 0 }),
    })
    renderPage()
    const alert = await screen.findByRole('alert')
    expect(alert).toBeInTheDocument()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { level: 2 })).toBeInTheDocument()
  })

  it('shows an empty state that still offers the missed-day button', async () => {
    stub({
      history: () => json({ days: [], total: 0, limit: 30, offset: 0 }),
    })
    renderPage()
    expect(await screen.findByText(copy.emptyTitle)).toBeInTheDocument()
    expect(screen.getByText(copy.emptyLine)).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: copy.add })).toHaveLength(2)
  })

  it('offers Edit on editable days only, with a line saying why for older ones', async () => {
    stub({
      history: () =>
        json({
          days: [
            day('2026-12-13'),
            day('2026-11-20', { editable: false }),
            day('2026-11-19', { editable: false }),
          ],
          total: 3,
          limit: 30,
          offset: 0,
        }),
    })
    renderPage()
    await screen.findAllByRole('heading', { level: 2 })
    expect(
      screen.getByRole('button', { name: 'Edit Sunday, Dec 13' }),
    ).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Edit / })).toHaveLength(1)
    // One line, before the first read-only day.
    expect(screen.getAllByText(copy.cutoff)).toHaveLength(1)
    expect(screen.getByRole('separator')).toHaveTextContent(copy.cutoff)
  })

  it('loads more days and appends them', async () => {
    const first = Array.from({ length: 30 }, (_, i) =>
      day(`2026-12-${String(30 - i).padStart(2, '0')}`),
    )
    const calls = stub({
      history: (offset) =>
        offset === 0
          ? json({ days: first, total: 31, limit: 30, offset: 0 })
          : json({
              days: [day('2026-11-01', { editable: false })],
              total: 31,
              limit: 30,
              offset: 30,
            }),
    })
    renderPage()
    await screen.findByText(copy.shown(30, 31))
    await userEvent.click(screen.getByRole('button', { name: copy.loadMore }))
    await screen.findByText(copy.allShown(31))
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(31)
    expect(calls.some((c) => c.includes('offset=30'))).toBe(true)
  })

  it('keeps the days it has when loading more fails', async () => {
    const first = Array.from({ length: 30 }, (_, i) =>
      day(`2026-12-${String(30 - i).padStart(2, '0')}`),
    )
    stub({
      history: (offset) =>
        offset === 0
          ? json({ days: first, total: 40, limit: 30, offset: 0 })
          : json({}, 500),
    })
    renderPage()
    await screen.findByText(copy.shown(30, 40))
    await userEvent.click(screen.getByRole('button', { name: copy.loadMore }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      copy.loadMoreFailed,
    )
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(30)
    expect(
      screen.getByRole('button', { name: copy.loadMore }),
    ).toBeInTheDocument()
  })

  it('opens the editor for a day from Edit, and for a new one from the header', async () => {
    stub({
      history: () =>
        json({ days: [day('2026-12-13')], total: 1, limit: 30, offset: 0 }),
    })
    renderPage()
    await screen.findAllByRole('heading', { level: 2 })
    expect(editor.props).toMatchObject({ open: false })
    await userEvent.click(
      screen.getByRole('button', { name: 'Edit Sunday, Dec 13' }),
    )
    expect(editor.props).toMatchObject({
      open: true,
      day: '2026-12-13',
      initial: expect.objectContaining({ day: '2026-12-13' }),
    })
    editor.props.onClose()
    await waitFor(() => expect(editor.props.open).toBe(false))
    await userEvent.click(screen.getByRole('button', { name: copy.add }))
    expect(editor.props).toMatchObject({ open: true, day: null, initial: null })
  })

  it('reloads the list and says what happened after a save', async () => {
    let n = 0
    stub({
      history: () => {
        n += 1
        return json({
          days:
            n === 1
              ? [day('2026-12-13')]
              : [day('2026-12-13'), day('2026-12-12')],
          total: n === 1 ? 1 : 2,
          limit: 30,
          offset: 0,
        })
      },
    })
    renderPage()
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: copy.add }))
    editor.props.onSaved({ day: '2026-12-12', text: 'Saved Dec 12.' })
    expect(await screen.findByText('Saved Dec 12.')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(2),
    )
    expect(editor.props.open).toBe(false)
  })

  it('leaves today to the Today page: no Edit on it', async () => {
    const today = ownerDay()
    stub({
      history: () =>
        json({
          days: [day(today), day('2026-12-01')],
          total: 2,
          limit: 30,
          offset: 0,
        }),
    })
    renderPage()
    await screen.findAllByRole('heading', { level: 2 })
    expect(screen.getAllByRole('button', { name: /^Edit / })).toHaveLength(1)
  })

  it('moves focus to the status line after a save', async () => {
    stub({
      history: () =>
        json({ days: [day('2026-12-01')], total: 1, limit: 30, offset: 0 }),
    })
    renderPage()
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: copy.add }))
    editor.props.onSaved({ day: '2026-12-01', text: 'Saved Dec 1.' })
    const status = await screen.findByText('Saved Dec 1.')
    await waitFor(() => expect(status).toHaveFocus())
  })

  it('drops loaded extra pages on a save, so no day repeats', async () => {
    const page = (from, n) =>
      Array.from({ length: n }, (_, i) =>
        day(`2026-10-${String(from - i).padStart(2, '0')}`),
      )
    stub({
      history: (offset) =>
        json({
          days: offset === 0 ? page(30, 30) : page(10, 5),
          total: 35,
          limit: 30,
          offset,
        }),
    })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    renderPage()
    await screen.findAllByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: copy.loadMore }))
    await waitFor(() =>
      expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(35),
    )
    editor.props.onSaved({ day: '2026-10-30', text: 'Saved.' })
    await waitFor(() =>
      expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(30),
    )
    expect(
      errors.mock.calls.some((c) => String(c[0]).includes('same key')),
    ).toBe(false)
    errors.mockRestore()
  })

  it('says so when the list could not be re-read after a save', async () => {
    let n = 0
    stub({
      history: () => {
        n += 1
        return n === 1
          ? json({ days: [day('2026-12-01')], total: 1, limit: 30, offset: 0 })
          : json({}, 500)
      },
    })
    renderPage()
    await screen.findAllByRole('heading', { level: 2 })
    editor.props.onSaved({ day: '2026-12-01', text: 'Saved.' })
    expect(await screen.findByText(copy.rereadFailed)).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1)
  })
})
