import '@testing-library/jest-dom'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ApplyLookSheet from './ApplyLookSheet.jsx'
import EditLookSheet from './EditLookSheet.jsx'
import SaveLookSheet from './SaveLookSheet.jsx'
import { adminCopy } from '../content/adminCopy.js'

const copy = adminCopy.closetLooks
const sheet = copy.sheet

const json = (body, status = 200) => ({
  ok: status < 300,
  status,
  json: async () => body,
})

const tile = (slot, name) => ({
  slot,
  id: `${slot}-id`,
  name,
  image: null,
  primary_hex: '#334455',
})

const TILES = [
  tile('top', 'Test oxford shirt'),
  tile('bottom', 'Test indigo jeans'),
  tile('shoes', 'Test brown derbies'),
]

const piece = (slot, name, over = {}) => ({
  ...tile(slot, name),
  status: 'active',
  available: true,
  in_wash: false,
  ...over,
})

const LOOK = {
  id: 'look-1',
  name: 'Wet ride in',
  occasion: 'office',
  bike: true,
  note: null,
  last_applied_on: null,
  available: true,
  garments: [
    piece('top', 'Test oxford shirt'),
    piece('bottom', 'Test indigo jeans'),
    piece('shoes', 'Test brown derbies'),
  ],
}

/** Answers by `METHOD path`; every call is recorded. */
function stub(routes) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      const path = String(url)
      const method = init.method ?? 'GET'
      calls.push({
        path,
        method,
        body: init.body ? JSON.parse(init.body) : undefined,
      })
      const handler = routes[`${method} ${path}`]
      if (!handler) throw new Error(`unexpected ${method} ${path}`)
      return handler()
    }),
  )
  return calls
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function close() {
    this.removeAttribute('open')
  }
})
afterEach(() => vi.unstubAllGlobals())

const press = (name) => userEvent.click(screen.getByRole('button', { name }))

describe('SaveLookSheet', () => {
  function mount(props = {}) {
    const onClose = vi.fn()
    const onSaved = vi.fn()
    render(
      <SaveLookSheet
        open
        tiles={TILES}
        entry={{ occasion: 'office', bike: true }}
        onClose={onClose}
        onSaved={onSaved}
        {...props}
      />,
    )
    return { onClose, onSaved }
  }

  it('starts from the day’s occasion and bike and names the pieces it keeps', () => {
    mount()
    expect(
      screen.getByRole('heading', { name: sheet.saveTitle }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText(sheet.name)).toHaveValue('Office, by bike')
    expect(screen.getByRole('button', { name: 'Office' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: sheet.bike })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByText(sheet.keeps(3))).toBeInTheDocument()
    expect(screen.getByText(/Test oxford shirt/)).toBeInTheDocument()
  })

  it('saves the name, tags and pieces, then reports the look', async () => {
    const calls = stub({
      'POST /api/closet/looks': () => json({ ...LOOK, name: 'Rainy day' }, 201),
    })
    const { onSaved } = mount()
    const name = screen.getByLabelText(sheet.name)
    await userEvent.clear(name)
    await userEvent.type(name, '  Rainy day ')
    await press('Any')
    await press(sheet.saveAction)
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(calls[0].body).toEqual({
      name: 'Rainy day',
      occasion: null,
      bike: true,
      garments: [
        { slot: 'top', id: 'top-id' },
        { slot: 'bottom', id: 'bottom-id' },
        { slot: 'shoes', id: 'shoes-id' },
      ],
    })
    expect(onSaved.mock.calls[0][0]).toMatchObject({ name: 'Rainy day' })
  })

  it('notes pieces the closet no longer holds from a worn day', () => {
    mount({ missing: 2 })
    expect(screen.getByText(sheet.wornMissing(2))).toBeInTheDocument()
  })

  it('asks for a name and sends nothing when it is empty', async () => {
    const calls = stub({})
    mount()
    await userEvent.clear(screen.getByLabelText(sheet.name))
    await press(sheet.saveAction)
    expect(calls).toHaveLength(0)
    expect(screen.getByText(sheet.nameNeeded)).toBeInTheDocument()
    expect(screen.getByLabelText(sheet.name)).toHaveAccessibleDescription(
      sheet.nameNeeded,
    )
  })

  it('keeps the fields and offers a retry after a refusal', async () => {
    stub({
      'POST /api/closet/looks': () =>
        json({ detail: 'The top is not in the closet' }, 422),
    })
    const { onSaved } = mount()
    await press(sheet.saveAction)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The top is not in the closet')
    expect(onSaved).not.toHaveBeenCalled()
    expect(screen.getByLabelText(sheet.name)).toHaveValue('Office, by bike')
    expect(
      screen.getByRole('button', { name: sheet.retry }),
    ).toBeInTheDocument()
  })

  it('says so when the network fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline')
      }),
    )
    mount()
    await press(sheet.saveAction)
    expect(await screen.findByRole('alert')).toHaveTextContent(sheet.saveFailed)
  })

  it('cannot save an outfit without a bottom, and says why', () => {
    mount({ tiles: [TILES[0], TILES[2]] })
    expect(screen.getByText(copy.saveNeeds('a bottom'))).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: sheet.saveAction }),
    ).toBeDisabled()
  })

  it('Cancel closes without a request', async () => {
    const calls = stub({})
    const { onClose } = mount()
    await press(sheet.cancel)
    expect(onClose).toHaveBeenCalled()
    expect(calls).toHaveLength(0)
  })
})

