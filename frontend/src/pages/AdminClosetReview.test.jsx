import '@testing-library/jest-dom'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ADMIN_KEYS } from '../lib/adminQueries.js'
import { CountsProbe, serveCounts } from '../testing/countsProbe.jsx'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import { ACTION_ERROR, LOAD_ERROR, SESSION_ENDED } from '../content/status.js'
import { deckStat } from '../components/ReviewDeck.jsx'
import { btn } from '../components/closetClasses.js'
import AdminClosetReview from './AdminClosetReview.jsx'
import { adminCopy } from '../content/adminCopy.js'

function garment(id, name, extra = {}) {
  return {
    id,
    name,
    category: 'top',
    brand: null,
    primary_color: 'navy',
    primary_hex: '#223344',
    material: null,
    notes: null,
    acquired_on: '2025-06-01',
    created_at: '2025-06-01T12:00:00Z',
    status: 'active',
    back_on: null,
    image: null,
    seasons: [],
    wears_12mo: 0,
    tag_source: 'model',
    tag_attempts: 1,
    ...extra,
  }
}

function card(id, name, flags, extra = {}) {
  return {
    garment: garment(id, name),
    flags: flags.map(([kind, sentence]) => ({ kind, sentence })),
    opinion: null,
    suggested: 'donate',
    back_on: '2027-05-01',
    size: 'M',
    ...extra,
  }
}

const NEVER = card('g1', 'never worn', [
  ['unworn', 'Not worn in the last twelve months.'],
  ['condition', 'Your note says “pilled”.'],
])
const LINEN = card(
  'g2',
  'linen shirt',
  [['out_of_season', 'Out of season until May: it is worn May to September.']],
  {
    opinion: 'The linen reads looser than how you dress now.',
    suggested: 'pack',
  },
)
const SHORTS = card('g3', 'shorts', [
  ['rare', 'Worn once in twelve months; your other bottoms averaged 7.'],
])

function review(extra = {}) {
  return {
    day: '2026-11-10',
    turn: { name: 'autumn', on: '2026-10-25', open: true },
    next_turn: 'late April',
    opinion_batch_on: '2026-11-08',
    banner: {
      turn: 'autumn',
      turn_on: '2026-10-25',
      season: 'summer',
      count: 2,
      until: 'May',
    },
    tiles: { active: 6, worn_30: 3, flagged: 3, gone_this_year: 1 },
    deck: [NEVER, LINEN, SHORTS],
    due_back: [],
    listed: [],
    ...extra,
  }
}

function json(body, status = 200) {
  return { ok: status < 300, status, json: async () => body }
}

/**
 * Stubs fetch with `routes`: "METHOD /path" → a function of the call (or
 * a body). Every call is recorded with its parsed JSON body.
 */
function stub(routes) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, options = {}) => {
      const method = options.method ?? 'GET'
      const path = new URL(String(url), 'http://x').pathname
      const body =
        typeof options.body === 'string' ? JSON.parse(options.body) : undefined
      const call = { method, path, body }
      calls.push(call)
      const route = routes[`${method} ${path}`]
      if (!route) return json({ detail: 'not stubbed' }, 404)
      const result = await (typeof route === 'function' ? route(call) : route)
      return result?.ok === undefined ? json(result) : result
    }),
  )
  return calls
}

/** A GET that answers each body in turn, then the last one for good. */
function reads(...bodies) {
  let index = 0
  return () => bodies[Math.min(index++, bodies.length - 1)]
}

function renderPage() {
  renderWithAdminClient(
    <MemoryRouter initialEntries={['/admin/closet/review']}>
      <Routes>
        <Route path="/admin/closet/review" element={<AdminClosetReview />} />
      </Routes>
    </MemoryRouter>,
  )
}

const deck = () => screen.getByRole('region', { name: 'Flagged pieces' })
const outcome = (name) =>
  within(deck()).getByRole('button', { name: new RegExp(`^${name}`) })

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
})

