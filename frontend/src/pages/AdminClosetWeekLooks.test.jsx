import '@testing-library/jest-dom'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import { WEEK_READ } from '../testing/weekFixture.js'
import AdminClosetWeek from './AdminClosetWeek.jsx'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'

const copy = adminCopy.closetLooks

function reply(status, body) {
  return { ok: status < 400, status, json: async () => body }
}

function serve({
  create = () => reply(201, { id: 'l1', name: 'Office' }),
} = {}) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      const path = String(url)
      calls.push({
        path,
        method: init.method ?? 'GET',
        body: init.body ? JSON.parse(init.body) : undefined,
      })
      if (path === '/api/closet/looks' && init.method === 'POST')
        return create()
      if (path.startsWith('/api/closet/week')) return reply(200, WEEK_READ)
      return reply(404, {})
    }),
  )
  return calls
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete HTMLDialogElement.prototype.showModal
  delete HTMLDialogElement.prototype.close
})

const dayButton = (li) =>
  within(within(li).getByRole('heading', { level: 2 })).getByRole('button')
const ledger = () => Array.from(document.querySelector('.week-ledger').children)

function mount() {
  return renderWithAdminClient(
    <MemoryRouter initialEntries={['/admin/closet/week']}>
      <AdminClosetWeek />
    </MemoryRouter>,
  )
}

describe('Save this look on the Week (#836)', () => {
  it('saves the open day’s pieces from a sheet and says so with a link', async () => {
    const calls = serve()
    mount()
    await screen.findAllByRole('heading', { level: 2 })
    const today = ledger().find(
      (li) => li.getAttribute('aria-current') === 'date',
    )
    await userEvent.click(
      within(today).getByRole('button', { name: copy.save }),
    )
    const dialog = await screen.findByRole('dialog', {
      name: copy.sheet.saveTitle,
    })
    expect(within(dialog).getByLabelText(copy.sheet.name)).toHaveValue('Office')
    await userEvent.click(
      within(dialog).getByRole('button', { name: copy.sheet.saveAction }),
    )
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/api/closet/looks')).toBe(true),
    )
    const post = calls.find((c) => c.path === '/api/closet/looks')
    expect(post.body.occasion).toBe('office')
    expect(post.body.bike).toBe(false)
    expect(post.body.garments.map((g) => g.slot)).toEqual([
      'outer',
      'mid',
      'top',
      'bottom',
      'shoes',
    ])
    expect(await screen.findByText(copy.saved('Office'))).toBeInTheDocument()
    expect(screen.getByRole('link', { name: copy.seeLooks })).toHaveAttribute(
      'href',
      '/admin/closet/looks',
    )
  })

  it('is on a worn day too, and saves what was worn, not the plan', async () => {
    serve()
    mount()
    await screen.findAllByRole('heading', { level: 2 })
    const wornRow = ledger()[1]
    await userEvent.click(dayButton(wornRow))
    await userEvent.click(
      within(wornRow).getByRole('button', { name: copy.save }),
    )
    const dialog = await screen.findByRole('dialog', {
      name: copy.sheet.saveTitle,
    })
    // The worn record in this fixture has no shoes, so a look cannot be made.
    expect(
      within(dialog).getByText(copy.saveNeeds('shoes')),
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: copy.sheet.saveAction }),
    ).toBeDisabled()
    expect(within(dialog).queryByText(/wool coat/)).toBeNull()
  })

  it('is not offered on a day with no plan', async () => {
    serve()
    mount()
    await screen.findAllByRole('heading', { level: 2 })
    const empty = ledger()[5]
    await userEvent.click(dayButton(empty))
    expect(within(empty).queryByRole('button', { name: copy.save })).toBeNull()
  })
})
