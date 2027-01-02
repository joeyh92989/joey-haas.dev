import '@testing-library/jest-dom'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import { ACTION_ERROR, LOAD_ERROR, SESSION_ENDED } from '../content/status.js'
import { saleKey } from '../lib/closetSold.js'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import SaleCard from './SaleCard.jsx'

const GARMENT = {
  id: 'g1',
  name: 'Wool coat',
  paid: '120.00',
  product_price: '150.00',
}
const PATH = '/api/closet/garments/g1/sale'
const SALE = { decided_on: '2026-12-28', sold_price: '45.00' }

function json(body, status = 200) {
  return { ok: status < 300, status, json: async () => body }
}

/** `sale` is the server's row; `read` and `write` replace an answer. */
function serve({ sale = { ...SALE }, read, write } = {}) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, options = {}) => {
      const method = options.method ?? 'GET'
      const body = options.body ? JSON.parse(options.body) : undefined
      calls.push({
        method,
        path: String(url).replace(/^.*\/api/, '/api'),
        body,
      })
      if (method === 'GET') return read ? read(sale) : json({ ...sale })
      if (write) return write(sale, body)
      sale.sold_price = body.sold_price
      return json({ ...sale })
    }),
  )
  return calls
}

function draw({ garment = GARMENT, busy = false, missing = true } = {}) {
  const onSaved = vi.fn()
  const onMissing = vi.fn(async () => missing)
  const view = renderWithAdminClient(
    <SaleCard
      garment={garment}
      busy={busy}
      onSaved={onSaved}
      onMissing={onMissing}
    />,
  )
  return { ...view, onSaved, onMissing, user: userEvent.setup() }
}

const field = () => screen.findByRole('spinbutton', { name: 'Sold for' })
const button = (name) => screen.queryByRole('button', { name })
const patches = (calls) => calls.filter((c) => c.method === 'PATCH')
const status = () => screen.getByRole('status')

