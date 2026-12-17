import '@testing-library/jest-dom'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ADMIN_KEYS } from '../lib/adminQueries.js'
import { watchItemsInvalidation } from '../testing/watchItemsInvalidation.js'
import { CountsProbe } from '../testing/countsProbe.jsx'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import { adminCopy } from '../content/adminCopy.js'
import { spine } from '../content/spine.js'
import { localToday } from '../lib/statusMoves.js'
import { ownerYear } from '../lib/formatDate.js'
import AdminCollection from './AdminCollection.jsx'

// A pointer device on a wide screen: cards render the hover panel and the
// sort renders as buttons. The touch sheet is covered in
// ShelfCardActions.test.jsx.
vi.mock('../lib/useMediaQuery.js', () => ({
  useMediaQuery: (query) => query === '(hover: hover)',
}))

const ITEMS = [
  {
    id: 'a',
    type: 'game',
    title: 'Star Fox',
    status: 'backlog',
    rating: null,
    is_public: false,
    cover_url: 'https://images.igdb.com/a.jpg',
    favorite: false,
    finished_at: null,
    times_completed: 0,
    owned_format: 'physical',
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'b',
    type: 'game',
    title: 'Dune',
    status: 'finished',
    rating: 9,
    is_public: true,
    cover_url: null,
    favorite: false,
    finished_at: '2025-04-01',
    times_completed: 1,
    owned_format: null,
    created_at: '2026-02-01T00:00:00Z',
  },
]

/**
 * Routes fetch by URL and method so each call can be asserted separately.
 * `onWrite` lets a test make one of them fail.
 */
function stubApi({ items = ITEMS, onWrite, itemsStatus = 200 } = {}) {
  const mock = vi.fn(async (url, options = {}) => {
    const method = options.method ?? 'GET'
    if (method === 'GET' && String(url).endsWith('/api/items')) {
      // A copy, so a cache that compares by value sees a grown list as new.
      return {
        ok: itemsStatus === 200,
        status: itemsStatus,
        json: async () => [...items],
      }
    }
    if (String(url).endsWith('/api/items/delete-preview')) {
      const { ids } = JSON.parse(options.body)
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: ids.length,
          playthroughs: 2,
          play_sessions: 0,
          comic_issues: 0,
          pick_events: 0,
          titles: ids.map((id) => items.find((item) => item.id === id).title),
        }),
      }
    }
    const failure = onWrite?.(String(url), options)
    if (failure) return failure
    return { ok: true, status: 200, json: async () => ({}) }
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

function renderPage() {
  return renderWithAdminClient(
    <MemoryRouter>
      <AdminCollection />
    </MemoryRouter>,
  )
}

/** The writes; the delete preview is a POST that changes nothing. */
function writeCalls(mock) {
  return mock.mock.calls.filter(
    ([url, options]) =>
      (options?.method ?? 'GET') !== 'GET' &&
      !String(url).endsWith('/api/items/delete-preview'),
  )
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
  delete HTMLDialogElement.prototype.showModal
  delete HTMLDialogElement.prototype.close
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('AdminCollection arriving from the pull list', () => {
  function StateProbe() {
    const { state } = useLocation()
    return <output data-testid="state">{JSON.stringify(state)}</output>
  }

  it('prefills the form once and drops the prefill from history', async () => {
    stubApi()
    renderWithAdminClient(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/admin/collection',
            state: { prefill: { type: 'comic', title: 'Absolute Batman' } },
          },
        ]}
      >
        <AdminCollection />
        <StateProbe />
      </MemoryRouter>,
    )
    expect(
      await screen.findByDisplayValue('Absolute Batman'),
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByTestId('state')).toHaveTextContent('null'),
    )
    expect(screen.getByDisplayValue('Absolute Batman')).toBeInTheDocument()
    expect(fullFormDetails()).toHaveProperty('open', true)
    expect(screen.getByLabelText('Title')).toHaveFocus()
  })

  it('links a saved comic to the Comics page, where it shows', async () => {
    stubApi()
    renderWithAdminClient(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/admin/collection',
            state: {
              prefill: {
                type: 'comic',
                title: 'Absolute Batman',
                owned_format: 'physical',
              },
            },
          },
        ]}
      >
        <AdminCollection />
      </MemoryRouter>,
    )
    await screen.findByDisplayValue('Absolute Batman')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))

    expect(
      await screen.findByText(/Saved “Absolute Batman”/),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: adminCopy.collection.comicsPage }),
    ).toHaveAttribute('href', '/admin/shelf/comics')
  })

  it('has no collected-book rows on a comic: books are volumes', async () => {
    stubApi()
    renderWithAdminClient(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/admin/collection',
            state: { prefill: { type: 'comic', title: 'Saga' } },
          },
        ]}
      >
        <AdminCollection />
      </MemoryRouter>,
    )
    expect(await screen.findByLabelText('Single issues I own')).toBeVisible()
    expect(screen.queryByText('Collected books')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add a book' })).toBeNull()
  })

  it('applies a second prefill that arrives while mounted', async () => {
    stubApi()
    function Go() {
      const navigate = useNavigate()
      return (
        <button
          type="button"
          onClick={() =>
            navigate('/admin/collection', {
              state: { prefill: { type: 'comic', title: 'Saga' } },
            })
          }
        >
          go
        </button>
      )
    }
    renderWithAdminClient(
      <MemoryRouter initialEntries={['/admin/collection']}>
        <AdminCollection />
        <Go />
      </MemoryRouter>,
    )
    await screen.findByText(adminCopy.collection.addWithFullForm)
    expect(fullFormDetails()).toHaveProperty('open', false)

    await userEvent.click(screen.getByRole('button', { name: 'go' }))

    expect(await screen.findByDisplayValue('Saga')).toBeInTheDocument()
    expect(fullFormDetails()).toHaveProperty('open', true)
    await waitFor(() => expect(screen.getByLabelText('Title')).toHaveFocus())
  })
})

function fullFormDetails() {
  return screen
    .getByText(adminCopy.collection.addWithFullForm)
    .closest('details')
}

describe('AdminCollection full add form', () => {
  it('is closed by default and opens from its summary', async () => {
    stubApi()
    renderPage()
    await screen.findByText(adminCopy.collection.addWithFullForm)
    expect(fullFormDetails()).toHaveProperty('open', false)
    await userEvent.click(
      screen.getByText(adminCopy.collection.addWithFullForm),
    )
    expect(fullFormDetails()).toHaveProperty('open', true)
  })
})