describe('EditLookSheet', () => {
  function mount(props = {}) {
    const onClose = vi.fn()
    const onChanged = vi.fn()
    const onDeleted = vi.fn()
    render(
      <EditLookSheet
        open
        look={LOOK}
        onClose={onClose}
        onChanged={onChanged}
        onDeleted={onDeleted}
        {...props}
      />,
    )
    return { onClose, onChanged, onDeleted }
  }

  it('shows the look’s fields and keeps Save off until something changes', async () => {
    mount()
    expect(
      screen.getByRole('heading', { name: sheet.editTitle }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText(sheet.name)).toHaveValue('Wet ride in')
    expect(
      screen.getByRole('button', { name: sheet.saveEditAction }),
    ).toBeDisabled()
    await userEvent.type(screen.getByLabelText(sheet.name), '!')
    expect(
      screen.getByRole('button', { name: sheet.saveEditAction }),
    ).toBeEnabled()
  })

  it('patches the changed name, occasion and bike, and says what happened', async () => {
    const calls = stub({
      'PATCH /api/closet/looks/look-1': () =>
        json({ ...LOOK, name: 'Dry ride in', occasion: null, bike: false }),
    })
    const { onChanged } = mount()
    const name = screen.getByLabelText(sheet.name)
    await userEvent.clear(name)
    await userEvent.type(name, 'Dry ride in')
    await press('Any')
    await press(sheet.bike)
    await press(sheet.saveEditAction)
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(calls[0].body).toEqual({
      name: 'Dry ride in',
      occasion: null,
      bike: false,
    })
    expect(onChanged).toHaveBeenCalledWith(
      expect.objectContaining({
        text: copy.renamed('Wet ride in', 'Dry ride in'),
      }),
    )
  })

  it('says "Saved" when only a tag changed', async () => {
    stub({
      'PATCH /api/closet/looks/look-1': () => json({ ...LOOK, bike: false }),
    })
    const { onChanged } = mount()
    await press(sheet.bike)
    await press(sheet.saveEditAction)
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(onChanged.mock.calls[0][0].text).toBe(copy.updated('Wet ride in'))
  })

  it('asks before it deletes, and Keep it leaves the look alone', async () => {
    const calls = stub({})
    mount()
    await press(sheet.deleteLook)
    expect(
      screen.getByText(sheet.deleteDetail('Wet ride in')),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Delete for good' }),
    ).toBeInTheDocument()
    await press('Keep it')
    expect(screen.queryByText(sheet.deleteDetail('Wet ride in'))).toBeNull()
    expect(calls).toHaveLength(0)
  })

  it('Delete for good removes the look and reports it', async () => {
    const calls = stub({
      'DELETE /api/closet/looks/look-1': () => json(null, 204),
    })
    const { onDeleted } = mount()
    await press(sheet.deleteLook)
    await press('Delete for good')
    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
    expect(calls[0].method).toBe('DELETE')
    expect(onDeleted).toHaveBeenCalledWith({
      text: copy.deleted('Wet ride in'),
    })
  })

  it('a failed delete says so and the look stays', async () => {
    stub({
      'DELETE /api/closet/looks/look-1': () => json({ detail: 'x' }, 500),
    })
    const { onDeleted } = mount()
    await press(sheet.deleteLook)
    await press('Delete for good')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      sheet.deleteFailed,
    )
    expect(onDeleted).not.toHaveBeenCalled()
  })
})

