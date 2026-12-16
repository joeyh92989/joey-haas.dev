import '@testing-library/jest-dom'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminClosetLooks from './AdminClosetLooks.jsx'
import { adminCopy } from '../content/adminCopy.js'

const sheets = vi.hoisted(() => ({ edit: null, apply: null }))
vi.mock('../components/EditLookSheet.jsx', () => ({
  default: (props) => {
    sheets.edit = props
    return null
  },
}))
vi.mock('../components/ApplyLookSheet.jsx', () => ({
  default: (props) => {
    sheets.apply = props
    return null
  },
}))

const copy = adminCopy.closetLooks

const piece = (slot, name, over = {}) => ({
  slot,
  id: `${slot}-${name}`,
  name,
  status: 'active',
  image: null,
  primary_hex: '#334455',
  available: true,
  in_wash: false,
  ...over,
})

const OFFICE = {
  id: 'l1',
  name: 'Test office look',
  occasion: 'office',
  bike: true,
  note: null,
  created_at: '2026-12-01T10:00:00Z',
  last_applied_on: '2026-12-08',
  available: true,
  garments: [
    piece('top', 'Test oxford shirt'),
    piece('bottom', 'Test grey trousers'),
    piece('shoes', 'Test loafers'),
  ],
}

const DINNER = {
  id: 'l2',
  name: 'Test dinner look',
  occasion: null,
  bike: false,
  note: null,
  created_at: '2026-11-20T10:00:00Z',
  last_applied_on: null,
  available: false,
  garments: [
    piece('outer', 'Test wool overcoat', {
      status: 'packed',
      available: false,
    }),
    piece('top', 'Test knit'),
    piece('bottom', 'Test jeans'),
    piece('shoes', 'Test boots', { status: 'gone', available: false }),
  ],
}

function json(body, status = 200) {
  return { ok: status < 300, status, json: async () => body }
}

function stub(looks) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      if (String(url) === '/api/closet/looks') return json(looks())
      throw new Error(`unexpected ${url}`)
    }),
  )
}

function mount() {
  return render(
    <MemoryRouter>
      <AdminClosetLooks />
    </MemoryRouter>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  sheets.edit = sheets.apply = null
})
beforeEach(() => {
  sheets.edit = sheets.apply = null
})