// The table: the List view, kept for bulk work.
describe('AdminCollection', () => {
  beforeEach(() => {
    localStorage.setItem('shelf.admin.view', '"list"')
  })

  it('shows cover art for each row', async () => {
    stubApi()
    renderPage()

    await screen.findByText('Star Fox')
    // One real image; the row with no cover renders a placeholder instead.
    expect(document.querySelectorAll('.item-table img')).toHaveLength(1)
    expect(
      document.querySelectorAll('.item-table .cover-placeholder'),
    ).toHaveLength(1)
  })

  it('links each row to its detail view', async () => {
    stubApi()
    renderPage()

    const link = await screen.findByRole('link', { name: 'Star Fox' })
    expect(link).toHaveAttribute('href', '/admin/collection/a')
  })

  it('publishes one item with a PATCH', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.click(await screen.findByLabelText('Public: Star Fox'))

    await waitFor(() => {
      const call = writeCalls(mock)[0]
      expect(String(call[0])).toContain('/api/items/a')
      expect(call[1].method).toBe('PATCH')
      expect(JSON.parse(call[1].body)).toEqual({ is_public: true })
    })
  })

  it('reports a failed toggle rather than showing the item as published', async () => {
    // Showing a row as public when the save failed is worse than showing it
    // as private: the public page would disagree with the admin page.
    const mock = stubApi({
      onWrite: () => ({ ok: false, status: 500, json: async () => ({}) }),
    })
    renderPage()

    await userEvent.click(await screen.findByLabelText('Public: Star Fox'))

    expect(await screen.findByText(/couldn’t change/i)).toBeInTheDocument()
    // No optimistic flip: the checkbox still shows the pre-toggle value. The
    // failure path returns before reloading, so this is the last state the
    // server confirmed rather than a fresh re-read.
    expect(screen.getByLabelText('Public: Star Fox')).not.toBeChecked()
    expect(mock).toHaveBeenCalled()
  })

  it('asks inline before publishing the whole collection', async () => {
    // The most consequential action on this page: it puts every private row
    // on a public website, including any still waiting to be corrected.
    // Deleting a single item already asks; this must not be less guarded.
    const mock = stubApi()
    const confirmSpy = vi.fn(() => true)
    vi.stubGlobal('confirm', confirmSpy)
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: /publish all 2/i }),
    )

    expect(screen.getByText('Publish 2 games to My Shelf?')).toBeInTheDocument()
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(writeCalls(mock)).toHaveLength(0)
  })

  it('keeps everything private when the owner says Keep it', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: /publish all 2/i }),
    )
    await userEvent.click(screen.getByRole('button', { name: /keep/i }))

    expect(screen.queryByText(/to My Shelf\?/)).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /publish all 2/i }),
    ).toBeInTheDocument()
    expect(writeCalls(mock)).toHaveLength(0)
  })

  it('does not ask before hiding, which only removes things from view', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: /hide all/i }),
    )

    await waitFor(() => expect(writeCalls(mock)).toHaveLength(1))
    expect(screen.queryByText(/to My Shelf\?/)).not.toBeInTheDocument()
  })

  it('publishes everything through the bulk route once confirmed', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: /publish all 2/i }),
    )
    await userEvent.click(screen.getByRole('button', { name: /yes, publish/i }))

    await waitFor(() => {
      const call = writeCalls(mock)[0]
      expect(String(call[0])).toContain('/api/items/visibility')
      expect(call[1].method).toBe('POST')
      expect(JSON.parse(call[1].body)).toEqual({
        is_public: true,
        ids: ['a', 'b'],
      })
    })
  })

  it('hides everything through the bulk route', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: /hide all/i }),
    )

    await waitFor(() => {
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({
        is_public: false,
        ids: ['a', 'b'],
      })
    })
  })

  it('states how many items the bulk action affects', async () => {
    // Publishing a whole collection should be a deliberate act, not an
    // unlabelled button.
    stubApi()
    renderPage()

    expect(await screen.findByText('1 of 2 public')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /publish all 2/i }),
    ).toBeInTheDocument()
  })

  it('disables publish-all when everything is already public', async () => {
    stubApi({ items: ITEMS.map((item) => ({ ...item, is_public: true })) })
    renderPage()

    expect(
      await screen.findByRole('button', { name: /publish all 2/i }),
    ).toBeDisabled()
  })
})

describe('AdminCollection list view status', () => {
  beforeEach(() => {
    localStorage.setItem('shelf.admin.view', '"list"')
  })

  // Finish opens the Wrap up sheet; the status route is written only when
  // the sheet saves, from either view.
  it('opens Wrap up from the table and posts the finish when the sheet saves', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.selectOptions(
      await screen.findByLabelText('Status for Star Fox'),
      'finished',
    )

    const dialog = await screen.findByRole('dialog', {
      name: 'Wrap up Star Fox',
    })
    expect(writeCalls(mock)).toHaveLength(0)
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Skip extras' }),
    )

    await waitFor(() => {
      const call = writeCalls(mock)[0]
      expect(String(call[0])).toMatch(/\/api\/items\/a\/status$/)
      expect(call[1].method).toBe('POST')
      expect(JSON.parse(call[1].body)).toEqual({
        status: 'finished',
        today: localToday(),
      })
    })
  })

  it('asks before deleting a row, and deletes only on Delete Star Fox for good', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete Star Fox' }),
    )
    expect(writeCalls(mock)).toHaveLength(0)
    await userEvent.click(screen.getByRole('button', { name: 'Keep Star Fox' }))
    expect(writeCalls(mock)).toHaveLength(0)

    await userEvent.click(
      screen.getByRole('button', { name: 'Delete Star Fox' }),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete Star Fox for good' }),
    )

    await waitFor(() => {
      const call = writeCalls(mock)[0]
      expect(String(call[0])).toMatch(/\/api\/items\/a$/)
      expect(call[1].method).toBe('DELETE')
    })
  })

  it('moves focus to the list when a row is deleted, not the body', async () => {
    let rows = ITEMS
    const mock = stubApi()
    mock.mockImplementation(async (url, options = {}) => {
      const method = options.method ?? 'GET'
      if (method === 'DELETE') {
        rows = rows.filter((item) => !String(url).endsWith(`/${item.id}`))
        return { ok: true, status: 200, json: async () => ({}) }
      }
      return { ok: true, status: 200, json: async () => rows }
    })
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete Star Fox' }),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete Star Fox for good' }),
    )

    await waitFor(() =>
      expect(screen.queryByText('Star Fox')).not.toBeInTheDocument(),
    )
    await waitFor(() =>
      expect(document.querySelector('.collection-list')).toHaveFocus(),
    )
  })

  it('posts any other status the same way', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.selectOptions(
      await screen.findByLabelText('Status for Dune'),
      'active',
    )

    await waitFor(() =>
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({
        status: 'active',
        today: localToday(),
      }),
    )
  })
})

/** The shelf card whose title is `title`. */
function card(title) {
  return within(
    screen
      .getByText(title, { selector: '.poster-grid .poster-title' })
      .closest('.poster-card'),
  )
}

async function renderShelf() {
  renderPage()
  await waitFor(() =>
    expect(document.querySelector('.poster-grid')).not.toBeNull(),
  )
  // The filter rows sit behind the Filters button (#473).
  const button = screen.queryByRole('button', { name: /^Filters/ })
  if (button?.getAttribute('aria-expanded') === 'false') fireEvent.click(button)
}