const day = (iso, state, occasion = 'office', bike = false) => ({
  day: iso,
  occasion,
  bike,
  state,
  plan: state ? { lead: { garments: [] } } : null,
})

const WEEKS = {
  'GET /api/closet/week': () =>
    json({
      today: '2026-12-15',
      start: '2026-12-13',
      edit_until: '2026-12-17',
      days: [
        day('2026-12-13', 'worn'),
        day('2026-12-14', 'worn'),
        day('2026-12-15', 'projected', 'office', true),
        day('2026-12-16', 'pinned', 'wfh'),
        day('2026-12-17', null, 'weekend'),
        day('2026-12-18', 'projected'),
        day('2026-12-19', 'projected'),
      ],
    }),
}

describe('ApplyLookSheet', () => {
  function mount(props = {}) {
    const onClose = vi.fn()
    const onApplied = vi.fn()
    render(
      <ApplyLookSheet
        open
        look={LOOK}
        onClose={onClose}
        onApplied={onApplied}
        {...props}
      />,
    )
    return { onClose, onApplied }
  }

  it('lists today to the last editable day, with worn and unplanned days off and why', async () => {
    stub(WEEKS)
    mount()
    expect(
      screen.getByRole('heading', { name: sheet.applyTitle('Wet ride in') }),
    ).toBeInTheDocument()
    const today = await screen.findByRole('button', { name: /^Today/ })
    expect(today).toBeEnabled()
    expect(screen.queryByRole('button', { name: /Dec 14/ })).toBeNull()
    const pinned = screen.getByRole('button', { name: /Dec 16/ })
    expect(pinned).toBeEnabled()
    expect(within(pinned).getByText(sheet.pinned)).toBeInTheDocument()
    const unplanned = screen.getByRole('button', { name: /Dec 17/ })
    expect(unplanned).toBeDisabled()
    expect(within(unplanned).getByText(sheet.notPlanned)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Dec 18/ })).toBeNull()
  })

  it('disables a worn day with its reason', async () => {
    stub({
      'GET /api/closet/week': () =>
        json({
          today: '2026-12-15',
          start: '2026-12-15',
          edit_until: '2026-12-16',
          days: [day('2026-12-15', 'worn'), day('2026-12-16', 'projected')],
        }),
    })
    mount()
    const worn = await screen.findByRole('button', { name: /^Today/ })
    expect(worn).toBeDisabled()
    expect(within(worn).getByText(sheet.worn)).toBeInTheDocument()
  })

  it('applies to the chosen day and reports it with a way to the day', async () => {
    const calls = stub({
      ...WEEKS,
      'POST /api/closet/plans/2026-12-16/look': () =>
        json({ day: '2026-12-16', moved: ['2026-12-17', '2026-12-18'] }),
    })
    const { onApplied } = mount()
    await userEvent.click(await screen.findByRole('button', { name: /Dec 16/ }))
    await press(sheet.applyTo('Wednesday'))
    await waitFor(() => expect(onApplied).toHaveBeenCalled())
    expect(calls.at(-1).body).toEqual({ look_id: 'look-1' })
    expect(onApplied).toHaveBeenCalledWith({
      day: '2026-12-16',
      today: false,
      text:
        copy.applied('Wet ride in', 'Wednesday, Dec 16') + copy.appliedMoved(2),
    })
  })

  it('names today as "today" in the status line', async () => {
    stub({
      ...WEEKS,
      'POST /api/closet/plans/2026-12-15/look': () =>
        json({ day: '2026-12-15', moved: [] }),
    })
    const { onApplied } = mount()
    await userEvent.click(await screen.findByRole('button', { name: /^Today/ }))
    await press(sheet.applyTo('today'))
    await waitFor(() => expect(onApplied).toHaveBeenCalled())
    expect(onApplied.mock.calls[0][0]).toMatchObject({
      today: true,
      text: copy.applied('Wet ride in', 'today'),
    })
  })

  it('keeps Apply off until a day is chosen', async () => {
    stub(WEEKS)
    mount()
    await screen.findByRole('button', { name: /^Today/ })
    expect(screen.getByRole('button', { name: sheet.applyIt })).toBeDisabled()
  })

  it('shows the planner-busy and worn-meanwhile refusals in words', async () => {
    stub({
      ...WEEKS,
      'POST /api/closet/plans/2026-12-15/look': () =>
        json({ detail: 'Planning is already running' }, 409),
    })
    mount()
    await userEvent.click(await screen.findByRole('button', { name: /^Today/ }))
    await press(sheet.applyTo('today'))
    expect(await screen.findByRole('alert')).toHaveTextContent(sheet.busy)
  })

  it('shows the server’s reason for a 422', async () => {
    stub({
      ...WEEKS,
      'POST /api/closet/plans/2026-12-15/look': () =>
        json({ detail: 'The shoes are in the wash' }, 422),
    })
    mount()
    await userEvent.click(await screen.findByRole('button', { name: /^Today/ }))
    await press(sheet.applyTo('today'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The look was not applied. The shoes are in the wash.',
    )
  })

  it('says the look is gone on a 404 "No such look", not that the day has no plan', async () => {
    stub({
      ...WEEKS,
      'POST /api/closet/plans/2026-12-15/look': () =>
        json({ detail: 'No such look' }, 404),
    })
    mount()
    await userEvent.click(await screen.findByRole('button', { name: /^Today/ }))
    await press(sheet.applyTo('today'))
    expect(await screen.findByRole('alert')).toHaveTextContent(sheet.gone)
  })

  it('says a day has no plan on any other 404', async () => {
    stub({
      ...WEEKS,
      'POST /api/closet/plans/2026-12-15/look': () =>
        json({ detail: 'No plan for that day' }, 404),
    })
    mount()
    await userEvent.click(await screen.findByRole('button', { name: /^Today/ }))
    await press(sheet.applyTo('today'))
    expect(await screen.findByRole('alert')).toHaveTextContent(sheet.noPlan)
  })

  it('reads aloud the state word without its glyph', async () => {
    stub(WEEKS)
    mount()
    const pinned = await screen.findByRole('button', { name: /Dec 16/ })
    const glyph = within(pinned).getByText('◆')
    expect(glyph).toHaveAttribute('aria-hidden', 'true')
  })

  it('explains the wash when a piece of the look is in the wash', async () => {
    stub(WEEKS)
    const washed = {
      ...LOOK,
      garments: [
        piece('top', 'Test oxford shirt', { in_wash: true }),
        ...LOOK.garments.slice(1),
      ],
    }
    mount({ look: washed })
    await screen.findByRole('button', { name: /^Today/ })
    expect(screen.getByText(sheet.washNote)).toBeInTheDocument()
  })

  it('has no wash note when nothing is in the wash', async () => {
    stub(WEEKS)
    mount()
    await screen.findByRole('button', { name: /^Today/ })
    expect(screen.queryByText(sheet.washNote)).toBeNull()
  })

  it('says so when the days cannot be read', async () => {
    stub({ 'GET /api/closet/week': () => json({}, 500) })
    mount()
    expect(await screen.findByRole('alert')).toHaveTextContent(sheet.daysFailed)
  })
})