async function replace(user, text) {
  const input = await field()
  await user.clear(input)
  if (text) await user.type(input, text)
  return input
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('SaleCard', () => {
  it('shows the day, the price paid and the saved price, with no buttons', async () => {
    const calls = serve()
    draw()
    expect(await field()).toHaveValue(45)
    expect(screen.getByRole('region', { name: 'Sale' })).toHaveTextContent(
      'Dec 28, 2026',
    )
    expect(screen.getByText('$120.00')).toBeInTheDocument()
    expect(
      screen.getByRole('form', { name: 'Sale price: Wool coat' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(await field()).not.toHaveFocus()
    expect(calls).toEqual([{ method: 'GET', path: PATH, body: undefined }])
  })

  it.each([
    [{ paid: null, product_price: '150.00' }, '$150.00 (store price)'],
    [{ paid: null, product_price: null }, 'Not set'],
  ])('shows the price paid of %o', async (prices, words) => {
    serve()
    draw({ garment: { ...GARMENT, ...prices } })
    await field()
    expect(screen.getByText(words)).toBeInTheDocument()
  })

  it('says no price is recorded, then adds one with Enter', async () => {
    const calls = serve({ sale: { ...SALE, sold_price: null } })
    const { user, onSaved } = draw()
    const input = await field()
    expect(input).toHaveValue(null)
    expect(status()).toHaveTextContent('No price recorded.')
    await user.type(input, '12.5{Enter}')
    await waitFor(() => expect(status()).toHaveTextContent('Price saved.'))
    expect(patches(calls)).toEqual([
      { method: 'PATCH', path: PATH, body: { sold_price: '12.50' } },
    ])
    expect(input).toHaveValue(12.5)
    expect(input).toHaveFocus()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('changes a price with Save price and keeps focus in the field', async () => {
    const calls = serve()
    const { user } = draw()
    const input = await replace(user, '52.5')
    await user.click(screen.getByRole('button', { name: 'Save price' }))
    await waitFor(() => expect(status()).toHaveTextContent('Price saved.'))
    expect(patches(calls)[0].body).toEqual({ sold_price: '52.50' })
    expect(input).toHaveFocus()
    expect(button('Save price')).not.toBeInTheDocument()
  })

  it('states a clearing before it saves it', async () => {
    const calls = serve()
    const { user } = draw()
    const input = await replace(user, '')
    expect(status()).toHaveTextContent('Saving now clears the price ($45.00).')
    expect(button('Save price')).not.toBeInTheDocument()
    expect(patches(calls)).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Clear price' }))
    await waitFor(() => expect(status()).toHaveTextContent('Price cleared.'))
    expect(patches(calls)[0].body).toEqual({ sold_price: null })
    expect(input).toHaveValue(null)
    expect(input).toHaveFocus()
  })

  it.each([
    ['Escape', (user) => user.keyboard('{Escape}')],
    [
      'Cancel',
      (user) => user.click(screen.getByRole('button', { name: 'Cancel' })),
    ],
  ])('puts the saved price back on %s', async (_, press) => {
    const calls = serve()
    const { user } = draw()
    const input = await replace(user, '9')
    await press(user)
    expect(input).toHaveValue(45)
    expect(input).toHaveFocus()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(patches(calls)).toEqual([])
  })

  it('sends nothing from an unchanged field', async () => {
    const calls = serve()
    const { user, onSaved } = draw()
    await user.type(await field(), '{Enter}')
    expect(patches(calls)).toEqual([])
    expect(onSaved).not.toHaveBeenCalled()
  })

  it.each([
    ['0', adminCopy.closetSold.zero],
    ['1000000', adminCopy.closetSold.tooBig],
    ['1.234', adminCopy.closetSold.cents],
  ])('refuses %s beside the field and keeps it', async (text, words) => {
    const calls = serve()
    const { user } = draw()
    const input = await replace(user, text)
    await user.click(screen.getByRole('button', { name: 'Save price' }))
    expect(screen.getByRole('alert')).toHaveTextContent(words)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveValue(Number(text))
    expect(input).toHaveFocus()
    expect(patches(calls)).toEqual([])
    await user.type(input, '1')
    expect(screen.getByRole('alert')).toBeEmptyDOMElement()
  })

  it('says Saving, holds the field and buttons, and ignores a second press', async () => {
    let answer
    const calls = serve({
      write: () => new Promise((resolve) => (answer = resolve)),
    })
    const { user } = draw()
    const input = await replace(user, '50')
    await user.click(screen.getByRole('button', { name: 'Save price' }))
    const saving = screen.getByRole('button', { name: 'Saving…' })
    expect(saving).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(input).toHaveAttribute('readonly')
    expect(input).toHaveFocus()
    await user.keyboard('{Enter}{Escape}')
    expect(input).toHaveValue(50)
    expect(patches(calls)).toHaveLength(1)
    await act(async () => answer(json({ ...SALE, sold_price: '50.00' })))
    await waitFor(() => expect(status()).toHaveTextContent('Price saved.'))
  })

  it('does not save while the page is writing', async () => {
    const calls = serve()
    const { user } = draw({ busy: true })
    await replace(user, '50')
    await user.keyboard('{Enter}')
    expect(patches(calls)).toEqual([])
  })

  it.each([
    ['a network failure', () => Promise.reject(new TypeError()), ACTION_ERROR],
    [
      'a refusal',
      () => json({ detail: 'Too many decimals' }, 422),
      'Too many decimals',
    ],
    ['401', () => json({}, 401), SESSION_ENDED],
    ['403', () => json({}, 403), SESSION_ENDED],
  ])('keeps the typed price on %s', async (_, write, words) => {
    serve({ write })
    const { user, onSaved } = draw()
    const input = await replace(user, '50')
    await user.click(screen.getByRole('button', { name: 'Save price' }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(words),
    )
    expect(input).toHaveValue(50)
    expect(input).toHaveFocus()
    expect(input).not.toHaveAttribute('aria-invalid')
    expect(button('Save price')).toBeEnabled()
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('rereads on a 404 save and goes when there is no sale', async () => {
    let gone = false
    serve({
      read: (sale) => (gone ? json({}, 404) : json(sale)),
      write: () => {
        gone = true
        return json({ detail: 'No sale' }, 404)
      },
    })
    const { user, client, onMissing } = draw()
    // The page's part: it reads the piece and the sale again.
    onMissing.mockImplementation(async () => {
      await client.invalidateQueries({ queryKey: saleKey('g1') })
      return true
    })
    await replace(user, '50')
    await user.keyboard('{Enter}')
    await waitFor(() =>
      expect(screen.queryByRole('region')).not.toBeInTheDocument(),
    )
    expect(onMissing).toHaveBeenCalledTimes(1)
  })

  it('says so when the reread after a 404 save fails', async () => {
    serve({ write: () => json({}, 404) })
    const { user } = draw({ missing: false })
    await replace(user, '50')
    await user.keyboard('{Enter}')
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(ACTION_ERROR),
    )
    expect(await field()).toHaveValue(50)
  })

  it.each([
    ['saves', () => json({ ...SALE, sold_price: '50.00' })],
    ['finds no sale', () => json({}, 404)],
  ])('ignores an answer that %s after the card has gone', async (_, reply) => {
    let answer
    serve({ write: () => new Promise((resolve) => (answer = resolve)) })
    const { user, unmount, onSaved, onMissing } = draw()
    await replace(user, '50')
    await user.keyboard('{Enter}')
    unmount()
    await act(async () => answer(reply()))
    expect(onSaved).not.toHaveBeenCalled()
    expect(onMissing).not.toHaveBeenCalled()
  })

  it('draws nothing when there is no current sale', async () => {
    const calls = serve({ read: () => json({}, 404) })
    const { container } = draw()
    await waitFor(() => expect(calls).toHaveLength(1))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(container).toBeEmptyDOMElement()
    expect(calls).toHaveLength(1)
  })

  it('says a failed read, and Try again reads it', async () => {
    let up = false
    serve({ read: (sale) => (up ? json(sale) : json({}, 500)) })
    const { user } = draw()
    expect(await screen.findByRole('alert')).toHaveTextContent(LOAD_ERROR)
    up = true
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    const input = await field()
    expect(input).toHaveValue(45)
    await waitFor(() => expect(input).toHaveFocus())
  })

  it('does not take focus on a later read once Try again has failed', async () => {
    let up = false
    serve({ read: (sale) => (up ? json(sale) : json({}, 500)) })
    const { user, client } = draw()
    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    await screen.findByRole('alert')
    up = true
    // The page's reread after its form is saved.
    await act(() => client.invalidateQueries({ queryKey: saleKey('g1') }))
    expect(await field()).not.toHaveFocus()
  })

  it('does not flash the failure on a later read once Try again found no sale', async () => {
    let reads = 0
    let late
    serve({
      read: () => {
        reads += 1
        if (reads === 1) return json({}, 500)
        if (reads === 2) return json({}, 404)
        return new Promise((resolve) => (late = resolve))
      },
    })
    const { user, client, container } = draw()
    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(container).toBeEmptyDOMElement())
    act(() => {
      client.invalidateQueries({ queryKey: saleKey('g1') })
    })
    await waitFor(() => expect(reads).toBe(3))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(container).toBeEmptyDOMElement()
    await act(async () => late(json({}, 404)))
  })

  it('keeps Try again focused while it reads, and ignores a second press', async () => {
    let reads = 0
    let late
    serve({
      read: () => {
        reads += 1
        if (reads === 1) return json({}, 500)
        return new Promise((resolve) => (late = resolve))
      },
    })
    const { user } = draw()
    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    const again = screen.getByRole('button', { name: 'Try again' })
    expect(again).toHaveFocus()
    await user.click(again)
    expect(reads).toBe(2)
    await act(async () => late(json({ ...SALE })))
    await waitFor(async () => expect(await field()).toHaveFocus())
  })

  it('holds Save price while the page writes', async () => {
    serve()
    const { user } = draw({ busy: true })
    await replace(user, '50')
    expect(screen.getByRole('button', { name: 'Save price' })).toBeDisabled()
  })

  it('keeps a typed price through a newer read', async () => {
    const sale = { ...SALE }
    serve({ sale })
    const { user, client } = draw()
    const input = await replace(user, '50')
    sale.sold_price = '60.00'
    await act(() => client.invalidateQueries({ queryKey: saleKey('g1') }))
    expect(input).toHaveValue(50)
    await user.keyboard('{Escape}')
    expect(input).toHaveValue(60)
  })

  it('does not let a late read undo a save', async () => {
    let late
    let reads = 0
    serve({
      read: (sale) => {
        reads += 1
        if (reads === 1) return json({ ...sale })
        return new Promise((resolve) => (late = resolve))
      },
    })
    const { user, client } = draw()
    const input = await replace(user, '50')
    act(() => {
      client.invalidateQueries({ queryKey: saleKey('g1') })
    })
    await user.keyboard('{Enter}')
    await waitFor(() => expect(status()).toHaveTextContent('Price saved.'))
    await act(async () => late(json({ ...SALE })))
    expect(input).toHaveValue(50)
  })

  it('keeps no sale once it is gone from the page', async () => {
    serve()
    const { unmount, client } = draw()
    await field()
    unmount()
    await waitFor(() =>
      expect(client.getQueryData(saleKey('g1'))).toBeUndefined(),
    )
  })
})