describe('AdminCollection shelf', () => {
  it('offers no Time to beat sort: admin rows carry no estimate', async () => {
    stubApi()
    await renderShelf()

    const sort = screen.getByRole('combobox', { name: 'Sort' })
    expect(
      within(sort).queryByRole('option', { name: 'Time to beat' }),
    ).toBeNull()
    expect(within(sort).getAllByRole('option')).toHaveLength(6)
  })

  it('opens on the shelf by default', async () => {
    stubApi()
    await renderShelf()

    expect(document.querySelector('.item-table')).toBeNull()
    expect(screen.getByRole('button', { name: 'Shelf' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('switches to the list and remembers it', async () => {
    stubApi()
    await renderShelf()

    await userEvent.click(screen.getByRole('button', { name: 'List' }))

    expect(document.querySelector('.item-table')).not.toBeNull()
    expect(document.querySelector('.poster-grid')).toBeNull()
    expect(localStorage.getItem('shelf.admin.view')).toBe('"list"')
  })

  it('keeps the add form and bulk controls in both views', async () => {
    stubApi()
    await renderShelf()

    expect(
      screen.getByRole('heading', { level: 1, name: 'Games' }),
    ).toBeInTheDocument()
    expect(screen.getByText(/of 2 public$/)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /publish all 2/i }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /hide all/i }),
    ).toBeInTheDocument()
    expect(document.querySelector('form')).not.toBeNull()
  })

  it('computes the hero numbers from the rows', async () => {
    const year = ownerYear()
    stubApi({
      items: [
        ...ITEMS,
        {
          ...ITEMS[1],
          id: 'c',
          title: 'Wanted',
          owned_format: 'none',
          status: 'finished',
          finished_at: `${year}-02-01`,
        },
      ],
    })
    await renderShelf()

    const hero = screen.getByLabelText('Game totals')
    // Star Fox (physical) and Dune (NULL) are owned; the want is not.
    expect(within(hero).getByText('Owned').nextSibling).toHaveTextContent('2')
    expect(within(hero).getByText('Finished').nextSibling).toHaveTextContent(
      '2',
    )
    expect(
      within(hero).getByText(`Finished in ${year}`).nextSibling,
    ).toHaveTextContent('1')
  })

  it('shows the game being played up front, linked to its edit page', async () => {
    stubApi({
      items: [
        ...ITEMS,
        {
          ...ITEMS[0],
          id: 'p',
          title: 'Hollow',
          status: 'active',
          is_public: true,
          started_at: '2024-01-01',
          playthroughs: [
            { number: 1, started_on: '2024-01-01', outcome: 'finished' },
            { number: 2, started_on: '2026-10-20', outcome: null },
          ],
        },
      ],
    })
    await renderShelf()

    const band = screen.getByRole('region', { name: 'Now playing' })
    expect(within(band).getByRole('link', { name: /Hollow/ })).toHaveAttribute(
      'href',
      '/admin/collection/p',
    )
    expect(band).toHaveTextContent('Playing since Oct 20, 2026')
  })

  it('always shows the favourites row, with empty slots and a hint', async () => {
    stubApi()
    await renderShelf()

    const row = screen.getByRole('region', { name: 'Favorites' })
    expect(row.querySelectorAll('.favourite-empty')).toHaveLength(4)
    expect(within(row).getByText(/pick your favorites/i)).toBeInTheDocument()
  })

  // A private item has no public page; linking there would be a 404.
  it('links a private card to its edit page and a public one to its page', async () => {
    stubApi()
    await renderShelf()

    expect(card('Star Fox').getByRole('link')).toHaveAttribute(
      'href',
      '/admin/collection/a',
    )
    expect(card('Dune').getAllByRole('link')[0]).toHaveAttribute(
      'href',
      '/shelf/b/',
    )
    // A public card also says how to see it as a visitor does (#490).
    expect(
      card('Dune').getByRole('link', { name: 'View public page' }),
    ).toHaveAttribute('href', '/shelf/b/')
    expect(
      card('Star Fox').queryByRole('link', { name: 'View public page' }),
    ).toBeNull()
  })

  it('dims finished items by default', async () => {
    stubApi()
    await renderShelf()

    expect(
      screen.getByRole('button', { name: 'Dim finished' }),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen
        .getByText('Dune', { selector: '.poster-grid .poster-title' })
        .closest('.poster-card'),
    ).toHaveAttribute('data-dimmed')
  })

  it('rates from the card', async () => {
    const mock = stubApi()
    await renderShelf()

    await userEvent.click(
      card('Star Fox').getByRole('radio', { name: 'Rate 7 out of 10' }),
    )

    await waitFor(() => {
      const call = writeCalls(mock)[0]
      expect(String(call[0])).toContain('/api/items/a')
      expect(call[1].method).toBe('PATCH')
      expect(JSON.parse(call[1].body)).toEqual({ rating: 7 })
    })
  })

  it('clears a rating from the card', async () => {
    const mock = stubApi()
    await renderShelf()

    await userEvent.click(
      card('Dune').getByRole('radio', { name: 'Clear rating' }),
    )

    await waitFor(() =>
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({ rating: null }),
    )
  })

  it('favourites from the card', async () => {
    const mock = stubApi()
    await renderShelf()

    await userEvent.click(
      card('Star Fox').getByRole('button', { name: 'Favorite' }),
    )

    await waitFor(() =>
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({
        favorite: true,
      }),
    )
  })

  it('opens Wrap up from the card’s menu with the chosen outcome preselected', async () => {
    const mock = stubApi()
    await renderShelf()

    await userEvent.selectOptions(
      card('Star Fox').getByRole('combobox', { name: 'Status for Star Fox' }),
      'paused',
    )

    const dialog = await screen.findByRole('dialog', {
      name: 'Wrap up Star Fox',
    })
    expect(
      within(dialog).getByRole('button', {
        name: 'Paused, keeps the date, I’ll be back',
      }),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(writeCalls(mock)).toHaveLength(0)
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Mark paused' }),
    )
    await waitFor(() =>
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({
        status: 'paused',
        today: localToday(),
      }),
    )
  })

  it('opens Wrap up from the Now playing band', async () => {
    stubApi({
      items: [{ ...ITEMS[0], status: 'active', playthroughs: [] }, ITEMS[1]],
    })
    await renderShelf()
    await userEvent.click(
      screen.getByRole('button', { name: 'Wrap up: Star Fox' }),
    )
    expect(
      await screen.findByRole('dialog', { name: 'Wrap up Star Fox' }),
    ).toBeInTheDocument()
  })

  it('starts playing from the card through the status route', async () => {
    const mock = stubApi()
    await renderShelf()

    await userEvent.click(
      card('Star Fox').getByRole('button', {
        name: 'Start playing, dated today',
      }),
    )

    await waitFor(() => {
      const [path, options] = writeCalls(mock)[0]
      expect(String(path)).toMatch(/\/api\/items\/a\/status$/)
      expect(JSON.parse(options.body)).toEqual({
        status: 'active',
        today: localToday(),
      })
    })
  })

  it('publishes from the card', async () => {
    const mock = stubApi()
    await renderShelf()

    await userEvent.click(card('Star Fox').getByLabelText('Public: Star Fox'))

    await waitFor(() =>
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({
        is_public: true,
      }),
    )
  })

  it('pins a game as Up next from the card', async () => {
    const mock = stubApi()
    await renderShelf()

    await userEvent.click(
      card('Star Fox').getByRole('button', { name: 'Up next' }),
    )

    await waitFor(() => {
      const call = writeCalls(mock)[0]
      // Dated by the owner's day, so the run it opens is too.
      expect(String(call[0])).toMatch(
        /\/api\/items\/a\/pin\?today=\d{4}-\d{2}-\d{2}$/,
      )
      expect(call[1].method).toBe('POST')
    })
  })

  it('unpins Up next from the card', async () => {
    const mock = stubApi({
      items: [{ ...ITEMS[0], pinned_at: '2026-10-30T20:00:00Z' }, ITEMS[1]],
    })
    await renderShelf()

    await userEvent.click(
      card('Star Fox').getByRole('button', { name: 'Up next' }),
    )

    await waitFor(() => {
      const call = writeCalls(mock)[0]
      expect(String(call[0])).toMatch(/\/api\/items\/a\/pin$/)
      expect(call[1].method).toBe('DELETE')
    })
  })

  it('shows the server’s message when it refuses a pin', async () => {
    const refusal =
      'Up next is for games you own; this one is on the want list.'
    stubApi({
      onWrite: () => ({
        ok: false,
        status: 422,
        json: async () => ({ detail: refusal }),
      }),
    })
    await renderShelf()

    await userEvent.click(
      card('Star Fox').getByRole('button', { name: 'Up next' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(refusal)
  })

  it('reports a failed change and keeps showing the server’s state', async () => {
    stubApi({
      onWrite: () => ({ ok: false, status: 500, json: async () => ({}) }),
    })
    await renderShelf()

    await userEvent.click(
      card('Star Fox').getByRole('radio', { name: 'Rate 7 out of 10' }),
    )

    expect(await screen.findByText(/couldn’t update/i)).toBeInTheDocument()
    expect(
      card('Star Fox').getByRole('radio', { name: 'Rate 7 out of 10' }),
    ).toHaveAttribute('aria-checked', 'false')
  })

  it('reloads after a change so the card shows what the server saved', async () => {
    const mock = stubApi()
    await renderShelf()
    // Only the list read counts. Other panels on the page (the intake
    // sittings and kinds) also issue method-less GETs on their own schedule,
    // so counting every GET made this a race against those effects.
    const reads = () =>
      mock.mock.calls.filter(
        ([url, options]) =>
          !options?.method && String(url).endsWith('/api/items'),
      ).length

    const before = reads()
    await userEvent.click(
      card('Star Fox').getByRole('button', { name: 'Favorite' }),
    )

    await waitFor(() => expect(reads()).toBe(before + 1))
  })
})

describe('AdminCollection nudge', () => {
  const UNRATED = [
    ...ITEMS,
    ...[1, 2, 3].map((n) => ({
      ...ITEMS[0],
      id: `u${n}`,
      title: `Unrated ${n}`,
      status: 'finished',
      rating: null,
    })),
  ]

  it('asks for ratings while fewer than five items are rated or favourited', async () => {
    stubApi({ items: UNRATED })
    await renderShelf()

    expect(
      screen.getByText(
        '3 finished games have no rating. Rating them is what makes Play next work.',
      ),
    ).toBeInTheDocument()
  })

  it('is gone once five items are rated or favourited', async () => {
    const rated = [4, 5, 6, 7].map((n) => ({
      ...ITEMS[0],
      id: `r${n}`,
      title: `Rated ${n}`,
      rating: n,
    }))
    // Dune is rated; four more make five.
    stubApi({ items: [...UNRATED, ...rated] })
    await renderShelf()

    expect(screen.queryByText(/have no rating/)).not.toBeInTheDocument()
  })

  it('filters to the finished, unrated items from its chip', async () => {
    stubApi({ items: UNRATED })
    await renderShelf()

    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.collection.showThem }),
    )

    const titles = [
      ...document.querySelectorAll('.poster-grid .poster-title'),
    ].map((node) => node.textContent)
    expect(titles.sort()).toEqual(['Unrated 1', 'Unrated 2', 'Unrated 3'])
    expect(
      screen.getByRole('button', { name: /Finished, unrated/ }),
    ).toHaveAttribute('aria-pressed', 'true')
  })

  it('can be dismissed', async () => {
    stubApi({ items: UNRATED })
    await renderShelf()

    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.collection.dismiss }),
    )

    expect(screen.queryByText(/have no rating/)).not.toBeInTheDocument()
  })
})