describe('AdminClosetLooks', () => {
  it('lists each look as a row with its words, pieces and Apply and Edit', async () => {
    stub(() => [OFFICE, DINNER])
    mount()
    const rows = await screen.findAllByRole('listitem')
    expect(
      screen.getByRole('heading', { level: 1, name: copy.title }),
    ).toBeInTheDocument()
    const first = rows[0]
    expect(
      within(first).getByRole('heading', { name: 'Test office look' }),
    ).toBeInTheDocument()
    expect(within(first).getByText('Office, by bike')).toBeInTheDocument()
    expect(
      within(first).getByText('3 pieces · applied Dec 8'),
    ).toBeInTheDocument()
    expect(
      within(first).getByText(
        'Test oxford shirt, Test grey trousers, Test loafers',
      ),
    ).toBeInTheDocument()
    expect(
      within(first).getByRole('button', { name: 'Apply Test office look' }),
    ).not.toHaveAttribute('aria-disabled')
    expect(
      within(first).getByRole('button', { name: 'Edit Test office look' }),
    ).toBeInTheDocument()
    expect(within(rows[1]).getByText('Any occasion')).toBeInTheDocument()
    expect(screen.getByText(copy.count(2))).toBeInTheDocument()
  })

  it('shows an unavailable piece in words and keeps Apply off with the reason as its description', async () => {
    stub(() => [DINNER])
    mount()
    const apply = await screen.findByRole('button', {
      name: 'Apply Test dinner look',
    })
    expect(apply).toHaveAttribute('aria-disabled', 'true')
    const reason =
      'Can’t be applied: Test wool overcoat (packed), Test boots (gone).'
    expect(apply).toHaveAccessibleDescription(reason)
    expect(screen.getByText(reason)).toBeInTheDocument()
    expect(
      screen.getByText(/Test wool overcoat \(packed\), Test knit/),
    ).toBeInTheDocument()
    expect(screen.getAllByText(/Test boots \(gone\)/)).toHaveLength(2)
    await userEvent.click(apply)
    expect(sheets.apply?.open).toBeFalsy()
  })

  it('Apply opens the apply sheet for that look', async () => {
    stub(() => [OFFICE])
    mount()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Apply Test office look' }),
    )
    expect(sheets.apply.open).toBe(true)
    expect(sheets.apply.look.id).toBe('l1')
  })

  it('Edit opens the edit sheet for that look', async () => {
    stub(() => [OFFICE])
    mount()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit Test office look' }),
    )
    expect(sheets.edit.open).toBe(true)
    expect(sheets.edit.look.id).toBe('l1')
  })

  it('after an apply says what happened and links to the day', async () => {
    stub(() => [OFFICE])
    mount()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Apply Test office look' }),
    )
    sheets.apply.onApplied({
      day: '2026-12-16',
      today: false,
      text: copy.applied('Test office look', 'Wednesday, Dec 16'),
    })
    const status = await screen.findByText(
      copy.applied('Test office look', 'Wednesday, Dec 16'),
    )
    expect(status.closest('[role="status"]')).not.toBeNull()
    expect(screen.getByRole('link', { name: copy.seeWeek })).toHaveAttribute(
      'href',
      '/admin/closet/week?day=2026-12-16',
    )
  })

  it('moves focus to the status line after an apply', async () => {
    stub(() => [OFFICE])
    mount()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Apply Test office look' }),
    )
    sheets.apply.onApplied({ day: '2026-12-15', today: true, text: 'Applied.' })
    await waitFor(() => expect(screen.getByRole('status')).toHaveFocus())
  })

  it('shows a piece in the wash with Apply still on', async () => {
    stub(() => [
      {
        ...OFFICE,
        garments: [
          piece('top', 'Test oxford shirt', { in_wash: true }),
          ...OFFICE.garments.slice(1),
        ],
      },
    ])
    mount()
    const apply = await screen.findByRole('button', {
      name: 'Apply Test office look',
    })
    expect(apply).not.toHaveAttribute('aria-disabled')
    expect(
      screen.getByText(/Test oxford shirt \(in the wash\)/),
    ).toBeInTheDocument()
  })

  it('links to Today when the look went on today', async () => {
    stub(() => [OFFICE])
    mount()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Apply Test office look' }),
    )
    sheets.apply.onApplied({ day: '2026-12-15', today: true, text: 'Applied.' })
    expect(
      await screen.findByRole('link', { name: copy.seeToday }),
    ).toHaveAttribute('href', '/admin/closet/today')
  })

  it('reads the list again after an edit, with the sheet’s words', async () => {
    let looks = [OFFICE]
    stub(() => looks)
    mount()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit Test office look' }),
    )
    looks = [{ ...OFFICE, name: 'Renamed look' }]
    sheets.edit.onChanged({
      look: looks[0],
      text: copy.renamed('Test office look', 'Renamed look'),
    })
    expect(
      await screen.findByRole('heading', { name: 'Renamed look' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(copy.renamed('Test office look', 'Renamed look')),
    ).toBeInTheDocument()
    expect(sheets.edit.open).toBe(false)
  })

  it('a deleted look leaves the list and the status says so', async () => {
    let looks = [OFFICE, DINNER]
    stub(() => looks)
    mount()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit Test dinner look' }),
    )
    looks = [OFFICE]
    sheets.edit.onDeleted({ text: copy.deleted('Test dinner look') })
    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'Test dinner look' }),
      ).toBeNull(),
    )
    expect(
      screen.getByText(copy.deleted('Test dinner look')),
    ).toBeInTheDocument()
  })

  it('shows the empty state with a way to Today', async () => {
    stub(() => [])
    mount()
    expect(await screen.findByText(copy.emptyTitle)).toBeInTheDocument()
    expect(screen.getByText(copy.emptyLine)).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: copy.emptyAction }),
    ).toHaveAttribute('href', '/admin/closet/today')
  })

  it('says so when the list cannot be loaded, with a retry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({}, 500)),
    )
    mount()
    expect(
      await screen.findByRole('button', { name: /try again/i }),
    ).toBeInTheDocument()
  })
})