describe('AdminClosetReview', () => {
  it('links to the insights page under the figures', async () => {
    stub({ 'GET /api/closet/review': review() })
    renderPage()
    const link = await screen.findByRole('link', { name: 'See insights' })
    expect(link).toHaveAttribute('href', '/admin/closet/insights')
    const tiles = screen.getByRole('group', { name: 'Closet figures' })
    expect(
      tiles.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('shows the banner, the tiles and the first card of the deck', async () => {
    stub({ 'GET /api/closet/review': review() })
    renderPage()
    expect(
      await screen.findByRole('heading', { name: 'never worn' }),
    ).toBeInTheDocument()
    expect(screen.getByText('3 flagged · autumn turn')).toBeInTheDocument()
    expect(
      screen.getByText(
        'It’s the autumn turn. 2 summer pieces close their season until May.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Pack all 2' }),
    ).toBeInTheDocument()
    const tiles = screen.getByRole('group', { name: 'Closet figures' })
    expect(within(tiles).getByText('Active pieces')).toBeInTheDocument()
    expect(within(tiles).getByText('6')).toBeInTheDocument()
    expect(within(deck()).getByText('1 of 3 flagged')).toBeInTheDocument()
    expect(
      within(deck()).getByText('Worn 0× in 12 months · added Jun 1 · size M'),
    ).toBeInTheDocument()
  })

  it('lists every flag as a sentence, the opinion last with its word', async () => {
    stub({ 'GET /api/closet/review': review({ deck: [LINEN, NEVER] }) })
    renderPage()
    await screen.findByRole('heading', { name: 'linen shirt' })
    const items = within(deck()).getAllByRole('listitem')
    expect(items.map((li) => li.textContent)).toEqual([
      'Out of season until May: it is worn May to September.',
      'Opinion: The linen reads looser than how you dress now.',
    ])
    expect(items.at(-1)).toHaveClass('evidence-opinion')
    expect(within(items.at(-1)).getByText('Opinion:')).toBeInTheDocument()
  })

  it('marks the suggested outcome', async () => {
    stub({ 'GET /api/closet/review': review({ deck: [LINEN] }) })
    renderPage()
    await screen.findByRole('heading', { name: 'linen shirt' })
    expect(outcome('Pack away')).toHaveAttribute('data-suggested', 'true')
    expect(outcome('Pack away')).toHaveAccessibleName(
      'Pack away, pick a month, suggested',
    )
    expect(outcome('Keep')).not.toHaveAttribute('data-suggested')
    // The fill is not the only mark: the word says it is a suggestion.
    expect(within(outcome('Pack away')).getByText('Suggested')).toBeVisible()
    expect(within(outcome('Keep')).queryByText('Suggested')).toBeNull()
  })

  it('draws One by one and Skip as outlined buttons, not bare text (#676)', async () => {
    stub({ 'GET /api/closet/review': review() })
    renderPage()
    expect(
      (await screen.findByRole('button', { name: 'One by one' })).className,
    ).toBe(btn('plain', 'sm'))
    expect(
      within(deck()).getByRole('button', { name: 'Skip' }).className,
    ).toContain(btn('plain'))
  })

  it('advances the deck in order after Keep, then Skip, to the skipped end', async () => {
    const user = userEvent.setup()
    const calls = stub({
      'GET /api/closet/review': reads(
        review(),
        review({ deck: [LINEN, SHORTS] }),
      ),
      'POST /api/closet/garments/g1/decision': {
        undo: 'u1',
        id: 'g1',
        status: 'active',
      },
    })
    renderPage()
    await screen.findByRole('heading', { name: 'never worn' })
    await user.click(outcome('Keep'))
    const linen = await screen.findByRole('heading', { name: 'linen shirt' })
    await waitFor(() => expect(linen).toHaveFocus())
    expect(within(deck()).getByText('2 of 3 flagged')).toBeInTheDocument()
    expect(calls.find((c) => c.method === 'POST').body).toEqual({
      outcome: 'keep',
    })
    await user.click(within(deck()).getByRole('button', { name: 'Skip' }))
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'shorts' })).toHaveFocus(),
    )
    expect(within(deck()).getByText('3 of 3 flagged')).toBeInTheDocument()
    await user.click(within(deck()).getByRole('button', { name: 'Skip' }))
    const end = screen.getByText('2 pieces skipped for next time.')
    await waitFor(() => expect(end).toHaveFocus())
    expect(screen.queryByText(/Nothing to decide/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show skipped' }))
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'linen shirt' }),
      ).toHaveFocus(),
    )
    expect(within(deck()).getByText('2 of 3 flagged')).toBeInTheDocument()
  })

  it('has the Closet badge follow a decision the page reads back (#1080)', async () => {
    const user = userEvent.setup()
    let flagged = 3
    stub({
      'GET /api/closet/review': () =>
        review({ tiles: { ...review().tiles, flagged } }),
      'POST /api/closet/garments/g1/decision': () => {
        flagged = 2
        return { undo: 'u1', id: 'g1', status: 'active' }
      },
    })
    serveCounts({ '/api/closet/counts': () => ({ flagged, untagged: 0 }) })
    renderWithAdminClient(
      <MemoryRouter initialEntries={['/admin/closet/review']}>
        <Routes>
          <Route
            element={
              <CountsProbe
                queryKey={ADMIN_KEYS.closetCounts}
                pick={(body) => body.flagged}
                label="Review badge"
              />
            }
          >
            <Route
              path="/admin/closet/review"
              element={<AdminClosetReview />}
            />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    const badge = await screen.findByLabelText('Review badge')
    await waitFor(() => expect(badge).toHaveTextContent('3'))
    await screen.findByRole('heading', { name: 'never worn' })
    await user.click(outcome('Keep'))
    await waitFor(() => expect(badge).toHaveTextContent('2'))
  })

  it('packs away with the month prefilled from the season window', async () => {
    const user = userEvent.setup()
    const calls = stub({
      'GET /api/closet/review': reads(
        review({ deck: [LINEN] }),
        review({ deck: [] }),
      ),
      'POST /api/closet/garments/g2/decision': {
        undo: 'u2',
        id: 'g2',
        status: 'packed',
      },
    })
    renderPage()
    await screen.findByRole('heading', { name: 'linen shirt' })
    await user.click(outcome('Pack away'))
    const month = screen.getByLabelText('Back in')
    expect(month).toHaveValue('2027-05')
    expect(month).toHaveAttribute('min', '2026-12')
    expect(month).toHaveAttribute('pattern', '\\d{4}-\\d{2}')
    expect(month).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Pack away' }))
    const end = await screen.findByText(
      'Nothing to decide. Next season turn: late April.',
    )
    await waitFor(() => expect(end).toHaveFocus())
    expect(calls.find((c) => c.method === 'POST').body).toEqual({
      outcome: 'pack',
      back_on: '2027-05-01',
    })
    expect(screen.getByRole('status')).toHaveTextContent(
      /^Packed away: linen shirt$/,
    )
  })

  it('puts focus back on Pack away when the month is cancelled', async () => {
    const user = userEvent.setup()
    stub({ 'GET /api/closet/review': review({ deck: [LINEN] }) })
    renderPage()
    await screen.findByRole('heading', { name: 'linen shirt' })
    await user.click(outcome('Pack away'))
    expect(screen.getByLabelText('Back in')).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(outcome('Pack away')).toHaveFocus())
  })

  it('donates in one press', async () => {
    const user = userEvent.setup()
    const calls = stub({
      'GET /api/closet/review': reads(review(), review({ deck: [LINEN] })),
      'POST /api/closet/garments/g1/decision': {
        undo: 'u1',
        id: 'g1',
        status: 'gone',
      },
    })
    renderPage()
    await screen.findByRole('heading', { name: 'never worn' })
    await user.click(outcome('Donate'))
    await screen.findByRole('heading', { name: 'linen shirt' })
    expect(calls.find((c) => c.method === 'POST').body).toEqual({
      outcome: 'donate',
    })
  })

  it('sells through the checklist, which copies the listing', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    const never = {
      ...NEVER,
      garment: {
        ...NEVER.garment,
        brand: 'Uniqlo',
        material: 'cotton',
        notes: 'pilled',
      },
    }
    const calls = stub({
      'GET /api/closet/review': reads(
        review({ deck: [never] }),
        review({ deck: [], listed: [{ ...never.garment, status: 'listed' }] }),
      ),
      'POST /api/closet/garments/g1/decision': {
        undo: 'u1',
        id: 'g1',
        status: 'listed',
      },
    })
    renderPage()
    await screen.findByRole('heading', { name: 'never worn' })
    await user.click(outcome('Sell'))
    const sheet = screen.getByRole('dialog', { name: 'Sell the never worn' })
    expect(within(sheet).getByText('Uniqlo')).toBeInTheDocument()
    expect(within(sheet).getByText('pilled')).toBeInTheDocument()
    await user.click(
      within(sheet).getByRole('button', { name: 'Copy listing' }),
    )
    expect(writeText).toHaveBeenCalledWith(
      'Item: never worn\nBrand: Uniqlo\nSize: M\nCondition: pilled\nMaterial: cotton',
    )
    expect(within(sheet).getByText('Copied')).toBeInTheDocument()
    await user.click(within(sheet).getByRole('button', { name: 'List it' }))
    expect(
      await screen.findByRole('region', {
        name: adminCopy.closetReview.listedForSale,
      }),
    ).toBeInTheDocument()
    expect(calls.find((c) => c.method === 'POST').body).toEqual({
      outcome: 'sell',
    })
  })

  describe('Draft listing (#1341)', () => {
    const listedPiece = (extra) =>
      garment('g9', 'wool coat', {
        status: 'listed',
        category: 'outer',
        size: null,
        paid: null,
        product_price: null,
        ...extra,
      })

    async function openDraft(body) {
      const user = userEvent.setup()
      stub({ 'GET /api/closet/review': review({ deck: [], ...body }) })
      renderPage()
      await user.click(
        await screen.findByRole('button', { name: 'Draft listing' }),
      )
      return screen.getByRole('dialog', { name: 'Draft listing' })
    }

    it('opens from a listed row, with the profile’s size for its category', async () => {
      const sheet = await openDraft({
        listed: [listedPiece()],
        sizes: { top: 'M', outer: 'L' },
      })
      expect(
        within(sheet).getByText('wool coat navy Size L'),
      ).toBeInTheDocument()
    })

    it('drafts without a size when the response has no sizes', async () => {
      const sheet = await openDraft({ listed: [listedPiece()] })
      expect(within(sheet).getByText('wool coat navy')).toBeInTheDocument()
      expect(within(sheet).getByText('No size')).toBeInTheDocument()
    })

    it('links Add what you paid to the price field on the garment page', async () => {
      const sheet = await openDraft({ listed: [listedPiece()] })
      expect(
        within(sheet).getByRole('link', { name: 'Add what you paid' }),
      ).toHaveAttribute('href', '/admin/closet/g9#price-paid')
    })

    it('closes back to the button that opened it', async () => {
      const user = userEvent.setup()
      const sheet = await openDraft({ listed: [listedPiece()] })
      await user.click(within(sheet).getByRole('button', { name: 'Close' }))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(
        screen.getByRole('button', { name: 'Draft listing' }),
      ).toHaveFocus()
    })
  })

  describe('Mark sold (#1343)', () => {
    const coat = garment('g9', 'wool coat', { status: 'listed', paid: '40.00' })
    const hat = garment('g8', 'felt hat', { status: 'listed' })
    const boots = garment('g7', 'boots', { status: 'listed' })
    const SOLD = 'POST /api/closet/garments/g9/sold'
    const answer = (extra) => ({
      undo: 'u9',
      id: 'g9',
      status: 'gone',
      sold_price: null,
      ...extra,
    })
    const row = (name) => screen.getByText(name).closest('li')
    const markSold = (name) =>
      within(row(name)).getByRole('button', { name: 'Mark sold' })
    const field = () =>
      screen.getByRole('spinbutton', { name: 'Sold for (optional)' })
    const toastWords = () => screen.getByRole('status')
    const listedRegion = () =>
      screen.getByRole('region', { name: 'Listed for sale' })
    const isBefore = (first, second) =>
      Boolean(
        first.compareDocumentPosition(second) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      )

    async function open(user, routes) {
      const calls = stub(routes)
      renderPage()
      await screen.findByText('wool coat')
      await user.click(markSold('wool coat'))
      return calls
    }

    it('opens an empty field in the row, one row at a time', async () => {
      const user = userEvent.setup()
      await open(user, {
        'GET /api/closet/review': review({ listed: [coat, hat] }),
      })
      expect(field()).toHaveValue(null)
      expect(field()).toHaveFocus()
      expect(
        within(row('wool coat')).queryByRole('button', {
          name: 'Draft listing',
        }),
      ).not.toBeInTheDocument()
      await user.keyboard('12')
      await user.click(markSold('felt hat'))
      expect(field()).toHaveValue(null)
      expect(row('felt hat')).toContainElement(field())
    })

    it.each(['{Escape}', 'Cancel'])(
      'closes on %s and returns focus to Mark sold',
      async (way) => {
        const user = userEvent.setup()
        const calls = await open(user, {
          'GET /api/closet/review': review({ listed: [coat] }),
        })
        if (way === 'Cancel')
          await user.click(screen.getByRole('button', { name: 'Cancel' }))
        else await user.keyboard(way)
        expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
        expect(markSold('wool coat')).toHaveFocus()
        expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0)
      },
    )

    it('saves an empty field with no body, toast above the list', async () => {
      const user = userEvent.setup()
      const calls = await open(user, {
        'GET /api/closet/review': reads(
          review({ listed: [coat, hat, boots] }),
          review({ listed: [hat, boots] }),
        ),
        [SOLD]: answer(),
      })
      await user.keyboard('{Enter}')
      await waitFor(() =>
        expect(toastWords()).toHaveTextContent(/^Sold: wool coat$/),
      )
      expect(calls.find((c) => c.method === 'POST').body).toBeUndefined()
      expect(isBefore(deck(), toastWords())).toBe(true)
      expect(isBefore(toastWords(), listedRegion())).toBe(true)
      expect(markSold('felt hat')).toHaveFocus()
    })

    it('shows the answered cents and focuses the row before', async () => {
      const user = userEvent.setup()
      const calls = stub({
        'GET /api/closet/review': reads(
          review({ listed: [hat, coat] }),
          review({ listed: [hat] }),
        ),
        [SOLD]: answer({ sold_price: '12.50' }),
      })
      renderPage()
      await screen.findByText('wool coat')
      await user.click(markSold('wool coat'))
      await user.keyboard('12.5{Enter}')
      await waitFor(() =>
        expect(toastWords()).toHaveTextContent('Sold: wool coat, $12.50'),
      )
      expect(calls.find((c) => c.method === 'POST').body).toEqual({
        sold_price: '12.50',
      })
      expect(markSold('felt hat')).toHaveFocus()
    })

    it('keeps the toast there when no row is left, and focuses the deck', async () => {
      const user = userEvent.setup()
      await open(user, {
        'GET /api/closet/review': reads(
          review({ listed: [coat] }),
          review({ listed: [] }),
        ),
        [SOLD]: answer(),
      })
      await user.keyboard('{Enter}')
      await waitFor(() =>
        expect(toastWords()).toHaveTextContent('Sold: wool coat'),
      )
      expect(
        screen.queryByRole('region', { name: 'Listed for sale' }),
      ).not.toBeInTheDocument()
      expect(isBefore(deck(), toastWords())).toBe(true)
      expect(screen.getByRole('heading', { name: 'never worn' })).toHaveFocus()
    })

    it('says so when the price was sent and not saved, with Undo', async () => {
      const user = userEvent.setup()
      await open(user, {
        'GET /api/closet/review': reads(
          review({ listed: [coat] }),
          review({ listed: [] }),
        ),
        [SOLD]: { undo: 'u9', id: 'g9', status: 'gone' },
      })
      await user.keyboard('45{Enter}')
      await waitFor(() =>
        expect(toastWords()).toHaveTextContent(adminCopy.closetSold.priceLost),
      )
      expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
    })

    it('undoes back onto the list and focuses that Mark sold', async () => {
      const user = userEvent.setup()
      const calls = await open(user, {
        'GET /api/closet/review': reads(
          review({ listed: [coat, hat] }),
          review({ listed: [hat] }),
          review({ listed: [coat, hat] }),
        ),
        [SOLD]: answer(),
        'POST /api/closet/undo': { ids: ['g9'], skipped: 0 },
      })
      await user.keyboard('{Enter}')
      await user.click(await screen.findByRole('button', { name: 'Undo' }))
      await waitFor(() => expect(markSold('wool coat')).toHaveFocus())
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
      expect(calls.findLast((c) => c.method === 'POST').body).toEqual({
        token: 'u9',
      })
    })

    it('keeps a failed save’s words beside the field, with the price', async () => {
      const user = userEvent.setup()
      await open(user, {
        'GET /api/closet/review': review({ listed: [coat] }),
        [SOLD]: () => Promise.reject(new TypeError('offline')),
      })
      await user.keyboard('45{Enter}')
      const alert = await screen.findByText(ACTION_ERROR)
      expect(row('wool coat')).toContainElement(alert)
      expect(screen.getAllByRole('alert')).toHaveLength(1)
      expect(field()).toHaveValue(45)
    })

    it('shows an ended session beside the field', async () => {
      const user = userEvent.setup()
      await open(user, {
        'GET /api/closet/review': review({ listed: [coat] }),
        [SOLD]: json({}, 401),
      })
      await user.keyboard('{Enter}')
      expect(row('wool coat')).toContainElement(
        await screen.findByText(SESSION_ENDED),
      )
    })

    it('keeps a 409’s words in view when the row has gone', async () => {
      const user = userEvent.setup()
      await open(user, {
        'GET /api/closet/review': reads(
          review({ listed: [coat, hat] }),
          review({ listed: [hat] }),
        ),
        [SOLD]: json({ detail: 'This piece is not listed' }, 409),
      })
      await user.keyboard('45{Enter}')
      const alert = await screen.findByText('This piece is not listed')
      expect(alert).toHaveAttribute('role', 'alert')
      expect(isBefore(deck(), alert)).toBe(true)
      expect(isBefore(alert, listedRegion())).toBe(true)
      expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
      expect(markSold('felt hat')).toHaveFocus()
    })

    const KEEP = 'POST /api/closet/garments/g1/decision'
    const kept = { undo: 'u1', id: 'g1', status: 'active' }
    const UNDO = 'POST /api/closet/undo'
    const undoButton = () => screen.getByRole('button', { name: 'Undo' })
    /** A browser drops focus from a button that is disabled; jsdom keeps it. */
    const dropFocus = (response) => () => {
      document.activeElement.blur()
      return response
    }
    const isAbove = (element) => {
      expect(isBefore(deck(), element)).toBe(true)
      expect(isBefore(element, listedRegion())).toBe(true)
    }

    async function sell(user, routes) {
      await open(user, routes)
      await user.keyboard('{Enter}')
      await screen.findByText(/^Sold: wool coat$/)
    }

    it('closes the price field for good when a fresh review drops the row', async () => {
      const user = userEvent.setup()
      await open(user, {
        'GET /api/closet/review': reads(
          review({ listed: [coat] }),
          review({ listed: [] }),
          review({ listed: [coat] }),
        ),
        [KEEP]: kept,
        [UNDO]: { ids: ['g1'], skipped: 0 },
      })
      await user.click(outcome('Keep'))
      await user.click(await screen.findByRole('button', { name: 'Undo' }))
      await screen.findByText('wool coat')
      expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
    })

    it('keeps focus on Escape while another write is running', async () => {
      const user = userEvent.setup()
      let finish
      await open(user, {
        'GET /api/closet/review': review({ listed: [coat] }),
        [KEEP]: () => new Promise((resolve) => (finish = resolve)),
      })
      await user.click(outcome('Keep'))
      field().focus()
      await user.keyboard('{Escape}')
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
      expect(field()).toHaveFocus()
      finish(json(kept))
      await screen.findByText('Kept: never worn')
    })

    it('says above Listed when a sale saved but the list did not refresh', async () => {
      const user = userEvent.setup()
      await sell(user, {
        'GET /api/closet/review': reads(
          review({ listed: [coat, hat] }),
          json({}, 500),
          review({ listed: [hat] }),
        ),
        [SOLD]: answer(),
      })
      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent('Saved, but the list couldn’t refresh.')
      isAbove(alert)
      expect(screen.queryByText('wool coat')).not.toBeInTheDocument()
      expect(markSold('felt hat')).toHaveFocus()
      await user.click(
        screen.getByRole('button', { name: adminCopy.closetReview.tryAgain }),
      )
      await waitFor(() =>
        expect(screen.queryByRole('alert')).not.toBeInTheDocument(),
      )
      expect(markSold('felt hat')).toHaveFocus()
    })

    it.each([
      ['a server error', () => json({}, 500)],
      ['401', () => json({}, 401)],
      ['no network', () => Promise.reject(new TypeError('offline'))],
    ])(
      'keeps the toast, with the words above Listed, when undo meets %s',
      async (_, reply) => {
        const user = userEvent.setup()
        await sell(user, {
          'GET /api/closet/review': reads(
            review({ listed: [coat, hat] }),
            review({ listed: [hat] }),
          ),
          [SOLD]: answer(),
          [UNDO]: () => {
            document.activeElement.blur()
            return reply()
          },
        })
        await user.click(undoButton())
        isAbove(await screen.findByRole('alert'))
        expect(screen.getByRole('status')).toHaveTextContent('Sold: wool coat')
        await waitFor(() => expect(undoButton()).toHaveFocus())
      },
    )

    it('says the session ended on an undo answering 401', async () => {
      const user = userEvent.setup()
      await sell(user, {
        'GET /api/closet/review': reads(
          review({ listed: [coat, hat] }),
          review({ listed: [hat] }),
        ),
        [SOLD]: answer(),
        [UNDO]: dropFocus(json({}, 401)),
      })
      await user.click(undoButton())
      expect(await screen.findByRole('alert')).toHaveTextContent(SESSION_ENDED)
    })

    it.each([
      ['its Mark sold', [coat, hat], () => markSold('wool coat')],
      [
        'the deck',
        [hat],
        () => screen.getByRole('heading', { name: 'never worn' }),
      ],
    ])(
      'drops the toast on an undo answering 409 and focuses %s',
      async (_, after, target) => {
        const user = userEvent.setup()
        await sell(user, {
          'GET /api/closet/review': reads(
            review({ listed: [coat, hat] }),
            review({ listed: [hat] }),
            review({ listed: after }),
          ),
          [SOLD]: answer(),
          [UNDO]: json({ detail: 'Nothing to undo' }, 409),
        })
        await user.click(undoButton())
        isAbove(await screen.findByText('Nothing to undo'))
        expect(screen.queryByRole('status')).not.toBeInTheDocument()
        await waitFor(() => expect(target()).toHaveFocus())
      },
    )

    it('says above Listed when the undo was skipped', async () => {
      const user = userEvent.setup()
      await sell(user, {
        'GET /api/closet/review': reads(
          review({ listed: [coat, hat] }),
          review({ listed: [hat] }),
        ),
        [SOLD]: answer(),
        [UNDO]: { ids: [], skipped: 1 },
      })
      await user.click(undoButton())
      isAbove(await screen.findByText(adminCopy.closetSold.notUndone))
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })

    it('says so, without the row, when the sold piece was deleted', async () => {
      const user = userEvent.setup()
      await sell(user, {
        'GET /api/closet/review': reads(
          review({ listed: [coat, hat] }),
          review({ listed: [hat] }),
        ),
        [SOLD]: answer(),
        [UNDO]: { ids: [], skipped: 0 },
      })
      await user.click(undoButton())
      isAbove(await screen.findByText(adminCopy.closetSold.notUndone))
      expect(screen.queryByText('wool coat')).not.toBeInTheDocument()
    })

    it('focuses the last row when several left and the place is past it', async () => {
      const user = userEvent.setup()
      stub({
        'GET /api/closet/review': reads(
          review({ listed: [hat, boots, coat] }),
          review({ listed: [hat] }),
        ),
        [SOLD]: answer(),
      })
      renderPage()
      await screen.findByText('wool coat')
      await user.click(markSold('wool coat'))
      await user.keyboard('{Enter}')
      await waitFor(() => expect(markSold('felt hat')).toHaveFocus())
    })

    it('goes to the row in the sold one’s place on Dismiss', async () => {
      const user = userEvent.setup()
      await sell(user, {
        'GET /api/closet/review': reads(
          review({ listed: [coat, hat] }),
          review({ listed: [hat] }),
        ),
        [SOLD]: answer(),
      })
      const toast = screen.getByRole('status').parentElement
      await user.click(within(toast).getByRole('button', { name: 'Dismiss' }))
      expect(markSold('felt hat')).toHaveFocus()
    })

    it('focuses the deck on Dismiss while another write is running', async () => {
      const user = userEvent.setup()
      let finish
      await sell(user, {
        'GET /api/closet/review': reads(
          review({ listed: [coat, hat] }),
          review({ listed: [hat] }),
        ),
        [SOLD]: answer(),
        [KEEP]: () => new Promise((resolve) => (finish = resolve)),
      })
      await user.click(outcome('Keep'))
      const toast = screen.getByRole('status').parentElement
      await user.click(within(toast).getByRole('button', { name: 'Dismiss' }))
      expect(screen.getByRole('heading', { name: 'never worn' })).toHaveFocus()
      finish(json(kept))
      await screen.findByText('Kept: never worn')
    })

    const tryAgain = () =>
      screen.getByRole('button', { name: adminCopy.closetReview.tryAgain })

    it('goes to the returned Mark sold on Try again after a sale’s undo', async () => {
      const user = userEvent.setup()
      await sell(user, {
        'GET /api/closet/review': reads(
          review({ listed: [coat, hat] }),
          review({ listed: [hat] }),
          json({}, 500),
          review({ listed: [coat, hat] }),
        ),
        [SOLD]: answer(),
        [UNDO]: { ids: ['g9'], skipped: 0 },
      })
      await user.click(undoButton())
      await screen.findByRole('alert')
      await user.click(tryAgain())
      await waitFor(() => expect(markSold('wool coat')).toHaveFocus())
    })

    it('goes to the deck on Try again when a later write went stale', async () => {
      const user = userEvent.setup()
      await sell(user, {
        'GET /api/closet/review': reads(
          review({ listed: [coat, hat] }),
          review({ listed: [hat] }),
          json({}, 500),
          review({ listed: [hat], banner: null }),
        ),
        [SOLD]: answer(),
        'POST /api/closet/review/dismiss': { turn_on: '2026-10-25' },
      })
      const banner = screen.getByRole('region', { name: 'Season turn' })
      await user.click(within(banner).getByRole('button', { name: 'Dismiss' }))
      await screen.findByRole('alert')
      await user.click(tryAgain())
      await waitFor(() =>
        expect(
          screen.getByRole('heading', { name: 'never worn' }),
        ).toHaveFocus(),
      )
    })

    it('puts the next deck outcome’s toast back at the top', async () => {
      const user = userEvent.setup()
      await open(user, {
        'GET /api/closet/review': reads(
          review({ listed: [coat] }),
          review({ listed: [] }),
          review({ deck: [LINEN] }),
        ),
        [SOLD]: answer(),
        'POST /api/closet/garments/g1/decision': {
          undo: 'u1',
          id: 'g1',
          status: 'active',
        },
      })
      await user.keyboard('{Enter}')
      await waitFor(() =>
        expect(toastWords()).toHaveTextContent('Sold: wool coat'),
      )
      await user.click(outcome('Keep'))
      await waitFor(() =>
        expect(toastWords()).toHaveTextContent('Kept: never worn'),
      )
      expect(screen.getAllByRole('status')).toHaveLength(1)
      expect(isBefore(toastWords(), deck())).toBe(true)
    })
  })

  it('packs all from the banner and undoes it from the toast', async () => {
    const user = userEvent.setup()
    const calls = stub({
      'GET /api/closet/review': reads(
        review(),
        review({ banner: null, deck: [NEVER, SHORTS] }),
        review(),
      ),
      'POST /api/closet/pack-all': { ids: ['g2', 'g4'], undo: 'tok' },
      'POST /api/closet/undo': { ids: ['g2', 'g4'] },
    })
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Pack all 2' }))
    // Only the words are announced, not the toast's buttons.
    expect(await screen.findByRole('status')).toHaveTextContent(
      /^Packed 2 pieces$/,
    )
    expect(
      screen.queryByRole('region', { name: 'Season turn' }),
    ).not.toBeInTheDocument()
    // The banner held focus; it moves to the card.
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'never worn' })).toHaveFocus(),
    )
    await user.click(
      screen.getByRole('button', { name: adminCopy.closetReview.undo }),
    )
    await screen.findByRole('region', { name: 'Season turn' })
    expect(calls.find((c) => c.path === '/api/closet/undo').body).toEqual({
      token: 'tok',
    })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('undoes a deck decision, bringing the card back', async () => {
    const user = userEvent.setup()
    stub({
      'GET /api/closet/review': reads(
        review(),
        review({ deck: [LINEN, SHORTS] }),
        review(),
      ),
      'POST /api/closet/garments/g1/decision': {
        undo: 'u1',
        id: 'g1',
        status: 'active',
      },
      'POST /api/closet/undo': { ids: ['g1'] },
    })
    renderPage()
    await screen.findByRole('heading', { name: 'never worn' })
    await user.click(outcome('Keep'))
    await screen.findByRole('heading', { name: 'linen shirt' })
    await user.click(
      screen.getByRole('button', { name: adminCopy.closetReview.undo }),
    )
    const never = await screen.findByRole('heading', { name: 'never worn' })
    await waitFor(() => expect(never).toHaveFocus())
    expect(within(deck()).getByText('1 of 3 flagged')).toBeInTheDocument()
  })

  it('unpacks what is due back', async () => {
    const user = userEvent.setup()
    const coat = garment('g7', 'wool coat', {
      status: 'packed',
      back_on: '2026-11-01',
    })
    stub({
      'GET /api/closet/review': reads(review({ due_back: [coat] }), review()),
      'POST /api/closet/unpack-all': { ids: ['g7'], undo: 'tok' },
    })
    renderPage()
    const due = await screen.findByRole('region', {
      name: adminCopy.closetReview.dueBack,
    })
    expect(due).toHaveTextContent('1 piece due back: wool coat.')
    await user.click(
      within(due).getByRole('button', {
        name: adminCopy.closetReview.unpackAll,
      }),
    )
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Unpacked 1 piece',
    )
    expect(
      screen.queryByRole('region', { name: adminCopy.closetReview.dueBack }),
    ).not.toBeInTheDocument()
  })

  it('dismisses the banner on the server, and One by one only here', async () => {
    const user = userEvent.setup()
    const calls = stub({
      'GET /api/closet/review': reads(review(), review({ banner: null })),
      'POST /api/closet/review/dismiss': { turn_on: '2026-10-25' },
    })
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'One by one' }))
    expect(
      screen.queryByRole('region', { name: 'Season turn' }),
    ).not.toBeInTheDocument()
    expect(calls.filter((c) => c.method === 'POST')).toEqual([])
    expect(screen.getByRole('heading', { name: 'never worn' })).toHaveFocus()
  })

  it('shows a refused outcome in the route’s words and keeps the card', async () => {
    const user = userEvent.setup()
    stub({
      'GET /api/closet/review': review(),
      'POST /api/closet/garments/g1/decision': json(
        { detail: 'That garment is not active' },
        409,
      ),
    })
    renderPage()
    await screen.findByRole('heading', { name: 'never worn' })
    await user.click(outcome('Keep'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That garment is not active',
    )
    expect(
      screen.getByRole('heading', { name: 'never worn' }),
    ).toBeInTheDocument()
  })

  it('leaves out the turn words when no turn is open', async () => {
    stub({
      'GET /api/closet/review': review({
        turn: { name: 'autumn', on: '2026-10-25', open: false },
        banner: null,
        deck: [],
      }),
    })
    renderPage()
    await screen.findByText('Nothing to decide. Next season turn: late April.')
    expect(screen.queryByText(/autumn turn/)).not.toBeInTheDocument()
  })

  it('reads the review again after a refused outcome, and does not count it', async () => {
    const user = userEvent.setup()
    const calls = stub({
      'GET /api/closet/review': reads(review(), review({ deck: [LINEN] })),
      'POST /api/closet/garments/g1/decision': json(
        { detail: 'That garment is not active' },
        409,
      ),
    })
    renderPage()
    await screen.findByRole('heading', { name: 'never worn' })
    await user.click(outcome('Keep'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That garment is not active',
    )
    await screen.findByRole('heading', { name: 'linen shirt' })
    expect(within(deck()).getByText('1 of 1 flagged')).toBeInTheDocument()
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2)
  })

  it('says so when a write landed but the list could not refresh, with a retry', async () => {
    const user = userEvent.setup()
    stub({
      'GET /api/closet/review': reads(
        review(),
        json({}, 500),
        review({ deck: [LINEN, SHORTS] }),
      ),
      'POST /api/closet/garments/g1/decision': {
        undo: 'u1',
        id: 'g1',
        status: 'active',
      },
    })
    renderPage()
    await screen.findByRole('heading', { name: 'never worn' })
    await user.click(outcome('Keep'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Saved, but the list couldn’t refresh.',
    )
    // The card has not left the deck, so it is not counted as decided.
    expect(within(deck()).getByText('1 of 3 flagged')).toBeInTheDocument()
    await user.click(
      screen.getByRole('button', { name: adminCopy.closetReview.tryAgain }),
    )
    const linen = await screen.findByRole('heading', { name: 'linen shirt' })
    expect(within(deck()).getByText('2 of 3 flagged')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await waitFor(() => expect(linen).toHaveFocus())
  })

  it('shows a refused List it inside the sheet, and sells the garment it opened with', async () => {
    const user = userEvent.setup()
    let tries = 0
    const calls = stub({
      'GET /api/closet/review': reads(review(), review({ deck: [LINEN] })),
      'POST /api/closet/garments/g1/decision': () =>
        tries++ === 0
          ? json({ detail: 'Try that again' }, 409)
          : { undo: 'u1', id: 'g1', status: 'listed' },
    })
    renderPage()
    await screen.findByRole('heading', { name: 'never worn' })
    await user.click(outcome('Sell'))
    const sheet = screen.getByRole('dialog', { name: 'Sell the never worn' })
    await user.click(within(sheet).getByRole('button', { name: 'List it' }))
    expect(await within(sheet).findByRole('alert')).toHaveTextContent(
      'Try that again',
    )
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    // The re-read moved the deck on to the linen shirt; the sheet still
    // sells the piece it was opened with.
    await screen.findByRole('heading', { name: 'linen shirt' })
    await user.click(within(sheet).getByRole('button', { name: 'List it' }))
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Listed: never worn',
      ),
    )
    const posts = calls.filter((c) => c.method === 'POST')
    expect(posts.map((c) => c.path)).toEqual([
      '/api/closet/garments/g1/decision',
      '/api/closet/garments/g1/decision',
    ])
  })

  it('says when the listing could not be copied', async () => {
    const user = userEvent.setup()
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn(async () => {
          throw new Error('denied')
        }),
      },
      configurable: true,
    })
    stub({ 'GET /api/closet/review': review() })
    renderPage()
    await screen.findByRole('heading', { name: 'never worn' })
    await user.click(outcome('Sell'))
    const sheet = screen.getByRole('dialog', { name: 'Sell the never worn' })
    await user.click(
      within(sheet).getByRole('button', { name: 'Copy listing' }),
    )
    expect(
      within(sheet).getByText('Couldn’t copy. Select the lines instead.'),
    ).toBeInTheDocument()
  })

  it('drops the toast when its undo is gone, keeping the route’s words', async () => {
    const user = userEvent.setup()
    stub({
      'GET /api/closet/review': reads(review(), review({ deck: [LINEN] })),
      'POST /api/closet/garments/g1/decision': {
        undo: 'u1',
        id: 'g1',
        status: 'active',
      },
      'POST /api/closet/undo': json(
        { detail: 'Nothing to undo: that change was replaced' },
        409,
      ),
    })
    renderPage()
    await screen.findByRole('heading', { name: 'never worn' })
    await user.click(outcome('Keep'))
    await screen.findByRole('heading', { name: 'linen shirt' })
    await user.click(
      screen.getByRole('button', { name: adminCopy.closetReview.undo }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Nothing to undo: that change was replaced',
    )
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: adminCopy.closetReview.undo }),
    ).not.toBeInTheDocument()
  })

  it('says the session ended when the review is refused at load', async () => {
    stub({ 'GET /api/closet/review': json({}, 401) })
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your session ended. Sign in again.',
    )
  })

  it('says the review did not load on a server error', async () => {
    stub({ 'GET /api/closet/review': json({}, 500) })
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent(LOAD_ERROR)
    expect(
      screen.queryByRole('region', { name: 'Flagged pieces' }),
    ).not.toBeInTheDocument()
  })

  it('says the session ended when a write is refused for it', async () => {
    const user = userEvent.setup()
    stub({
      'GET /api/closet/review': review(),
      'POST /api/closet/garments/g1/decision': json({}, 401),
    })
    renderPage()
    await screen.findByRole('heading', { name: 'never worn' })
    await user.click(outcome('Donate'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your session ended. Sign in again.',
    )
    expect(screen.getByRole('heading', { name: 'never worn' })).toBeVisible()
  })
})

describe('deckStat added date', () => {
  const base = { size: null, garment: { wears_12mo: 0, acquired_on: null } }

  it('reads created_at as the Denver day, not the UTC day', () => {
    const stat = deckStat({
      ...base,
      garment: { ...base.garment, created_at: '2026-11-12T02:40:00Z' },
    })
    expect(stat).toBe('Worn 0× in 12 months · added Nov 11')
  })

  it('prefers the garment’s own size to the profile’s', () => {
    const own = { ...base.garment, size: 'L' }
    expect(deckStat({ ...base, size: 'M', garment: own })).toBe(
      'Worn 0× in 12 months · size L',
    )
    expect(deckStat({ ...base, size: 'M' })).toBe(
      'Worn 0× in 12 months · size M',
    )
    expect(deckStat(base)).toBe('Worn 0× in 12 months')
  })

  it('prefers acquired_on over created_at', () => {
    const stat = deckStat({
      ...base,
      garment: {
        ...base.garment,
        acquired_on: '2026-06-01',
        created_at: '2026-11-12T02:40:00Z',
      },
    })
    expect(stat).toBe('Worn 0× in 12 months · added Jun 1')
  })
})