describe('AdminCollection favourites cap', () => {
  const FULL = 'You already have 4 favorites. Remove one first.'

  /** Star Fox and Dune plus `count` favourited games. */
  function withFavourites(count) {
    return [
      ...ITEMS,
      ...Array.from({ length: count }, (_, n) => ({
        ...ITEMS[0],
        id: `f${n}`,
        title: `Favourite ${n}`,
        favorite: true,
        rating: 8,
      })),
    ]
  }

  it('refuses a fifth favourite without asking the server, and says why', async () => {
    const mock = stubApi({ items: withFavourites(4) })
    await renderShelf()

    const heart = card('Star Fox').getByRole('button', { name: 'Favorite' })
    expect(heart).toHaveAttribute('aria-disabled', 'true')

    await userEvent.click(heart)

    expect(await screen.findByRole('alert')).toHaveTextContent(FULL)
    expect(writeCalls(mock)).toHaveLength(0)
  })

  it('counts a favourite comic against the cap and names it', async () => {
    const mock = stubApi({
      items: [
        ...withFavourites(3),
        {
          ...ITEMS[0],
          id: 'c1',
          type: 'comic',
          title: 'Saga',
          favorite: true,
        },
      ],
    })
    await renderShelf()

    const heart = card('Star Fox').getByRole('button', { name: 'Favorite' })
    expect(heart).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(heart)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      `${FULL} “Saga” is a favorite outside Games.`,
    )
    expect(writeCalls(mock)).toHaveLength(0)
  })

  it('still unfavourites when four are set', async () => {
    const mock = stubApi({ items: withFavourites(4) })
    await renderShelf()

    await userEvent.click(
      card('Favourite 0').getByRole('button', { name: 'Favorite' }),
    )

    await waitFor(() =>
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({
        favorite: false,
      }),
    )
  })

  // The server is the authority: another tab may have filled the slots
  // since this page loaded.
  it('shows the server’s message when it refuses', async () => {
    stubApi({
      items: withFavourites(3),
      onWrite: () => ({
        ok: false,
        status: 409,
        json: async () => ({ detail: FULL }),
      }),
    })
    await renderShelf()

    await userEvent.click(
      card('Star Fox').getByRole('button', { name: 'Favorite' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(FULL)
  })

  it('keeps the generic message for other failures', async () => {
    stubApi({
      onWrite: () => ({ ok: false, status: 500, json: async () => ({}) }),
    })
    await renderShelf()

    await userEvent.click(
      card('Star Fox').getByRole('radio', { name: 'Rate 7 out of 10' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t update that item.',
    )
  })

  // Rows favourited before the cap are kept; the admin row shows all of
  // them so they can be trimmed, while the public row still shows four.
  it('shows every favourite in the admin row when there are more than four', async () => {
    stubApi({ items: withFavourites(6) })
    await renderShelf()

    const row = screen.getByRole('region', { name: 'Favorites' })
    expect(within(row).getAllByRole('link')).toHaveLength(6)
    expect(
      within(row).getByText(
        '6 favorites. The public page shows four; remove 2.',
      ),
    ).toBeInTheDocument()
    expect(row.querySelectorAll('.favourite-empty')).toHaveLength(0)
  })

  it('shows neither slots nor a note at exactly four', async () => {
    stubApi({ items: withFavourites(4) })
    await renderShelf()

    const row = screen.getByRole('region', { name: 'Favorites' })
    expect(within(row).getAllByRole('link')).toHaveLength(4)
    expect(row.querySelectorAll('.favourite-empty')).toHaveLength(0)
    expect(row.querySelector('.favourites-hint')).toBeNull()
  })
})

describe('AdminCollection create form', () => {
  beforeEach(() => {
    localStorage.setItem('shelf.admin.view', '"list"')
  })

  it('sends the platform as a number and the copy format', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.click(
      await screen.findByText(adminCopy.collection.addWithFullForm),
    )
    await userEvent.type(await screen.findByLabelText('Title'), 'Donkey Kong')
    await userEvent.selectOptions(
      screen.getByLabelText('Owned format'),
      'physical',
    )
    await userEvent.selectOptions(
      screen.getByLabelText('Platform'),
      'Nintendo 64',
    )
    await userEvent.selectOptions(
      screen.getByLabelText('Copy format'),
      'game_card',
    )
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))

    await waitFor(() => {
      const body = JSON.parse(writeCalls(mock)[0][1].body)
      expect(body.platform_id).toBe(4)
      expect(body.physical_format).toBe('game_card')
    })
  })

  it('sends null for a platform and format left unchosen', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.click(
      await screen.findByText(adminCopy.collection.addWithFullForm),
    )
    await userEvent.type(await screen.findByLabelText('Title'), 'Loose')
    await userEvent.selectOptions(
      screen.getByLabelText('Owned format'),
      'physical',
    )
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))

    await waitFor(() => {
      const body = JSON.parse(writeCalls(mock)[0][1].body)
      expect(body.platform_id ?? null).toBeNull()
      expect(body.physical_format ?? null).toBeNull()
    })
  })
})

describe('AdminCollection bulk set', () => {
  beforeEach(() => {
    localStorage.setItem('shelf.admin.view', '"list"')
  })

  it('applies a platform to the selected rows in one request', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.click(await screen.findByLabelText('Select Star Fox'))
    await userEvent.click(screen.getByLabelText('Select Dune'))
    expect(screen.getByText('2 selected')).toBeInTheDocument()

    await userEvent.selectOptions(
      screen.getByLabelText(adminCopy.collection.setPlatform),
      'Nintendo Switch 2',
    )
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.collection.apply }),
    )

    await waitFor(() => {
      const [url, options] = writeCalls(mock)[0]
      expect(String(url)).toContain('/api/items/bulk')
      expect(options.method).toBe('PATCH')
      expect(JSON.parse(options.body)).toEqual({
        ids: ['a', 'b'],
        changes: { platform_id: 508 },
      })
    })
  })

  it('selects every row from the header', async () => {
    stubApi()
    renderPage()

    await userEvent.click(
      await screen.findByLabelText(adminCopy.collection.selectAll),
    )

    expect(screen.getByText('2 selected')).toBeInTheDocument()
    expect(screen.getByLabelText('Select Dune')).toBeChecked()
  })

  it('applies nothing until a change is chosen', async () => {
    stubApi()
    renderPage()

    await userEvent.click(await screen.findByLabelText('Select Dune'))

    expect(
      screen.getByRole('button', { name: adminCopy.collection.apply }),
    ).toBeDisabled()
  })

  it('keeps the selection and says why when the server refuses', async () => {
    const detail =
      'Couldn’t update: Star Fox (The cart ID says Game-Key Card; clear the cart ID to record a different format.)'
    stubApi({
      onWrite: () => ({
        ok: false,
        status: 422,
        json: async () => ({ detail }),
      }),
    })
    renderPage()

    await userEvent.click(await screen.findByLabelText('Select Star Fox'))
    await userEvent.selectOptions(
      screen.getByLabelText(adminCopy.collection.setFormat),
      'game_card',
    )
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.collection.apply }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
    expect(screen.getByLabelText('Select Star Fox')).toBeChecked()
  })

  it('shows each row’s platform', async () => {
    stubApi({
      items: [{ ...ITEMS[0], platform: 'Nintendo 64' }, ITEMS[1]],
    })
    renderPage()

    await screen.findByText('Star Fox')
    // Scoped to the table: the create form's platform select also offers it.
    expect(
      within(document.querySelector('.item-table')).getByText('Nintendo 64'),
    ).toBeInTheDocument()
  })
})

