import '@testing-library/jest-dom'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AdminClosetProfile from './AdminClosetProfile.jsx'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import { adminCopy } from '../content/adminCopy.js'

const PROFILE = {
  sizes: { top: 'M' },
  coloring: {},
  build_fit: null,
  style_words: ['minimal'],
  dislikes: [],
  weekly_occasions: [
    'office',
    'office',
    'wfh',
    'office',
    'wfh',
    'weekend',
    'weekend',
  ],
  weekly_bike: [false, false, false, false, false, false, false],
  spring_turn: '04-25',
  autumn_turn: '10-01',
  repeat_top_days: 7,
  repeat_outfit_weeks: 3,
  tag_budget: 12,
  plan_budget: 6,
  plan_day: 6,
  rank_images: false,
  occasions: ['office', 'wfh', 'date', 'weekend', 'travel', 'event'],
}

function json(body, status = 200) {
  return { ok: status < 300, status, json: async () => body }
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('AdminClosetProfile', () => {
  it('names every fieldset, the colouring one included', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(PROFILE)),
    )
    renderWithAdminClient(
      <MemoryRouter>
        <AdminClosetProfile />
      </MemoryRouter>,
    )
    await screen.findByLabelText(/^Dislikes/)
    expect(
      screen.getByRole('group', { name: adminCopy.closetProfile.coloring }),
    ).toBeInTheDocument()
  })

  it('shows the saved photo-ranking state and sends a change', async () => {
    const calls = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        const method = options.method ?? 'GET'
        const body = options.body ? JSON.parse(options.body) : undefined
        calls.push({ method, body })
        const base = { ...PROFILE, rank_images: true }
        return json(method === 'PATCH' ? { ...base, ...body } : base)
      }),
    )
    renderWithAdminClient(
      <MemoryRouter>
        <AdminClosetProfile />
      </MemoryRouter>,
    )
    const box = await screen.findByLabelText(adminCopy.closetProfile.rankImages)
    expect(box).toBeChecked()
    expect(box).toHaveAccessibleDescription(/25 to 40 seconds/)
    await userEvent.click(box)
    expect(box).not.toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(adminCopy.closetProfile.saved)
    expect(calls.find((c) => c.method === 'PATCH').body.rank_images).toBe(false)
  })

  it('gives the photo-ranking label a phone tap target (#1335)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(PROFILE)),
    )
    renderWithAdminClient(
      <MemoryRouter>
        <AdminClosetProfile />
      </MemoryRouter>,
    )
    const box = await screen.findByLabelText(adminCopy.closetProfile.rankImages)
    expect(box.closest('label')).toHaveClass('tap-phone')
  })

  it('shows the plan budget and sends a change as plan_budget', async () => {
    const calls = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        const method = options.method ?? 'GET'
        const body = options.body ? JSON.parse(options.body) : undefined
        calls.push({ method, body })
        return json(method === 'PATCH' ? { ...PROFILE, ...body } : PROFILE)
      }),
    )
    renderWithAdminClient(
      <MemoryRouter>
        <AdminClosetProfile />
      </MemoryRouter>,
    )
    const field = await screen.findByLabelText(/^Model calls a night for plans/)
    expect(field).toHaveValue(6)
    await userEvent.clear(field)
    await userEvent.type(field, '9')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(adminCopy.closetProfile.saved)
    expect(calls.find((c) => c.method === 'PATCH').body.plan_budget).toBe(9)
  })

  it('sets wears before a wash per category and leaves blanks out (#832)', async () => {
    const calls = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        const method = options.method ?? 'GET'
        const body = options.body ? JSON.parse(options.body) : undefined
        calls.push({ method, body })
        if (String(url).endsWith('/api/closet/garments'))
          return json({ garments: [], counts: { in_hamper: 4 } })
        return json(method === 'PATCH' ? { ...PROFILE, ...body } : PROFILE)
      }),
    )
    const { client } = renderWithAdminClient(
      <MemoryRouter>
        <AdminClosetProfile />
      </MemoryRouter>,
    )
    const spy = vi.spyOn(client, 'invalidateQueries')
    const group = await screen.findByRole('group', {
      name: 'Wears before a wash',
    })
    expect(group).toHaveAccessibleDescription(
      /no recorded wash counts every wear/,
    )
    const tops = within(group).getByLabelText('Tops')
    expect(tops).toHaveValue(null)
    await userEvent.type(tops, '3')
    await userEvent.type(within(group).getByLabelText('Bottoms'), '12')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(adminCopy.closetProfile.saved)
    expect(
      calls.find((c) => c.method === 'PATCH').body.wears_before_wash,
    ).toEqual({ top: 3, bottom: 12 })
    expect(
      await screen.findByText(/4 pieces now count as in the wash\./),
    ).toBeVisible()
    // A saved threshold moves what reads as in the wash (#1081).
    const keys = spy.mock.calls.map(([f]) => f.queryKey[0])
    expect(keys).toContain('/api/closet/garments')
    expect(keys).toContain('/api/closet/counts')
    expect(screen.getByRole('link', { name: /Did laundry/ })).toHaveAttribute(
      'href',
      '/admin/closet',
    )
  })

  it('says nothing about the wash when no threshold was newly set (#832)', async () => {
    const paths = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        paths.push(String(url))
        const body = options.body ? JSON.parse(options.body) : undefined
        return json(
          options.method === 'PATCH' ? { ...PROFILE, ...body } : PROFILE,
        )
      }),
    )
    renderWithAdminClient(
      <MemoryRouter>
        <AdminClosetProfile />
      </MemoryRouter>,
    )
    const field = await screen.findByLabelText(/^Model calls a night for plans/)
    await userEvent.clear(field)
    await userEvent.type(field, '1')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(adminCopy.closetProfile.saved)
    expect(screen.queryByText(/now count as in the wash/)).toBeNull()
    expect(paths.some((p) => p.endsWith('/api/closet/garments'))).toBe(false)
  })

  it('shows the plan day and sends a change as plan_day', async () => {
    const calls = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        const method = options.method ?? 'GET'
        const body = options.body ? JSON.parse(options.body) : undefined
        calls.push({ method, body })
        return json(method === 'PATCH' ? { ...PROFILE, ...body } : PROFILE)
      }),
    )
    renderWithAdminClient(
      <MemoryRouter>
        <AdminClosetProfile />
      </MemoryRouter>,
    )
    const field = await screen.findByLabelText(/^Plan the week on/)
    expect(field).toHaveValue('6')
    expect(screen.getByRole('option', { name: 'Monday' })).toHaveValue('0')
    await userEvent.selectOptions(field, 'Monday')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(adminCopy.closetProfile.saved)
    expect(calls.find((c) => c.method === 'PATCH').body.plan_day).toBe(0)
  })

  it('leaves the photo-ranking switch out of a Save of another field', async () => {
    const calls = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        const method = options.method ?? 'GET'
        const body = options.body ? JSON.parse(options.body) : undefined
        calls.push({ method, body })
        const base = { ...PROFILE, rank_images: true }
        return json(method === 'PATCH' ? { ...base, ...body } : base)
      }),
    )
    renderWithAdminClient(
      <MemoryRouter>
        <AdminClosetProfile />
      </MemoryRouter>,
    )
    await userEvent.type(await screen.findByLabelText(/^Dislikes/), 'logos')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(adminCopy.closetProfile.saved)
    const patch = calls.find((c) => c.method === 'PATCH')
    expect(patch.body).not.toHaveProperty('rank_images')
    expect(patch.body.dislikes).toEqual(['logos'])
  })

  it('sends the whole profile as one PATCH', async () => {
    const calls = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        const method = options.method ?? 'GET'
        const body = options.body ? JSON.parse(options.body) : undefined
        calls.push({ method, url: String(url), body })
        return json(method === 'PATCH' ? { ...PROFILE, ...body } : PROFILE)
      }),
    )
    renderWithAdminClient(
      <MemoryRouter>
        <AdminClosetProfile />
      </MemoryRouter>,
    )
    const dislikes = await screen.findByLabelText(/^Dislikes/)
    await userEvent.type(dislikes, 'logos, skinny fits')
    await userEvent.selectOptions(screen.getByLabelText('Fri occasion'), 'date')
    expect(screen.getByLabelText('Sun bike')).toHaveAttribute(
      'type',
      'checkbox',
    )
    await userEvent.click(screen.getByLabelText('Mon bike'))
    const budget = screen.getByLabelText(/^Photos tagged a night/)
    await userEvent.clear(budget)
    await userEvent.type(budget, '0')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(
      await screen.findByText(adminCopy.closetProfile.saved),
    ).toBeInTheDocument()
    const patch = calls.find((c) => c.method === 'PATCH')
    expect(patch.url).toMatch(/\/api\/closet\/profile$/)
    expect(patch.body).toMatchObject({
      style_words: ['minimal'],
      dislikes: ['logos', 'skinny fits'],
      weekly_occasions: [
        'office',
        'office',
        'wfh',
        'office',
        'date',
        'weekend',
        'weekend',
      ],
      weekly_bike: [true, false, false, false, false, false, false],
      tag_budget: 0,
      repeat_top_days: 7,
      build_fit: null,
    })
    expect(patch.body.sizes.top).toBe('M')
  })
})
