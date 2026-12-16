import '@testing-library/jest-dom'
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ADMIN_KEYS } from '../lib/adminQueries.js'
import { CountsProbe, serveCounts } from '../testing/countsProbe.jsx'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import AdminCloset from './AdminCloset.jsx'
import { adminCopy } from '../content/adminCopy.js'

function garment(id, name, fields = {}) {
  return {
    id,
    name,
    category: 'top',
    subtype: null,
    brand: null,
    primary_color: null,
    primary_hex: null,
    secondary_color: null,
    secondary_hex: null,
    pattern: null,
    material: null,
    warmth: 2,
    formality: 2,
    seasons: [],
    notes: null,
    acquired_on: null,
    status: 'active',
    back_on: null,
    tag_source: 'model',
    tag_attempts: 0,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    image: `/api/closet/garments/${id}/image?v=1`,
    wears_12mo: 0,
    last_worn: null,
    ...fields,
  }
}

const GARMENTS = [
  garment('a', 'Navy oxford', { wears_12mo: 14, last_worn: '2026-11-06' }),
  garment('b', 'Grey chinos', { category: 'bottom', wears_12mo: 7 }),
  garment('c', 'Wool overcoat', {
    category: 'outer',
    warmth: 5,
    formality: 4,
    status: 'packed',
    back_on: '2027-05-01',
  }),
  garment('d', null, {
    category: null,
    status: 'untagged',
    tag_source: null,
    warmth: null,
    formality: null,
  }),
]

function closet(garments, temperature_flags = []) {
  const counts = {
    total: garments.length,
    in_hamper: garments.filter(
      (g) => g.in_hamper && (g.status === 'active' || g.status === 'packed'),
    ).length,
  }
  for (const s of ['untagged', 'active', 'packed', 'listed', 'gone'])
    counts[s] = garments.filter((g) => g.status === s).length
  return { garments, counts, temperature_flags }
}

function json(body, status = 200) {
  return { ok: status < 300, status, json: async () => body }
}

function stubApi(handlers = {}) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, options = {}) => {
      const path = String(url).replace(/^.*\/api/, '/api')
      const method = options.method ?? 'GET'
      calls.push({ method, path, body: options.body })
      const handler = handlers[`${method} ${path}`]
      if (handler) return handler(options)
      if (method === 'GET' && path === '/api/closet/garments')
        return json(closet(GARMENTS))
      return json({}, 404)
    }),
  )
  return calls
}

function renderCloset() {
  return renderWithAdminClient(
    <MemoryRouter>
      <AdminCloset />
    </MemoryRouter>,
  )
}