describe('AdminCollection metadata refresh', () => {
  it('refreshes the games and reports the counts', async () => {
    const mock = stubApi({
      onWrite: (url) =>
        url.includes('refresh-metadata/bulk')
          ? {
              ok: true,
              status: 200,
              json: async () => ({ updated: 60, skipped: 3, failed: 0 }),
            }
          : null,
    })
    renderShelf()
    await waitFor(() =>
      expect(document.querySelector('.poster-grid')).not.toBeNull(),
    )

    await userEvent.click(
      screen.getByRole('button', { name: 'Refresh game metadata' }),
    )

    expect(
      await screen.findByText('Updated 60 · skipped 3 · failed 0'),
    ).toBeInTheDocument()
    const [url, options] = writeCalls(mock)[0]
    expect(String(url)).toContain('/api/items/refresh-metadata/bulk?type=game')
    expect(options.method).toBe('POST')
  })

  it('offers the game refresh only: comics have theirs on their page', async () => {
    stubApi()
    renderShelf()
    await waitFor(() =>
      expect(document.querySelector('.poster-grid')).not.toBeNull(),
    )

    expect(
      screen.queryByRole('button', { name: adminCopy.comics.refreshMetadata }),
    ).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Refresh movie metadata' }),
    ).toBeNull()
  })
})

describe('AdminCollection is the Games twin', () => {
  const comic = { ...ITEMS[0], id: 'c', type: 'comic', title: 'Saga' }

  it('lists games only, and offers no Type chips', async () => {
    stubApi({ items: [...ITEMS, comic] })
    renderShelf()
    await waitFor(() =>
      expect(document.querySelector('.poster-grid')).not.toBeNull(),
    )

    const titles = [
      ...document.querySelectorAll('.poster-grid .poster-title'),
    ].map((node) => node.textContent)
    expect(titles.sort()).toEqual(['Dune', 'Star Fox'])
    expect(screen.getByText('2 games')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Comics/ })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Type' })).toBeNull()
  })

  it('publishes and hides its own games only, never a comic', async () => {
    const mock = stubApi({ items: [...ITEMS, comic] })
    renderShelf()
    await userEvent.click(
      await screen.findByRole('button', { name: /publish all 2/i }),
    )
    await userEvent.click(screen.getByRole('button', { name: /yes, publish/i }))
    await waitFor(() =>
      expect(JSON.parse(writeCalls(mock)[0][1].body).ids).toEqual(['a', 'b']),
    )
  })

  it('labels its filter rows, and can show the private games', async () => {
    stubApi()
    renderShelf()
    await waitFor(() =>
      expect(document.querySelector('.poster-grid')).not.toBeNull(),
    )

    expect(screen.getByRole('group', { name: 'Status' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Private/ }))
    const titles = [
      ...document.querySelectorAll('.poster-grid .poster-title'),
    ].map((node) => node.textContent)
    expect(titles).toEqual(['Star Fox'])
  })

  it('searches its games', async () => {
    stubApi()
    renderShelf()
    await userEvent.type(
      await screen.findByRole('searchbox', { name: 'Search games' }),
      'dune',
    )
    const titles = [
      ...document.querySelectorAll('.poster-grid .poster-title'),
    ].map((node) => node.textContent)
    expect(titles).toEqual(['Dune'])
  })

  it('links to the public Games page and to Add', async () => {
    stubApi()
    renderShelf()
    expect(
      await screen.findByRole('link', { name: /View \/shelf\/games/ }),
    ).toHaveAttribute('href', '/shelf/games')
    expect(
      screen.getByRole('link', { name: adminCopy.collection.addGames }),
    ).toHaveAttribute('href', '/admin/collection/add')
  })
})

describe('AdminCollection shelf platforms', () => {
  it('filters the shelf by platform', async () => {
    stubApi({
      items: [
        { ...ITEMS[0], platform: 'Nintendo Switch 2' },
        { ...ITEMS[1], platform: 'Nintendo 64' },
      ],
    })
    await renderShelf()

    const chips = screen.getByRole('group', { name: 'Platform' })
    await userEvent.click(within(chips).getByRole('button', { name: /64/ }))

    const titles = [...document.querySelectorAll('.poster-grid .poster-title')]
    expect(titles.map((node) => node.textContent)).toEqual(['Dune'])
  })
})

describe('AdminCollection delete, bulk delete and redo', () => {
  function Where() {
    return <p data-testid="where">{useLocation().pathname}</p>
  }

  function renderWithLocation() {
    return renderWithAdminClient(
      <MemoryRouter>
        <AdminCollection />
        <Where />
      </MemoryRouter>,
    )
  }

  it('deletes from a Shelf-view card after a confirm that says what goes', async () => {
    const mock = stubApi()
    renderPage()

    const card = (await screen.findByText('Star Fox')).closest('.poster-card')
    await userEvent.click(
      within(card).getByRole('button', { name: 'Delete Star Fox' }),
    )
    expect(
      await screen.findByText('“Star Fox” goes with 2 playthroughs.'),
    ).toBeInTheDocument()
    expect(writeCalls(mock)).toHaveLength(0)
    await userEvent.click(
      within(card).getByRole('button', { name: 'Delete Star Fox for good' }),
    )

    await waitFor(() => {
      const [url, options] = writeCalls(mock)[0]
      expect(String(url)).toMatch(/\/api\/items\/a$/)
      expect(options.method).toBe('DELETE')
    })
    expect(await screen.findByText('Deleted “Star Fox”.')).toBeInTheDocument()
  })

  it('deletes several selected rows in one request and clears the selection', async () => {
    localStorage.setItem('shelf.admin.view', '"list"')
    const mock = stubApi({
      onWrite: (url) =>
        url.endsWith('/bulk-delete')
          ? { ok: true, status: 200, json: async () => ({ deleted: 2 }) }
          : null,
    })
    renderPage()

    await userEvent.click(
      await screen.findByLabelText(adminCopy.collection.selectAll),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete 2 items' }),
    )
    expect(
      await screen.findByText('“Star Fox” and “Dune” go with 2 playthroughs.'),
    ).toBeInTheDocument()
    expect(writeCalls(mock)).toHaveLength(0)
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete 2 items for good' }),
    )

    await waitFor(() => {
      const [url, options] = writeCalls(mock)[0]
      expect(String(url)).toContain('/api/items/bulk-delete')
      expect(options.method).toBe('POST')
      expect(JSON.parse(options.body)).toEqual({ ids: ['a', 'b'] })
    })
    expect(await screen.findByText('Deleted 2 items.')).toBeInTheDocument()
    expect(screen.queryByText('2 selected')).not.toBeInTheDocument()
  })

  it('disarms the bulk confirm when the selection changes, and deletes only what it named', async () => {
    localStorage.setItem('shelf.admin.view', '"list"')
    const items = [
      ...ITEMS,
      {
        ...ITEMS[0],
        id: 'c',
        title: 'Metroid',
        created_at: '2026-03-01T00:00:00Z',
      },
    ]
    const mock = stubApi({
      items,
      onWrite: (url) =>
        url.endsWith('/bulk-delete')
          ? { ok: true, status: 200, json: async () => ({ deleted: 2 }) }
          : null,
    })
    renderPage()

    await userEvent.click(await screen.findByLabelText('Select Star Fox'))
    await userEvent.click(screen.getByLabelText('Select Dune'))
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete 2 items' }),
    )
    await screen.findByText(/go with 2 playthroughs/)

    await userEvent.click(screen.getByLabelText('Select Metroid'))

    // The armed question named two rows; with three selected it is asked again.
    expect(
      screen.queryByRole('button', { name: /for good/ }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Delete 3 items' }),
    ).toBeInTheDocument()
    expect(writeCalls(mock)).toHaveLength(0)
  })

  it('keeps the selection when a bulk delete is refused', async () => {
    localStorage.setItem('shelf.admin.view', '"list"')
    stubApi({
      onWrite: (url) =>
        url.endsWith('/bulk-delete')
          ? {
              ok: false,
              status: 404,
              json: async () => ({ detail: 'No such item: x' }),
            }
          : null,
    })
    renderPage()

    await userEvent.click(await screen.findByLabelText('Select Star Fox'))
    await userEvent.click(screen.getByRole('button', { name: 'Delete 1 item' }))
    await screen.findByText(/goes with 2 playthroughs/)
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete 1 item for good' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('No such item')
    expect(screen.getByLabelText('Select Star Fox')).toBeChecked()
  })

  it('redoes a List row and goes to the sitting it came back in', async () => {
    localStorage.setItem('shelf.admin.view', '"list"')
    const mock = stubApi({
      onWrite: (url) =>
        url.endsWith('/redo')
          ? {
              ok: true,
              status: 200,
              json: async () => ({ sitting_id: 's1', entry_id: 'e1' }),
            }
          : null,
    })
    renderWithLocation()

    await userEvent.click(
      await screen.findByRole('button', { name: 'Redo Star Fox' }),
    )
    expect(
      await screen.findByText(/comes back as an entry in Add to match again/),
    ).toBeInTheDocument()
    expect(writeCalls(mock)).toHaveLength(0)
    await userEvent.click(
      screen.getByRole('button', { name: 'Yes, redo, Star Fox' }),
    )

    await waitFor(() => {
      expect(String(writeCalls(mock)[0][0])).toMatch(/\/api\/items\/a\/redo$/)
      expect(screen.getByTestId('where')).toHaveTextContent(
        '/admin/collection/add/s1',
      )
    })
  })
})

