import '@testing-library/jest-dom'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AdminClosetTripForm from './AdminClosetTripForm.jsx'
import { adminCopy } from '../content/adminCopy.js'
import { ownerDay, WEEKDAY_DAY } from '../lib/formatDate.js'

const copy = adminCopy.closetTrips.form
const TID = '22222222-2222-4222-8222-222222222222'

const DAY_MS = 24 * 3600 * 1000
const shift = (iso, days) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10)
const today = () => ownerDay()

function json(body, status = 200) {
  return { ok: status < 300, status, json: async () => body }
}

function tripBody(extra = {}) {
  return {
    id: TID,
    name: 'Test trip',
    starts_on: '2027-03-01',
    ends_on: '2027-03-02',
    laundry_every: 3,
    days: [
      { day: '2027-03-01', occasion: 'travel', low: 50, high: 60 },
      { day: '2027-03-02', occasion: 'event', low: 40, high: 55 },
    ],
    ...extra,
  }
}

/** Routes fetch by method; records every call. */
function stub(handlers) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      const method = init.method ?? 'GET'
      calls.push({ url, method, body: init.body && JSON.parse(init.body) })
      return handlers[method]?.() ?? json({})
    }),
  )
  return calls
}

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>
}

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/admin/closet/trips/new"
          element={<AdminClosetTripForm />}
        />
        <Route
          path="/admin/closet/trips/:id/edit"
          element={<AdminClosetTripForm />}
        />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

const dayField = (kind, iso) =>
  screen.getByLabelText(copy[kind](WEEKDAY_DAY.format(new Date(iso))))

afterEach(() => vi.unstubAllGlobals())