const tiles = () =>
  within(screen.getByRole('list'))
    .getAllByRole('link')
    .map((link) => link.getAttribute('href'))

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('AdminCloset', () => {
  it('opens on the active and untagged garments as tiles, with the counts line', async () => {
    stubApi()
    renderCloset()
    await screen.findByRole('list')
    expect(tiles()).toEqual([
      '/admin/closet/a',
      '/admin/closet/b',
      '/admin/closet/d',
    ])
    expect(
      screen.getByText('4 pieces · 2 active · 1 packed · 1 untagged'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Navy oxford, top, Worn 14×' }),
    ).toBeInTheDocument()
  })

  it('counts active pieces missing details and shows exactly those', async () => {
    stubApi({
      'GET /api/closet/garments': () =>
        json(
          closet([
            ...GARMENTS,
            garment('e', 'Plain tee', { warmth: null }),
            garment('f', 'Odd shirt', { formality: null }),
          ]),
        ),
    })
    renderCloset()
    await screen.findByRole('list')
    const button = screen.getByRole('button', { name: '2 pieces need details' })
    await userEvent.click(button)
    expect(tiles()).toEqual(['/admin/closet/e', '/admin/closet/f'])
    // The button again, or a status chip, gets the list back.
    await userEvent.click(button)
    expect(tiles()).toHaveLength(6 - 1)
    await userEvent.click(button)
    await userEvent.click(screen.getByRole('button', { name: /^Packed/ }))
    expect(tiles()).toEqual(['/admin/closet/c'])
  })

  it('draws the toggles as chips that show their pressed state (#676)', async () => {
    stubApi({
      'GET /api/closet/garments': () =>
        json(closet([garment('e', 'Plain tee', { warmth: null })])),
    })
    renderCloset()
    await screen.findByRole('list')
    const button = screen.getByRole('button', { name: '1 piece needs details' })
    expect(button.className).toContain('aria-pressed:')
    expect(button).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-pressed', 'true')
  })

  it('labels every filter chip row with visible text (#676)', async () => {
    stubApi()
    renderCloset()
    await screen.findByRole('list')
    for (const name of ['Status', 'Slot']) {
      const group = screen.getByRole('group', { name })
      const label = document.getElementById(
        group.getAttribute('aria-labelledby'),
      )
      expect(label).toHaveTextContent(name)
    }
  })

  it('puts the toggles and the two filter buttons in one Show only row (#676)', async () => {
    stubApi({
      'GET /api/closet/garments': () =>
        json(closet([garment('e', 'Plain tee', { warmth: null })])),
    })
    renderCloset()
    await screen.findByRole('list')
    const row = within(screen.getByRole('group', { name: 'Show only' }))
    expect(
      row.getByRole('button', { name: '1 piece needs details' }),
    ).toBeVisible()
    expect(
      within(screen.getByRole('group', { name: 'Status' })).queryByRole(
        'button',
        { name: /needs details/ },
      ),
    ).toBeNull()
  })

  it('has no needs-details button when every active piece is tagged', async () => {
    stubApi()
    renderCloset()
    await screen.findByRole('list')
    expect(screen.queryByRole('button', { name: /need.* details/ })).toBeNull()
  })

  it('says "1 piece needs details" for one', async () => {
    stubApi({
      'GET /api/closet/garments': () =>
        json(closet([garment('e', 'Plain tee', { warmth: null })])),
    })
    renderCloset()
    await screen.findByRole('list')
    expect(
      screen.getByRole('button', { name: '1 piece needs details' }),
    ).toBeInTheDocument()
  })

  it('counts pieces turned down as too cold or too warm and shows exactly those', async () => {
    stubApi({
      'GET /api/closet/garments': () =>
        json(
          closet(GARMENTS, [
            {
              garment_id: 'a',
              too_cold: 2,
              too_warm: 0,
              last_day: '2026-11-20',
            },
            {
              garment_id: 'b',
              too_cold: 0,
              too_warm: 1,
              last_day: '2026-11-18',
            },
          ]),
        ),
    })
    renderCloset()
    await screen.findByRole('list')
    const button = screen.getByRole('button', { name: 'Check warmth: 2' })
    expect(button).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-pressed', 'true')
    expect(tiles()).toEqual(['/admin/closet/a', '/admin/closet/b'])
    // The button again gets the list back.
    await userEvent.click(button)
    expect(tiles()).toHaveLength(3)
  })

  it('has no Check warmth button without temperature feedback', async () => {
    stubApi()
    renderCloset()
    await screen.findByRole('list')
    expect(screen.queryByRole('button', { name: /Check warmth/ })).toBeNull()
  })

  it('keeps a pressed Active chip strict: untagged pieces drop out', async () => {
    stubApi()
    renderCloset()
    await screen.findByRole('list')
    await userEvent.click(screen.getByRole('button', { name: /^Packed/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Active/ }))
    expect(tiles()).toEqual(['/admin/closet/a', '/admin/closet/b'])
  })

  it('filters by status, slot and the Warm toggle', async () => {
    stubApi()
    renderCloset()
    await screen.findByRole('list')
    await userEvent.click(screen.getByRole('button', { name: /Bottoms/ }))
    expect(tiles()).toEqual(['/admin/closet/b'])
    await userEvent.click(screen.getByRole('button', { name: /Bottoms/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Packed/ }))
    expect(
      screen.getByRole('link', {
        name: 'Wool overcoat, outer, Packed · back in May',
      }),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Untagged/ }))
    expect(
      screen.getByRole('link', {
        name: 'Untagged · add details, In the tag queue',
      }),
    ).toBeInTheDocument()
    // Warm counts the whole closet: only the packed overcoat is warm.
    await userEvent.click(screen.getByRole('button', { name: /^Untagged/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Warm/ }))
    expect(tiles()).toEqual(['/admin/closet/c'])
  })

  it('switches to the list and keeps the choice for the next visit', async () => {
    stubApi()
    const { unmount } = renderCloset()
    await screen.findByRole('list')
    await userEvent.click(screen.getByRole('button', { name: 'List' }))
    const table = screen.getByRole('table')
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Piece', 'Type', 'Wears 12 mo', 'Last worn', 'Season', 'Next'])
    expect(within(table).getByText('Nov 6')).toBeInTheDocument()
    unmount()

    renderCloset()
    expect(await screen.findByRole('table')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'List' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('has the add bar in place of ＋ Camera: type-only, ▤ Photos', async () => {
    stubApi()
    renderCloset()
    await screen.findByRole('list')
    expect(screen.getByRole('textbox', { name: 'Add' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Add from photos' }),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('Add garment photos')).toBeNull()
  })

  it('shows the photos waiting for tags and tags one batch on Tag now', async () => {
    const queued = [
      garment('e', null, { status: 'untagged', tag_source: null }),
      garment('f', null, { status: 'untagged', tag_source: null }),
      // Given up on: Clothes · Check asks about it, the queue does not.
      garment('g', null, {
        status: 'untagged',
        tag_source: null,
        tag_attempts: 3,
      }),
    ]
    let after = [...queued, ...GARMENTS]
    const calls = stubApi({
      'GET /api/closet/garments': () => json(closet(after)),
      'POST /api/closet/tag': () => {
        after = GARMENTS
        return json({ tagged: 2, calls: 1, note: null, remaining: 1 })
      },
    })
    renderCloset()
    const line = await screen.findByText(/photos waiting/)
    // d (untagged, never tried) and e, f: three in the queue.
    expect(line.closest('.intake-waiting')).toHaveTextContent(
      '3 photos waiting for tags',
    )
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closet.tagNow }),
    )
    expect(
      await screen.findByText(/2 tagged, 1 still queued/),
    ).toBeInTheDocument()
    expect(calls.filter((c) => c.path === '/api/closet/tag')).toHaveLength(1)
  })

  it('reads the garments and the counts again after Tag now (#1081)', async () => {
    const queued = [
      garment('e', null, { status: 'untagged', tag_source: null }),
    ]
    let after = [...queued, ...GARMENTS]
    const calls = stubApi({
      'GET /api/closet/garments': () => json(closet(after)),
      'POST /api/closet/tag': () => {
        after = GARMENTS
        return json({ tagged: 1, calls: 1, note: null, remaining: 0 })
      },
    })
    const { client } = renderCloset()
    const spy = vi.spyOn(client, 'invalidateQueries')
    await userEvent.click(
      await screen.findByRole('button', { name: adminCopy.closet.tagNow }),
    )
    expect(await screen.findByText(/1 tagged/)).toBeInTheDocument()
    const keys = spy.mock.calls.map(([f]) => f.queryKey[0])
    expect(keys).toContain('/api/closet/garments')
    expect(keys).toContain('/api/closet/counts')
    // One read on mount, one from the invalidation: no hand-made second fetch.
    expect(calls.filter((c) => c.path === '/api/closet/garments')).toHaveLength(
      2,
    )
  })

  it('has the Closet badge follow the garments the page reads (#1080)', async () => {
    const queued = [
      garment('e', null, { status: 'untagged', tag_source: null }),
      garment('f', null, { status: 'untagged', tag_source: null }),
    ]
    let after = [...queued, ...GARMENTS]
    stubApi({
      'GET /api/closet/garments': () => json(closet(after)),
      'POST /api/closet/tag': () => {
        after = GARMENTS
        return json({ tagged: 2, calls: 1, note: null, remaining: 0 })
      },
    })
    // The server's own figure, read from whatever the garments are now.
    serveCounts({
      '/api/closet/counts': () => ({
        flagged: 0,
        untagged: closet(after).counts.untagged,
      }),
    })
    renderWithAdminClient(
      <MemoryRouter initialEntries={['/admin/closet']}>
        <Routes>
          <Route
            element={
              <CountsProbe
                queryKey={ADMIN_KEYS.closetCounts}
                pick={(body) => body.untagged}
                label="Untagged badge"
              />
            }
          >
            <Route path="/admin/closet" element={<AdminCloset />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    const badge = await screen.findByLabelText('Untagged badge')
    await waitFor(() => expect(badge).toHaveTextContent('3'))
    await userEvent.click(
      await screen.findByRole('button', { name: adminCopy.closet.tagNow }),
    )
    await waitFor(() => expect(badge).toHaveTextContent('1'))
  })

  describe('a slow Tag now', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    const untagged = (id) =>
      garment(id, null, { status: 'untagged', tag_source: null })

    async function startTagging(queuedPieces, tagHandler, getHandler) {
      const calls = stubApi({
        'GET /api/closet/garments':
          getHandler ??
          (() => json(closet([...queuedPieces, ...GARMENTS.slice(0, 2)]))),
        'POST /api/closet/tag': tagHandler,
      })
      renderCloset()
      await act(async () => {})
      await act(async () => {
        fireEvent.click(
          screen.getByRole('button', { name: adminCopy.closet.tagNow }),
        )
      })
      return calls
    }

    it('names the wait with the count and seconds, then says it is still working', async () => {
      await startTagging(
        [untagged('e'), untagged('f')],
        () => new Promise(() => {}),
      )
      const status = screen.getByText(/^Tagging/).parentElement
      expect(status).toHaveTextContent('Tagging 2 photos in one batch · 0 s')
      await act(async () => {
        vi.advanceTimersByTime(29_000)
      })
      expect(status).toHaveTextContent('Tagging 2 photos in one batch · 29 s')
      expect(screen.queryByText(/Still working/)).not.toBeInTheDocument()
      await act(async () => {
        vi.advanceTimersByTime(1000)
      })
      expect(status).toHaveTextContent(
        'Tagging 2 photos in one batch · 30 s Still working. This can take up to two minutes.',
      )
    })

    it('counts one batch of ten, not the whole queue', async () => {
      const many = Array.from({ length: 18 }, (_, i) => untagged(`q${i}`))
      await startTagging(many, () => new Promise(() => {}))
      expect(screen.getByText(/^Tagging/).parentElement).toHaveTextContent(
        'Tagging 10 photos in one batch · 0 s',
      )
    })

    it('shows the deadline as an alert, not in the status line', async () => {
      await startTagging([untagged('e')], () => new Promise(() => {}))
      await act(async () => {
        vi.advanceTimersByTime(195_000)
      })
      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent(/Tagging didn’t answer in time/)
      expect(alert).toHaveClass('admin-error')
      for (const status of screen.getAllByRole('status'))
        expect(status).not.toHaveTextContent(/didn’t answer/)
    })

    it('keeps the list and no load error when the follow-up read fails', async () => {
      let reads = 0
      await startTagging(
        [untagged('e')],
        () => json({ tagged: 1, calls: 1, note: null, remaining: 0 }),
        () => {
          reads += 1
          return reads === 1
            ? json(closet([untagged('e'), ...GARMENTS.slice(0, 2)]))
            : json({}, 500)
        },
      )
      await act(async () => {})
      await act(async () => {})
      expect(reads).toBe(2)
      expect(
        screen.queryByText('That didn’t load. Try again in a minute.'),
      ).not.toBeInTheDocument()
      expect(screen.getByText(GARMENTS[0].name)).toBeInTheDocument()
    })

    it('says "photo" for a single piece', async () => {
      await startTagging([untagged('e')], () => new Promise(() => {}))
      expect(screen.getByText(/^Tagging/).parentElement).toHaveTextContent(
        'Tagging 1 photo in one batch · 0 s',
      )
    })

    it('says tagging did not answer at 195 s, and that it may still finish', async () => {
      await startTagging([untagged('e')], () => new Promise(() => {}))
      await act(async () => {
        vi.advanceTimersByTime(195_000)
      })
      expect(
        screen.getByText(
          'Tagging didn’t answer in time. It may still finish, so reload to see.',
        ),
      ).toBeInTheDocument()
      expect(screen.queryByText(/Still working/)).not.toBeInTheDocument()
    })

    it('keeps its words for a network error', async () => {
      await startTagging([untagged('e')], () => {
        throw new TypeError('Failed to fetch')
      })
      expect(
        screen.getByText(
          'Tag now: tagging did not start. Check your connection',
        ),
      ).toBeInTheDocument()
    })

    it('does not update after unmount', async () => {
      await startTagging([untagged('e')], () => new Promise(() => {}))
      cleanup()
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
      await act(async () => {
        vi.advanceTimersByTime(170_000)
      })
      expect(errors).not.toHaveBeenCalled()
      errors.mockRestore()
    })
  })

  it('still invalidates the garments key when the page unmounts during Tag now', async () => {
    stubApi({
      'GET /api/closet/garments': () =>
        json(
          closet([
            garment('e', null, { status: 'untagged', tag_source: null }),
            ...GARMENTS.slice(0, 2),
          ]),
        ),
      'POST /api/closet/tag': () => new Promise(() => {}),
    })
    const { client, unmount } = renderCloset()
    await userEvent.click(
      await screen.findByRole('button', { name: adminCopy.closet.tagNow }),
    )
    const spy = vi.spyOn(client, 'invalidateQueries')
    unmount()
    await waitFor(() => {
      const keys = spy.mock.calls.map(([f]) => f.queryKey[0])
      expect(keys).toContain('/api/closet/garments')
    })
  })

  it('says so when tagging is already running', async () => {
    stubApi({
      'POST /api/closet/tag': () =>
        json({ detail: 'A refresh is already running' }, 409),
    })
    renderCloset()
    await userEvent.click(
      await screen.findByRole('button', { name: adminCopy.closet.tagNow }),
    )
    expect(
      await screen.findByText(/tagging is already running/),
    ).toBeInTheDocument()
  })

  it('shows the waiting pieces on Show them, and at once from a sitting (AC 7)', async () => {
    stubApi()
    renderCloset()
    await screen.findByRole('list')
    expect(tiles()).toContain('/admin/closet/d')
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closet.showThem }),
    )
    expect(tiles()).toEqual(['/admin/closet/d'])
  })

  it('opens on the untagged pieces when a sitting sends them here', async () => {
    stubApi()
    renderWithAdminClient(
      <MemoryRouter
        initialEntries={[
          { pathname: '/admin/closet', state: { closetStatus: 'untagged' } },
        ]}
      >
        <AdminCloset />
      </MemoryRouter>,
    )
    await screen.findByRole('list')
    expect(tiles()).toEqual(['/admin/closet/d'])
  })

  it('says the session ended on a signed-out read', async () => {
    stubApi({
      'GET /api/closet/garments': () => json({ detail: 'no' }, 401),
    })
    renderCloset()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your session ended',
    )
  })

  describe('laundry (#831)', () => {
    const HAMPER = [
      garment('a', 'Navy oxford', {
        in_hamper_since: '2026-12-09T15:00:00Z',
        in_hamper: true,
      }),
      garment('b', 'Grey chinos', { category: 'bottom' }),
      garment('c', 'Wool overcoat', {
        category: 'outer',
        status: 'packed',
        back_on: '2027-05-01',
        in_hamper_since: '2026-12-08T15:00:00Z',
        in_hamper: true,
      }),
    ]
    const washing = (extra = {}) => ({
      'GET /api/closet/garments': () => json(closet(HAMPER)),
      'POST /api/closet/laundry': () =>
        json({ ids: ['a', 'c'], washed_on: '2026-12-11', token: 'tok1' }),
      ...extra,
    })

    it('badges a hamper tile and says so in its name', async () => {
      stubApi(washing())
      renderCloset()
      expect(
        await screen.findByRole('link', {
          name: 'Navy oxford, top, Worn 0×, in the wash',
        }),
      ).toBeInTheDocument()
      expect(screen.getAllByText('In the wash')).toHaveLength(1)
      expect(
        screen.getByRole('link', { name: 'Grey chinos, bottom, Worn 0×' }),
      ).toBeInTheDocument()
    })

    it('says "in the wash" in the list view, packed pieces too', async () => {
      stubApi(washing())
      renderCloset()
      await userEvent.click(
        await screen.findByRole('button', { name: 'In the hamper: 2' }),
      )
      await userEvent.click(screen.getByRole('button', { name: 'List' }))
      expect(screen.getByText('in the wash')).toBeInTheDocument()
      expect(screen.getByText('packed → May · in the wash')).toBeInTheDocument()
    })

    it('filters to the hamper, packed pieces too, and the chip counts them', async () => {
      stubApi(washing())
      renderCloset()
      const chip = await screen.findByRole('button', {
        name: 'In the hamper: 2',
      })
      await userEvent.click(chip)
      expect(chip).toHaveAttribute('aria-pressed', 'true')
      expect(tiles()).toEqual(['/admin/closet/a', '/admin/closet/c'])
      await userEvent.click(chip)
      expect(tiles()).toEqual(['/admin/closet/a', '/admin/closet/b'])
    })

    it('has no hamper chip or Did laundry with an empty hamper', async () => {
      stubApi()
      renderCloset()
      await screen.findByRole('list')
      expect(screen.queryByRole('button', { name: /In the hamper/ })).toBeNull()
      expect(screen.queryByRole('button', { name: /Did laundry/ })).toBeNull()
    })

    it('washes in one tap with no confirm, reads again, and offers Undo', async () => {
      const confirm = vi.fn()
      vi.stubGlobal('confirm', confirm)
      let washed = false
      const calls = stubApi(
        washing({
          'GET /api/closet/garments': () =>
            json(
              closet(
                washed
                  ? HAMPER.map((g) => ({
                      ...g,
                      in_hamper_since: null,
                      in_hamper: false,
                    }))
                  : HAMPER,
              ),
            ),
          'POST /api/closet/laundry': () => {
            washed = true
            return json({
              ids: ['a', 'c'],
              washed_on: '2026-12-11',
              token: 'tok1',
            })
          },
        }),
      )
      renderCloset()
      await userEvent.click(
        await screen.findByRole('button', { name: 'Did laundry (2)' }),
      )
      expect(await screen.findByText('Washed 2 pieces')).toBeInTheDocument()
      expect(confirm).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
      // The count follows the read: nothing left in the hamper.
      expect(screen.queryByRole('button', { name: /Did laundry/ })).toBeNull()
      expect(
        calls.filter((c) => c.path === '/api/closet/garments'),
      ).toHaveLength(2)
    })

    it('Undo posts the ids and token from the laundry answer', async () => {
      const calls = stubApi(
        washing({
          'POST /api/closet/laundry/undo': () =>
            json({ restored: ['a'], skipped: 1 }),
        }),
      )
      renderCloset()
      await userEvent.click(
        await screen.findByRole('button', { name: 'Did laundry (2)' }),
      )
      await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
      expect(
        await screen.findByText(
          'Put back 1 piece. 1 piece was changed since and left alone',
        ),
      ).toBeInTheDocument()
      const undo = calls.find((c) => c.path === '/api/closet/laundry/undo')
      expect(JSON.parse(undo.body)).toEqual({ ids: ['a', 'c'], token: 'tok1' })
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    })

    it('offers no Undo when the answer has no token', async () => {
      stubApi(
        washing({
          'POST /api/closet/laundry': () =>
            json({ ids: [], washed_on: '2026-12-11', token: null }),
        }),
      )
      renderCloset()
      await userEvent.click(
        await screen.findByRole('button', { name: 'Did laundry (2)' }),
      )
      expect(
        await screen.findByText('Nothing was in the hamper.'),
      ).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    })

    const washed = () =>
      json({ ids: ['a', 'c'], washed_on: '2026-12-11', token: 'tok1' })
    const allClean = () =>
      HAMPER.map((g) => ({ ...g, in_hamper_since: null, in_hamper: false }))

    it('puts focus on the toast words after Did laundry, Undo and Dismiss', async () => {
      let clean = false
      stubApi(
        washing({
          'GET /api/closet/garments': () =>
            json(closet(clean ? allClean() : HAMPER)),
          'POST /api/closet/laundry': () => {
            clean = true
            return washed()
          },
          'POST /api/closet/laundry/undo': () => {
            clean = false
            return json({ restored: ['a', 'c'], skipped: 0 })
          },
        }),
      )
      renderCloset()
      await userEvent.click(
        await screen.findByRole('button', { name: 'Did laundry (2)' }),
      )
      const words = await screen.findByText('Washed 2 pieces')
      await waitFor(() => expect(words).toHaveFocus())
      expect(screen.queryByRole('button', { name: /Did laundry/ })).toBeNull()
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
      const back = await screen.findByText('Put back 2 pieces')
      await waitFor(() => expect(back).toHaveFocus())
      await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
      expect(screen.queryByText('Put back 2 pieces')).toBeNull()
      await waitFor(() =>
        expect(
          document.querySelector('[role="status"][tabindex="-1"]'),
        ).toHaveFocus(),
      )
    })

    it('keeps the toast region mounted so its words are announced', async () => {
      stubApi(washing())
      renderCloset()
      await screen.findByRole('list')
      const region = document.querySelector('[role="status"][tabindex="-1"]')
      expect(region).not.toBeNull()
      await userEvent.click(
        screen.getByRole('button', { name: 'Did laundry (2)' }),
      )
      await screen.findByText('Washed 2 pieces')
      expect(document.querySelector('[role="status"][tabindex="-1"]')).toBe(
        region,
      )
    })

    it('disables Undo and Dismiss while an Undo is in flight', async () => {
      let release
      stubApi(
        washing({
          'POST /api/closet/laundry/undo': () =>
            new Promise((resolve) => {
              release = () =>
                resolve(json({ restored: ['a', 'c'], skipped: 0 }))
            }),
        }),
      )
      renderCloset()
      await userEvent.click(
        await screen.findByRole('button', { name: 'Did laundry (2)' }),
      )
      const undo = await screen.findByRole('button', { name: 'Undo' })
      await userEvent.click(undo)
      expect(undo).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Dismiss' })).toBeDisabled()
      release()
      expect(await screen.findByText('Put back 2 pieces')).toBeInTheDocument()
    })

    it('disables Did laundry while the wash is in flight', async () => {
      let release
      stubApi(
        washing({
          'POST /api/closet/laundry': () =>
            new Promise((resolve) => {
              release = () => resolve(washed())
            }),
        }),
      )
      renderCloset()
      const wash = await screen.findByRole('button', {
        name: 'Did laundry (2)',
      })
      await userEvent.click(wash)
      expect(wash).toBeDisabled()
      release()
      expect(await screen.findByText('Washed 2 pieces')).toBeInTheDocument()
    })

    it('reads the closet again after a lost reply, so no stale count stays', async () => {
      let reads = 0
      stubApi(
        washing({
          'GET /api/closet/garments': () => {
            reads += 1
            return json(closet(reads > 1 ? allClean() : HAMPER))
          },
          'POST /api/closet/laundry': () => {
            throw new Error('offline')
          },
        }),
      )
      renderCloset()
      await userEvent.click(
        await screen.findByRole('button', { name: 'Did laundry (2)' }),
      )
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The laundry did not reach the server',
      )
      await waitFor(() =>
        expect(
          screen.queryByRole('button', { name: /Did laundry/ }),
        ).toBeNull(),
      )
    })

    it('says so when an Undo fails on the network, and keeps the Undo', async () => {
      stubApi(
        washing({
          'POST /api/closet/laundry/undo': () => {
            throw new Error('offline')
          },
        }),
      )
      renderCloset()
      await userEvent.click(
        await screen.findByRole('button', { name: 'Did laundry (2)' }),
      )
      await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The laundry did not reach the server',
      )
      expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
    })

    it('never replaces a live Undo with an empty run', async () => {
      let runs = 0
      stubApi(
        washing({
          // The list never changes, so the button stays for a second tap.
          'POST /api/closet/laundry': () => {
            runs += 1
            return runs === 1
              ? washed()
              : json({ ids: [], washed_on: '2026-12-11', token: null })
          },
        }),
      )
      renderCloset()
      await userEvent.click(
        await screen.findByRole('button', { name: 'Did laundry (2)' }),
      )
      await screen.findByText('Washed 2 pieces')
      await userEvent.click(
        await screen.findByRole('button', { name: 'Did laundry (2)' }),
      )
      expect(
        await screen.findByText('Nothing was in the hamper.'),
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
    })

    it("shows an undo's 409 as the route's words, not the catalogue lock", async () => {
      stubApi(
        washing({
          'POST /api/closet/laundry/undo': () =>
            json({ detail: 'Nothing to undo' }, 409),
        }),
      )
      renderCloset()
      await userEvent.click(
        await screen.findByRole('button', { name: 'Did laundry (2)' }),
      )
      await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Nothing to undo',
      )
      expect(screen.queryByText(/refresh is already running/)).toBeNull()
      // The undo is gone, so the toast offering it goes too.
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    })
  })
})