describe('AdminCollection tags', () => {
  const styled = (n, fields, ...tags) => ({
    ...ITEMS[0],
    id: `t${n}`,
    title: `Game ${n}`,
    owned_format: 'physical',
    tags,
    ...fields,
  })
  const style = (tag) => ({ group: 'play_style', tag })
  const setting = (tag) => ({ group: 'setting', tag })
  const gridTitles = () =>
    [...document.querySelectorAll('.poster-grid .poster-title')].map(
      (node) => node.textContent,
    )

  // Ten games: shooter on four, RPG on three, puzzle on one; sci-fi on three.
  const SHELF = [
    styled(1, {}, style('shooter'), setting('sci-fi')),
    styled(2, {}, style('shooter'), setting('sci-fi')),
    styled(3, { is_public: true }, style('shooter'), setting('horror')),
    styled(4, {}, style('shooter')),
    styled(5, {}, style('rpg'), setting('fantasy')),
    styled(6, {}, style('rpg'), setting('sci-fi')),
    styled(7, {}, style('rpg')),
    styled(8, {}, style('puzzle')),
    styled(9, {}),
    styled(10, {}),
  ]

  it('filters by labelled Play style and Setting groups, counting private rows', async () => {
    stubApi({ items: SHELF })
    await renderShelf()

    for (const name of ['Play style', 'Setting']) {
      expect(screen.getByRole('group', { name })).toBeInTheDocument()
    }
    expect(screen.queryByRole('group', { name: 'Tone' })).toBeNull()
    const style = screen.getByRole('group', { name: 'Play style' })
    expect(
      within(style).getByRole('button', { name: 'Shooter 4' }),
    ).toBeInTheDocument()

    await userEvent.click(
      within(style).getByRole('button', { name: /Shooter/ }),
    )
    expect(gridTitles()).toHaveLength(4)
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Setting' })).getByRole(
        'button',
        { name: /Sci-fi/ },
      ),
    )
    expect(gridTitles().sort()).toEqual(['Game 1', 'Game 2'])
  })

  it('draws no chip that matches more than half the games shown, but keeps a pressed one', async () => {
    const wide = [
      ...SHELF,
      ...[11, 12, 13, 14, 15, 16].map((n) => styled(n, {}, style('shooter'))),
    ]
    stubApi({ items: wide })
    await renderShelf()
    const group = screen.getByRole('group', { name: 'Play style' })
    expect(within(group).queryByRole('button', { name: /Shooter/ })).toBeNull()
  })

  it('keeps a pressed chip after the rest of the shelf shifts its share', async () => {
    stubApi({ items: SHELF })
    await renderShelf()
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Play style' })).getByRole(
        'button',
        { name: /RPG/ },
      ),
    )
    expect(
      within(screen.getByRole('group', { name: 'Play style' })).getByRole(
        'button',
        { name: /RPG/ },
      ),
    ).toHaveAttribute('aria-pressed', 'true')
  })

  it('clears the tag filters with Clear filters', async () => {
    stubApi({ items: SHELF })
    await renderShelf()
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Play style' })).getByRole(
        'button',
        { name: /Puzzle/ },
      ),
    )
    expect(gridTitles()).toEqual(['Game 8'])
    await userEvent.click(screen.getByRole('button', { name: /Clear filters/ }))
    expect(gridTitles()).toHaveLength(10)
  })
})

describe('AdminCollection add form feedback (#489)', () => {
  const created = (id) => (url, options) =>
    String(url).endsWith('/api/items') && options.method === 'POST'
      ? { ok: true, status: 201, json: async () => ({ id }) }
      : null

  async function openForm() {
    await userEvent.click(
      await screen.findByText(adminCopy.collection.addWithFullForm),
    )
  }

  it('draws a visible label for every field, not only placeholders', async () => {
    stubApi()
    renderPage()
    await openForm()
    for (const text of [
      'Type',
      'Title',
      'Year',
      'Status',
      'Owned format',
      'Platform',
      'Copy format',
      'Rating',
    ]) {
      const label = within(document.querySelector('.item-form')).getByLabelText(
        text,
      ).labels[0]
      expect(label.tagName).toBe('LABEL')
      expect(label).toBeVisible()
      expect(label).toHaveTextContent(text)
    }
  })

  it('marks Title and Owned format as required in words', async () => {
    stubApi()
    renderPage()
    await openForm()
    const required = screen.getAllByText(adminCopy.collection.required)
    expect(required).toHaveLength(2)
    expect(screen.getByLabelText('Owned format')).toBeRequired()
  })

  it('says what is missing inline instead of a browser tooltip, and sends nothing', async () => {
    const mock = stubApi()
    renderPage()
    await openForm()
    await userEvent.type(screen.getByLabelText('Title'), 'Metroid')
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(adminCopy.collection.chooseFormat)
    const format = screen.getByLabelText('Owned format')
    expect(format).toHaveAttribute('aria-invalid', 'true')
    expect(format).toHaveFocus()
    expect(writeCalls(mock)).toHaveLength(0)

    await userEvent.selectOptions(format, 'physical')
    expect(screen.queryByText(adminCopy.collection.chooseFormat)).toBeNull()
  })

  it('asks for a title inline too', async () => {
    const mock = stubApi()
    renderPage()
    await openForm()
    await userEvent.selectOptions(screen.getByLabelText('Owned format'), 'none')
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      adminCopy.collection.titleRequired,
    )
    expect(screen.getByLabelText('Title')).toHaveFocus()
    expect(writeCalls(mock)).toHaveLength(0)
  })

  it('confirms an add with a link to the new item and clears the form', async () => {
    stubApi({ onWrite: created('new-1') })
    renderPage()
    await openForm()
    await userEvent.type(screen.getByLabelText('Title'), 'Metroid')
    await userEvent.selectOptions(
      screen.getByLabelText('Owned format'),
      'physical',
    )
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))

    const line = await screen.findByText(/Saved “Metroid”/)
    expect(line).toHaveAttribute('role', 'status')
    expect(
      within(line).getByRole('link', { name: adminCopy.collection.openItem }),
    ).toHaveAttribute('href', '/admin/collection/new-1')
    expect(screen.getByLabelText('Title')).toHaveValue('')
    expect(screen.getByLabelText('Owned format')).toHaveValue('')
  })

  it('has the rows a layout shows follow an add (#1080)', async () => {
    const rows = [...ITEMS]
    stubApi({
      items: rows,
      onWrite: (url, options) => {
        if (!String(url).endsWith('/api/items') || options.method !== 'POST')
          return null
        rows.push({ ...ITEMS[0], id: 'new-1', title: 'Metroid' })
        return { ok: true, status: 201, json: async () => ({ id: 'new-1' }) }
      },
    })
    renderWithAdminClient(
      <MemoryRouter initialEntries={['/admin/shelf/games']}>
        <Routes>
          <Route
            element={
              <CountsProbe
                queryKey={ADMIN_KEYS.items}
                pick={(body) => body.length}
                label="Rows"
              />
            }
          >
            <Route path="/admin/shelf/games" element={<AdminCollection />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    await waitFor(() =>
      expect(screen.getByLabelText('Rows')).toHaveTextContent(
        String(ITEMS.length),
      ),
    )
    await openForm()
    await userEvent.type(screen.getByLabelText('Title'), 'Metroid')
    await userEvent.selectOptions(
      screen.getByLabelText('Owned format'),
      'physical',
    )
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))
    await screen.findByText(/Saved “Metroid”/)
    await waitFor(() =>
      expect(screen.getByLabelText('Rows')).toHaveTextContent(
        String(ITEMS.length + 1),
      ),
    )
  })
})