describe('AdminClosetTripForm (new)', () => {
  it('seeds name empty, start today, end two days on, 60 to 75, first occasion', () => {
    stub({})
    renderAt('/admin/closet/trips/new')
    expect(screen.getByLabelText(copy.name)).toHaveValue('')
    expect(screen.getByLabelText(copy.starts)).toHaveValue(today())
    expect(screen.getByLabelText(copy.ends)).toHaveValue(shift(today(), 2))
    expect(dayField('low', today())).toHaveValue(60)
    expect(dayField('high', today())).toHaveValue(75)
    expect(dayField('occasion', today())).toHaveValue('office')
    expect(screen.getAllByLabelText(/^Low for/)).toHaveLength(3)
  })

  it('flows day one into untouched days, not into an edited one', async () => {
    const user = userEvent.setup()
    stub({})
    renderAt('/admin/closet/trips/new')
    const second = shift(today(), 1)
    await user.selectOptions(dayField('occasion', second), 'date')
    await user.clear(dayField('high', today()))
    await user.type(dayField('high', today()), '80')
    expect(dayField('high', shift(today(), 2))).toHaveValue(80)
    expect(dayField('high', second)).toHaveValue(75)
    expect(dayField('occasion', second)).toHaveValue('date')
  })

  it('rebuilds the rows on a date change and keeps an edited day', async () => {
    const user = userEvent.setup()
    stub({})
    renderAt('/admin/closet/trips/new')
    const second = shift(today(), 1)
    await user.selectOptions(dayField('occasion', second), 'date')
    await user.clear(screen.getByLabelText(copy.ends))
    await user.type(screen.getByLabelText(copy.ends), shift(today(), 4))
    expect(screen.getAllByLabelText(/^Low for/)).toHaveLength(5)
    expect(dayField('occasion', second)).toHaveValue('date')
    expect(dayField('occasion', shift(today(), 4))).toHaveValue('office')
  })

  it('shows client validation and sends nothing', async () => {
    const user = userEvent.setup()
    const calls = stub({})
    renderAt('/admin/closet/trips/new')
    await user.click(screen.getByRole('button', { name: copy.create }))
    expect(screen.getByRole('alert')).toHaveTextContent(copy.errors.name)

    await user.type(screen.getByLabelText(copy.name), 'Test trip')
    await user.clear(dayField('low', today()))
    await user.type(dayField('low', today()), '90')
    await user.click(screen.getByRole('button', { name: copy.create }))
    expect(screen.getByRole('alert')).toHaveTextContent(copy.errors.lowHigh)

    await user.clear(dayField('low', today()))
    await user.type(dayField('low', today()), '200')
    await user.click(screen.getByRole('button', { name: copy.create }))
    expect(screen.getByRole('alert')).toHaveTextContent(copy.errors.degrees)

    await user.clear(dayField('low', today()))
    await user.type(dayField('low', today()), '50')
    await user.clear(screen.getByLabelText(copy.ends))
    await user.type(screen.getByLabelText(copy.ends), shift(today(), -1))
    await user.click(screen.getByRole('button', { name: copy.create }))
    expect(screen.getByRole('alert')).toHaveTextContent(copy.errors.endBefore)

    await user.clear(screen.getByLabelText(copy.ends))
    await user.type(screen.getByLabelText(copy.ends), shift(today(), 31))
    await user.click(screen.getByRole('button', { name: copy.create }))
    expect(screen.getByRole('alert')).toHaveTextContent(copy.errors.tooLong)
    expect(calls).toHaveLength(0)
  })

  it('creates the trip, then opens its page', async () => {
    const user = userEvent.setup()
    const calls = stub({ POST: () => json(tripBody({ id: 'new1' }), 201) })
    renderAt('/admin/closet/trips/new')
    await user.type(screen.getByLabelText(copy.name), '  Test trip ')
    await user.click(screen.getByRole('button', { name: copy.create }))
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent(
        '/admin/closet/trips/new1',
      ),
    )
    expect(calls[0]).toMatchObject({ method: 'POST', url: '/api/closet/trips' })
    expect(calls[0].body).toEqual({
      name: 'Test trip',
      starts_on: today(),
      ends_on: shift(today(), 2),
      laundry_every: null,
      pack_light: false,
      days: [0, 1, 2].map((n) => ({
        day: shift(today(), n),
        occasion: 'office',
        low: 60,
        high: 75,
        wet: false,
        snow: false,
      })),
    })
  })

  it('shows the 422 detail in an admin-error alert and keeps the fields', async () => {
    const user = userEvent.setup()
    stub({
      POST: () => json({ detail: 'A trip needs a name, says the server' }, 422),
    })
    renderAt('/admin/closet/trips/new')
    await user.type(screen.getByLabelText(copy.name), 'Test trip')
    await user.click(screen.getByRole('button', { name: copy.create }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('A trip needs a name, says the server')
    expect(alert).toHaveClass('admin-error')
    expect(screen.getByLabelText(copy.name)).toHaveValue('Test trip')
  })

  it('ends the page on a 401 write', async () => {
    const user = userEvent.setup()
    stub({ POST: () => json({}, 401) })
    renderAt('/admin/closet/trips/new')
    await user.type(screen.getByLabelText(copy.name), 'Test trip')
    await user.click(screen.getByRole('button', { name: copy.create }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/session ended/i)
  })

  it('puts the session-ended line beside the form actions', async () => {
    const user = userEvent.setup()
    stub({ POST: () => json({}, 401) })
    renderAt('/admin/closet/trips/new')
    await user.type(screen.getByLabelText(copy.name), 'Test trip')
    await user.click(screen.getByRole('button', { name: copy.create }))
    const alert = await screen.findByRole('alert')
    expect(alert.closest('form')).not.toBeNull()
    expect(alert.nextElementSibling).toBe(
      screen.getByTestId('trip-form-actions'),
    )
  })

  it('leaves Pack light unchecked with its note, and sends it once checked', async () => {
    const user = userEvent.setup()
    const calls = stub({ POST: () => json(tripBody({ id: 'new1' }), 201) })
    renderAt('/admin/closet/trips/new')
    const box = screen.getByRole('checkbox', { name: copy.packLight })
    expect(box).not.toBeChecked()
    expect(box).toHaveAccessibleDescription(copy.packLightNote)
    await user.click(box)
    await user.type(screen.getByLabelText(copy.name), 'Test trip')
    await user.click(screen.getByRole('button', { name: copy.create }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].body.pack_light).toBe(true)
  })

  it('has no Delete button', () => {
    stub({})
    renderAt('/admin/closet/trips/new')
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull()
  })
})

describe('AdminClosetTripForm (day rows)', () => {
  it('shows visible labels and no numeric keypad on the temperatures', async () => {
    stub({ GET: () => json(tripBody()) })
    renderAt(`/admin/closet/trips/${TID}/edit`)
    const low = await screen.findAllByText(copy.dayFields.low)
    expect(low).toHaveLength(2)
    expect(screen.getAllByText(copy.dayFields.high)).toHaveLength(2)
    expect(screen.getAllByText(copy.dayFields.occasion)).toHaveLength(2)
    expect(dayField('low', '2027-03-01')).not.toHaveAttribute('inputmode')
    expect(dayField('high', '2027-03-01')).not.toHaveAttribute('inputmode')
  })
})

describe('AdminClosetTripForm (rain and snow)', () => {
  const box = (kind, iso) =>
    screen.getByRole('checkbox', {
      name: copy[kind](WEEKDAY_DAY.format(new Date(iso))),
    })

  it('flows day one into untouched days, not into a changed one, and saves them', async () => {
    const user = userEvent.setup()
    const calls = stub({ POST: () => json(tripBody({ id: 'new1' }), 201) })
    renderAt('/admin/closet/trips/new')
    const second = shift(today(), 1)
    const third = shift(today(), 2)
    expect(screen.getAllByText(copy.dayFields.weather)).toHaveLength(3)
    await user.click(box('wet', second))
    await user.click(box('snow', today()))
    expect(box('snow', third)).toBeChecked()
    expect(box('snow', second)).not.toBeChecked()
    expect(box('wet', second)).toBeChecked()
    expect(box('wet', third)).not.toBeChecked()
    await user.type(screen.getByLabelText(copy.name), 'Test trip')
    await user.click(screen.getByRole('button', { name: copy.create }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].body.days.map(({ wet, snow }) => [wet, snow])).toEqual([
      [false, true],
      [true, false],
      [false, true],
    ])
  })

  it('keeps what a loaded trip holds, and reads a missing flag as unchecked', async () => {
    const body = tripBody()
    body.days[1] = { ...body.days[1], wet: true, snow: true }
    stub({ GET: () => json(body) })
    renderAt(`/admin/closet/trips/${TID}/edit`)
    await screen.findByLabelText(copy.name)
    expect(box('wet', '2027-03-01')).not.toBeChecked()
    expect(box('snow', '2027-03-01')).not.toBeChecked()
    expect(box('wet', '2027-03-02')).toBeChecked()
    expect(box('snow', '2027-03-02')).toBeChecked()
  })
})

describe('AdminClosetTripForm (edit)', () => {
  it('loads the trip and starts every day as edited', async () => {
    const user = userEvent.setup()
    stub({ GET: () => json(tripBody()) })
    renderAt(`/admin/closet/trips/${TID}/edit`)
    expect(await screen.findByLabelText(copy.name)).toHaveValue('Test trip')
    expect(screen.getByLabelText(copy.laundry)).toHaveValue(3)
    expect(dayField('occasion', '2027-03-02')).toHaveValue('event')
    // Editing day one does not flow into a loaded day.
    await user.clear(dayField('high', '2027-03-01'))
    await user.type(dayField('high', '2027-03-01'), '70')
    expect(dayField('high', '2027-03-02')).toHaveValue(55)
    // A newly added date copies day one.
    await user.clear(screen.getByLabelText(copy.ends))
    await user.type(screen.getByLabelText(copy.ends), '2027-03-03')
    expect(dayField('high', '2027-03-03')).toHaveValue(70)
    expect(dayField('occasion', '2027-03-03')).toHaveValue('travel')
  })

  it('saves with PATCH, null clearing laundry, then goes to the detail', async () => {
    const user = userEvent.setup()
    const calls = stub({
      GET: () => json(tripBody()),
      PATCH: () => json(tripBody()),
    })
    renderAt(`/admin/closet/trips/${TID}/edit`)
    await user.clear(await screen.findByLabelText(copy.laundry))
    await user.click(screen.getByRole('button', { name: copy.save }))
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent(
        `/admin/closet/trips/${TID}`,
      ),
    )
    const patch = calls.find((call) => call.method === 'PATCH')
    expect(patch.url).toBe(`/api/closet/trips/${TID}`)
    expect(patch.body.laundry_every).toBeNull()
    expect(patch.body.name).toBe('Test trip')
  })

  it('shows the stored Pack light value and sends it back on save', async () => {
    const user = userEvent.setup()
    const calls = stub({
      GET: () => json(tripBody({ pack_light: true })),
      PATCH: () => json(tripBody()),
    })
    renderAt(`/admin/closet/trips/${TID}/edit`)
    expect(
      await screen.findByRole('checkbox', { name: copy.packLight }),
    ).toBeChecked()
    await user.click(screen.getByRole('button', { name: copy.save }))
    await waitFor(() =>
      expect(calls.some((call) => call.method === 'PATCH')).toBe(true),
    )
    expect(calls.find((call) => call.method === 'PATCH').body.pack_light).toBe(
      true,
    )
  })

  it('deletes behind a confirm, then goes to the list', async () => {
    const user = userEvent.setup()
    const calls = stub({
      GET: () => json(tripBody()),
      DELETE: () => ({ ok: true, status: 204, json: async () => null }),
    })
    renderAt(`/admin/closet/trips/${TID}/edit`)
    await user.click(await screen.findByRole('button', { name: copy.delete }))
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false)
    await user.click(screen.getByRole('button', { name: /for good/i }))
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent(
        '/admin/closet/trips',
      ),
    )
    expect(screen.getByTestId('where').textContent).toBe('/admin/closet/trips')
    expect(calls.some((call) => call.method === 'DELETE')).toBe(true)
  })

  it('says No such trip on a 404', async () => {
    stub({ GET: () => json({}, 404) })
    renderAt(`/admin/closet/trips/${TID}/edit`)
    expect(await screen.findByText(copy.noSuchTrip)).toBeInTheDocument()
  })

  it('says No such trip on a 422 read', async () => {
    stub({ GET: () => json({}, 422) })
    renderAt(`/admin/closet/trips/${TID}/edit`)
    expect(await screen.findByText(copy.noSuchTrip)).toBeInTheDocument()
  })

  it('says No such trip for a malformed id without a request', async () => {
    const calls = stub({})
    renderAt('/admin/closet/trips/not-a-uuid/edit')
    expect(await screen.findByText(copy.noSuchTrip)).toBeInTheDocument()
    expect(calls).toHaveLength(0)
  })

  it('names the loaded trip in the delete warning, not the live field', async () => {
    const user = userEvent.setup()
    stub({ GET: () => json(tripBody()) })
    renderAt(`/admin/closet/trips/${TID}/edit`)
    const name = await screen.findByLabelText(copy.name)
    await user.clear(name)
    await user.type(name, 'Typed over')
    await user.click(screen.getByRole('button', { name: copy.delete }))
    expect(screen.getByText(copy.deleteDetail('Test trip'))).toBeInTheDocument()
  })

  it('ends the page on a 403 read', async () => {
    stub({ GET: () => json({}, 403) })
    renderAt(`/admin/closet/trips/${TID}/edit`)
    expect(await screen.findByRole('alert')).toHaveTextContent(/session ended/i)
  })
})