// The design-system look (#532, slice b): numbered record cards, the shared
// primitives for the header and nudge controls, and the Input for search.
describe('AdminCollection look (#532 b)', () => {
  const RING = 'focus-visible:outline-solid'
  const PHONE_TARGET = 'tap-phone'

  it('draws each game as a record card numbered over the whole shelf', async () => {
    stubApi()
    await renderShelf()
    // Oldest first over every row, private included: Star Fox is No. 001.
    const strips = (title) => card(title).getByText(/^No\. \d{3}$/).textContent
    expect(strips('Star Fox')).toBe('No. 001')
    expect(strips('Dune')).toBe('No. 002')
    const fox = document.querySelector('.poster-card')
    expect(fox.querySelector('[data-strip]')).not.toBeNull()
  })

  it('keeps the owner controls beside the card link, never inside it', async () => {
    stubApi()
    await renderShelf()
    const fox = screen
      .getByText('Star Fox', { selector: '.poster-grid .poster-title' })
      .closest('.poster-card')
    const link = fox.querySelector('a.poster-link')
    expect(link.querySelector('button, select, input')).toBeNull()
    expect(
      within(fox).getByRole('group', { name: 'Actions for Star Fox' }),
    ).toBeInTheDocument()
    expect(within(fox).getByText('Private')).toBeInTheDocument()
  })

  it('draws the header actions as buttons with a ring and a phone target', async () => {
    stubApi()
    await renderShelf()
    const header = screen.getByRole('heading', { level: 1 }).parentElement
      .parentElement
    const controls = [
      within(header).getByRole('link', { name: adminCopy.collection.addGames }),
      within(header).getByRole('button', {
        name: adminCopy.collection.hideAll,
      }),
      within(header).getByRole('button', { name: 'Refresh game metadata' }),
      within(header).getByRole('button', { name: 'Publish all 2' }),
    ]
    for (const control of controls) {
      expect(control.className, control.outerHTML).toContain(RING)
      expect(control.className, control.outerHTML).toContain(PHONE_TARGET)
      expect(control).not.toHaveClass('btn')
    }
  })

  it('groups the bulk actions apart from the primary links (#495)', async () => {
    stubApi()
    await renderShelf()
    const bulk = screen.getByRole('group', {
      name: adminCopy.collection.bulkActions,
    })
    expect(
      within(bulk)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Publish all 2', 'Hide all', 'Refresh game metadata'])
    expect(within(bulk).queryByRole('link')).toBeNull()
    expect(within(bulk).queryByRole('button', { name: 'Shelf' })).toBeNull()
    expect(
      within(bulk).queryByRole('link', {
        name: adminCopy.collection.addGames,
      }),
    ).toBeNull()
  })

  it('marks the pressed view with a fill and weight, not colour alone', async () => {
    stubApi()
    await renderShelf()
    const shelf = screen.getByRole('button', { name: 'Shelf' })
    expect(shelf).toHaveAttribute('aria-pressed', 'true')
    expect(shelf.className).toContain('aria-pressed:bg-foreground')
    expect(shelf.className).toContain('aria-pressed:font-semibold')
    expect(shelf.className).toContain(PHONE_TARGET)
  })

  it('searches with the shared Input', async () => {
    stubApi()
    await renderShelf()
    const search = screen.getByRole('searchbox', { name: spine.games.search })
    expect(search).toHaveAttribute('data-slot', 'input')
  })

  it('labels the filter rows like the public shelf', async () => {
    stubApi()
    await renderShelf()
    expect(document.querySelector('.chip-rows-labelled')).not.toBeNull()
    expect(screen.getAllByText('Sort').length).toBeGreaterThan(0)
  })

  it('draws the nudge buttons from the primitives', async () => {
    stubApi({
      items: [
        ...ITEMS,
        ...[1, 2, 3].map((n) => ({
          ...ITEMS[0],
          id: `u${n}`,
          title: `Unrated ${n}`,
          status: 'finished',
          rating: null,
        })),
      ],
    })
    await renderShelf()
    const show = screen.getByRole('button', {
      name: adminCopy.collection.showThem,
    })
    const dismiss = screen.getByRole('button', {
      name: adminCopy.collection.dismiss,
    })
    for (const control of [show, dismiss]) {
      expect(control.className).toContain(RING)
      expect(control.className).toContain(PHONE_TARGET)
      expect(control).not.toHaveClass('chip')
      expect(control).not.toHaveClass('link-button')
    }
  })

  it('arms Publish all in a neutral style and Delete in the destructive one', async () => {
    stubApi()
    await renderShelf()
    await userEvent.click(screen.getByRole('button', { name: 'Publish all 2' }))
    const yes = await screen.findByRole('button', { name: /Yes, publish/ })
    expect(yes.className).not.toMatch(/(^| )text-destructive/)
    await userEvent.click(screen.getByRole('button', { name: /^Keep / }))
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete Star Fox' }),
    )
    const sure = await screen.findByRole('button', { name: /for good/ })
    expect(sure.className).toMatch(/(^| )text-destructive/)
  })

  it('makes the Public checkbox label a 24px target', async () => {
    stubApi()
    await renderShelf()
    const box = screen.getByRole('checkbox', { name: 'Public: Star Fox' })
    expect(box.closest('label').className).toContain('min-h-6')
  })
})

// Busy flags outlast the reload after a write (#955).
describe('AdminCollection busy flags (#955)', () => {
  /** An API whose second and later reads of the list wait on `release()`. */
  function slowReloads() {
    const gate = { release: null, reads: 0 }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, options = {}) => {
        const method = options.method ?? 'GET'
        const ok = (body) => ({ ok: true, status: 200, json: async () => body })
        if (method === 'GET' && String(url).endsWith('/api/items')) {
          gate.reads += 1
          if (gate.reads > 1)
            await new Promise((resolve) => {
              gate.release = resolve
            })
          return ok(ITEMS)
        }
        return ok({ updated: 1, skipped: 0, failed: 0 })
      }),
    )
    return gate
  }

  it('keeps Refresh game metadata disabled until the reload lands', async () => {
    const gate = slowReloads()
    await renderShelf()
    const refresh = screen.getByRole('button', {
      name: 'Refresh game metadata',
    })
    await userEvent.click(refresh)
    await waitFor(() => expect(gate.release).toBeTypeOf('function'))
    expect(
      screen.getByRole('button', { name: adminCopy.comics.refreshing }),
    ).toBeDisabled()
    gate.release()
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Refresh game metadata' }),
      ).toBeEnabled(),
    )
  })

  it('keeps Hide all disabled until the reload lands', async () => {
    const gate = slowReloads()
    await renderShelf()
    const hide = screen.getByRole('button', {
      name: adminCopy.collection.hideAll,
    })
    await userEvent.click(hide)
    await waitFor(() => expect(gate.release).toBeTypeOf('function'))
    expect(hide).toBeDisabled()
    gate.release()
    await waitFor(() => expect(hide).toBeEnabled())
  })
})

describe('AdminCollection reads the shelf through the shared cache (#1082)', () => {
  const ok = (body = {}) => ({ ok: true, status: 200, json: async () => body })

  const itemReads = (mock) =>
    mock.mock.calls.filter(
      ([url, options]) =>
        (options?.method ?? 'GET') === 'GET' &&
        String(url).endsWith('/api/items'),
    )

  /** Holds the first answer to a write until the test releases it. */
  function holdWrite(mock, fragment) {
    const original = mock.getMockImplementation()
    let release
    const held = new Promise((resolve) => {
      release = resolve
    })
    mock.mockImplementation(async (url, options = {}) => {
      if (options.method && String(url).includes(fragment)) await held
      return original(url, options)
    })
    return release
  }

  const onWrite = (url) =>
    url.endsWith('/redo')
      ? ok({ sitting_id: 's1', entry_id: 'e1' })
      : url.endsWith('/bulk-delete')
        ? ok({ deleted: 2 })
        : url.includes('refresh-metadata/bulk')
          ? ok({ updated: 1, skipped: 0, failed: 0 })
          : url.endsWith('/api/items')
            ? ok({ id: 'new-1' })
            : null

  /** Renders the shelf view, runs `act`, and waits for one more items read. */
  async function rereadsAfter(act, { list = false } = {}) {
    if (list) localStorage.setItem('shelf.admin.view', '"list"')
    const mock = stubApi({ onWrite })
    if (list) {
      renderPage()
      await screen.findByLabelText('Select Star Fox')
    } else await renderShelf()
    expect(itemReads(mock)).toHaveLength(1)
    await act()
    await waitFor(() => expect(itemReads(mock)).toHaveLength(2))
  }

  it('re-reads items after a new game is added from the form', async () => {
    await rereadsAfter(async () => {
      await userEvent.click(
        screen.getByText(adminCopy.collection.addWithFullForm),
      )
      await userEvent.type(screen.getByLabelText('Title'), 'Metroid')
      await userEvent.selectOptions(
        screen.getByLabelText('Owned format'),
        'physical',
      )
      await userEvent.click(screen.getByRole('button', { name: /^add$/i }))
    })
  })

  it('re-reads items after a rating (patchItem)', async () => {
    await rereadsAfter(() =>
      userEvent.click(
        card('Star Fox').getByRole('radio', { name: 'Rate 7 out of 10' }),
      ),
    )
  })

  it('re-reads items after a visibility change', async () => {
    await rereadsAfter(() =>
      userEvent.click(card('Star Fox').getByLabelText('Public: Star Fox')),
    )
  })

  it('re-reads items after a pin', async () => {
    await rereadsAfter(() =>
      userEvent.click(
        card('Star Fox').getByRole('button', { name: 'Up next' }),
      ),
    )
  })

  it('re-reads items after a status change', async () => {
    await rereadsAfter(() =>
      userEvent.click(
        card('Star Fox').getByRole('button', {
          name: 'Start playing, dated today',
        }),
      ),
    )
  })

  it('re-reads items after the Wrap up sheet saves', async () => {
    await rereadsAfter(
      async () => {
        await userEvent.selectOptions(
          screen.getByLabelText('Status for Star Fox'),
          'finished',
        )
        const dialog = await screen.findByRole('dialog', {
          name: 'Wrap up Star Fox',
        })
        await userEvent.click(
          within(dialog).getByRole('button', { name: 'Skip extras' }),
        )
      },
      { list: true },
    )
  })

  it('re-reads items after Hide all', async () => {
    await rereadsAfter(() =>
      userEvent.click(
        screen.getByRole('button', { name: adminCopy.collection.hideAll }),
      ),
    )
  })

  it('re-reads items after a bulk platform set', async () => {
    await rereadsAfter(
      async () => {
        await userEvent.click(screen.getByLabelText('Select Star Fox'))
        await userEvent.selectOptions(
          screen.getByLabelText(adminCopy.collection.setPlatform),
          'Nintendo Switch 2',
        )
        await userEvent.click(
          screen.getByRole('button', { name: adminCopy.collection.apply }),
        )
      },
      { list: true },
    )
  })

  it('re-reads items after the bulk metadata refresh', async () => {
    await rereadsAfter(() =>
      userEvent.click(
        screen.getByRole('button', { name: 'Refresh game metadata' }),
      ),
    )
  })

  it('re-reads items after a delete', async () => {
    await rereadsAfter(async () => {
      await userEvent.click(
        card('Star Fox').getByRole('button', { name: 'Delete Star Fox' }),
      )
      await userEvent.click(
        await screen.findByRole('button', { name: 'Delete Star Fox for good' }),
      )
    })
  })

  it('re-reads items after a bulk delete', async () => {
    await rereadsAfter(
      async () => {
        await userEvent.click(
          screen.getByLabelText(adminCopy.collection.selectAll),
        )
        await userEvent.click(
          screen.getByRole('button', { name: 'Delete 2 items' }),
        )
        await userEvent.click(
          await screen.findByRole('button', {
            name: 'Delete 2 items for good',
          }),
        )
      },
      { list: true },
    )
  })

  it('re-reads items after a redo', async () => {
    await rereadsAfter(
      async () => {
        await userEvent.click(
          screen.getByRole('button', { name: 'Redo Star Fox' }),
        )
        await userEvent.click(
          await screen.findByRole('button', { name: 'Yes, redo, Star Fox' }),
        )
      },
      { list: true },
    )
  })

  it('keeps saving on until the shelf has been read again', async () => {
    const mock = stubApi({ onWrite })
    renderPage()
    await screen.findByText(adminCopy.collection.addWithFullForm)
    const original = mock.getMockImplementation()
    let release
    let hold = false
    mock.mockImplementation(async (url, options = {}) => {
      if (
        hold &&
        (options.method ?? 'GET') === 'GET' &&
        String(url).endsWith('/api/items')
      )
        await new Promise((resolve) => {
          release = resolve
        })
      return original(url, options)
    })
    await userEvent.click(
      screen.getByText(adminCopy.collection.addWithFullForm),
    )
    await userEvent.type(screen.getByLabelText('Title'), 'Metroid')
    await userEvent.selectOptions(
      screen.getByLabelText('Owned format'),
      'physical',
    )
    hold = true
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))
    await waitFor(() => expect(release).toBeTypeOf('function'))
    // The POST has answered and the re-read is pending: still saving.
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
    release()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^add$/i })).toBeEnabled(),
    )
  })

  it('still invalidates the shelf when a redo ends after the page is gone', async () => {
    localStorage.setItem('shelf.admin.view', '"list"')
    const mock = stubApi({ onWrite })
    const release = holdWrite(mock, '/redo')
    const { unmount, client } = renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Redo Star Fox' }),
    )
    await userEvent.click(
      await screen.findByRole('button', { name: 'Yes, redo, Star Fox' }),
    )
    unmount()
    expect(client.getQueryState(ADMIN_KEYS.items).isInvalidated).toBe(false)
    release()
    await waitFor(() =>
      expect(client.getQueryState(ADMIN_KEYS.items).isInvalidated).toBe(true),
    )
  })

  it('still invalidates the shelf when a delete ends after the page is gone', async () => {
    const mock = stubApi({ onWrite })
    const release = holdWrite(mock, '/api/items/a')
    const { unmount, client } = renderPage()
    await screen.findByText('Star Fox')
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Delete Star Fox' })[0],
    )
    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete Star Fox for good' }),
    )
    unmount()
    expect(client.getQueryState(ADMIN_KEYS.items).isInvalidated).toBe(false)
    release()
    await waitFor(() =>
      expect(client.getQueryState(ADMIN_KEYS.items).isInvalidated).toBe(true),
    )
  })

  it('still invalidates the shelf when a bulk refresh ends after the page is gone', async () => {
    const mock = stubApi({ onWrite })
    const release = holdWrite(mock, 'refresh-metadata/bulk')
    const { unmount, client } = renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Refresh game metadata' }),
    )
    unmount()
    expect(client.getQueryState(ADMIN_KEYS.items).isInvalidated).toBe(false)
    release()
    await waitFor(() =>
      expect(client.getQueryState(ADMIN_KEYS.items).isInvalidated).toBe(true),
    )
    expect(itemReads(mock)).toHaveLength(1)
  })

  it('says the session ended on a 401 read', async () => {
    stubApi({ itemsStatus: 401 })
    renderPage()
    expect(
      await screen.findByText(adminCopy.collection.notSignedIn, {
        exact: false,
      }),
    ).toBeInTheDocument()
  })
})

describe('AdminCollection after a lost reply (#1082)', () => {
  const offline = () => {
    throw new Error('offline')
  }

  it('a lost visibility reply still reads the items again', async () => {
    stubApi({ onWrite: (url) => url.includes('/visibility') && offline() })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      await screen.findByRole('button', { name: /hide all/i }),
    )
    await screen.findByRole('alert')
    expect(watch.times()).toBe(1)
  })

  it('a lost bulk set reply still reads the items again', async () => {
    localStorage.setItem('shelf.admin.view', '"list"')
    stubApi({ onWrite: (url) => url.includes('/api/items/bulk') && offline() })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.click(await screen.findByLabelText('Select Star Fox'))
    await userEvent.selectOptions(
      screen.getByLabelText(adminCopy.collection.setPlatform),
      'Nintendo Switch 2',
    )
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.collection.apply }),
    )
    await screen.findByRole('alert')
    expect(watch.times()).toBe(1)
  })

  it('a lost metadata refresh reply still reads the items again', async () => {
    stubApi({
      onWrite: (url) => url.includes('refresh-metadata/bulk') && offline(),
    })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      await screen.findByRole('button', { name: 'Refresh game metadata' }),
    )
    await screen.findByRole('alert')
    expect(watch.times()).toBe(1)
  })
})
