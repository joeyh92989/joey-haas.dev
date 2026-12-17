import '@testing-library/jest-dom'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AdminItem from './AdminItem.jsx'
import { adminCopy } from '../content/adminCopy.js'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import { watchItemsInvalidation } from '../testing/watchItemsInvalidation.js'

const ITEM = {
  id: 'abc',
  type: 'game',
  title: 'Star Fox',
  status: 'backlog',
  rating: null,
  notes: null,
  is_public: false,
  year: 1993,
  creator: 'Nintendo EAD',
  cover_url: 'https://images.igdb.com/old.jpg',
  external_source: 'igdb',
  external_id: '111',
  favorite: false,
  started_at: null,
  finished_at: null,
  times_completed: 0,
  owned_format: 'physical',
  source_metadata: {},
}

/** What the picker's search proxy returns when re-linking. */
const CANDIDATE = {
  external_source: 'igdb',
  external_id: '222',
  title: 'Star Fox',
  year: 2026,
  thumbnail_url: 'https://images.igdb.com/new.jpg',
}

function stubApi({ item = ITEM, status = 200, onWrite } = {}) {
  const mock = vi.fn(async (url, options = {}) => {
    const method = options.method ?? 'GET'
    if (method === 'GET' && String(url).includes('search-metadata')) {
      return { ok: true, status: 200, json: async () => [CANDIDATE] }
    }
    if (method === 'GET') {
      return {
        ok: status === 200,
        status,
        json: async () => item,
      }
    }
    if (String(url).endsWith('/api/items/delete-preview')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: 1,
          playthroughs: 1,
          play_sessions: 6,
          comic_issues: 0,
          pick_events: 0,
          titles: [item.title],
        }),
      }
    }
    const failure = onWrite?.(String(url), options)
    if (failure) return failure
    return {
      ok: true,
      status: 200,
      json: async () => ({ ...item, ...JSON.parse(options.body ?? '{}') }),
    }
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

function renderPage() {
  return renderWithAdminClient(
    <MemoryRouter initialEntries={['/admin/collection/abc']}>
      <Routes>
        <Route path="/admin/collection/:id" element={<AdminItem />} />
        <Route path="/admin/shelf/games" element={<p>collection list</p>} />
      </Routes>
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

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('AdminItem', () => {
  it('renders the item with its fields populated', async () => {
    stubApi()
    renderPage()

    expect(await screen.findByDisplayValue('Star Fox')).toBeInTheDocument()
    expect(screen.getByLabelText('Year')).toHaveValue(1993)
    expect(screen.getByLabelText('Format')).toHaveValue('physical')
  })

  it('links a public item to its public page, and a private one to none (#490)', async () => {
    stubApi({ item: { ...ITEM, is_public: true } })
    renderPage()
    expect(
      await screen.findByRole('link', { name: 'View public page' }),
    ).toHaveAttribute('href', '/shelf/abc/')
  })

  it('links a public item by its slug when it has one (#647)', async () => {
    stubApi({ item: { ...ITEM, is_public: true, slug: 'star-fox' } })
    renderPage()
    expect(
      await screen.findByRole('link', { name: 'View public page' }),
    ).toHaveAttribute('href', '/shelf/star-fox/')
  })

  it('offers no public link for a private item', async () => {
    stubApi()
    renderPage()
    await screen.findByDisplayValue('Star Fox')
    expect(screen.queryByRole('link', { name: 'View public page' })).toBeNull()
  })

  it('shows what the item is linked to', async () => {
    stubApi()
    renderPage()

    expect(await screen.findByText(/linked to igdb #111/i)).toBeInTheDocument()
    expect(screen.getByText('Nintendo EAD')).toBeInTheDocument()
  })

  it('says plainly when an item is not linked', async () => {
    stubApi({ item: { ...ITEM, external_source: null, external_id: null } })
    renderPage()

    expect(
      await screen.findByText(/not linked to a source/i),
    ).toBeInTheDocument()
  })

  it('sends only the fields that actually changed', async () => {
    // Sending the whole form would overwrite anything the form does not
    // manage, and re-save fields nobody touched.
    const mock = stubApi()
    renderPage()

    const rating = await screen.findByLabelText('Rating')
    await userEvent.type(rating, '8')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({ rating: 8 })
    })
  })

  it('picks tags from the vocabulary and sends them alone', async () => {
    const mock = stubApi({
      item: { ...ITEM, tags: [{ group: 'tone', tag: 'comedy' }] },
    })
    renderPage()

    const comedy = await screen.findByRole('button', { name: 'Comedy' })
    expect(comedy).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'RPG' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({
        tags: [
          { group: 'play_style', tag: 'rpg' },
          { group: 'tone', tag: 'comedy' },
        ],
      })
    })
  })

  it('refuses to save when nothing changed', async () => {
    const mock = stubApi()
    renderPage()

    await screen.findByDisplayValue('Star Fox')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText(/nothing has changed/i)).toBeInTheDocument()
    expect(writeCalls(mock)).toHaveLength(0)
  })

  it('reports a failed save', async () => {
    stubApi({
      onWrite: () => ({ ok: false, status: 500, json: async () => ({}) }),
    })
    renderPage()

    await userEvent.type(await screen.findByLabelText('Rating'), '8')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText(/couldn’t save/i)).toBeInTheDocument()
  })

  // The API caps favourites at four. Its 409 explains the rule; the page
  // shows that rather than a generic failure, and keeps the unsaved form.
  it('shows the server’s reason when a fifth favourite is refused', async () => {
    const detail = 'You already have 4 favorites. Remove one first.'
    stubApi({
      onWrite: () => ({
        ok: false,
        status: 409,
        json: async () => ({ detail }),
      }),
    })
    renderPage()

    await userEvent.click(await screen.findByLabelText('Favorite'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
    expect(screen.getByLabelText('Favorite')).toBeChecked()
  })

  it('publishes from the detail view too', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.click(await screen.findByLabelText('Public'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({
        is_public: true,
      })
    })
  })

  it('clears a field back to null rather than sending an empty string', async () => {
    const mock = stubApi({ item: { ...ITEM, rating: 7 } })
    renderPage()

    await userEvent.clear(await screen.findByLabelText('Rating'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({ rating: null })
    })
  })

  it('asks in the page before deleting, and keeps the item on Keep it', async () => {
    const mock = stubApi()
    const confirm = vi.fn(() => true)
    vi.stubGlobal('confirm', confirm)
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete Star Fox' }),
    )

    expect(
      screen.getByRole('button', { name: 'Delete Star Fox for good' }),
    ).toBeInTheDocument()
    expect(
      await screen.findByText(
        '“Star Fox” goes with 1 playthrough and 6 journal days.',
      ),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Keep Star Fox' }))

    expect(confirm).not.toHaveBeenCalled()
    expect(writeCalls(mock)).toHaveLength(0)
    expect(
      screen.getByRole('button', { name: 'Delete Star Fox' }),
    ).toHaveFocus()
  })

  it('deletes and returns to the collection when confirmed', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete Star Fox' }),
    )
    expect(writeCalls(mock)).toHaveLength(0)
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete Star Fox for good' }),
    )

    await waitFor(() => {
      expect(writeCalls(mock)[0][1].method).toBe('DELETE')
    })
    expect(await screen.findByText('collection list')).toBeInTheDocument()
  })

  it('re-links, then re-fetches the metadata server-side', async () => {
    // The fix for Star Fox matching 1993 instead of 2026. The browser stores
    // the link; the server decides what that record means.
    const mock = stubApi()
    renderPage()

    await userEvent.type(await screen.findByLabelText(/look up/i), 'Star Fox')
    await userEvent.click(
      await screen.findByRole('button', { name: /^Star Fox/ }),
    )

    await waitFor(() => expect(writeCalls(mock)).toHaveLength(2))

    const [link, refresh] = writeCalls(mock)
    expect(link[1].method).toBe('PATCH')
    expect(JSON.parse(link[1].body)).toEqual({
      // The type rides along so the server enriches from the source the
      // picker actually searched.
      type: 'game',
      external_source: 'igdb',
      external_id: '222',
    })
    expect(String(refresh[0])).toContain('/refresh-metadata')
    expect(refresh[1].method).toBe('POST')
  })

  it('sends the type with the link so the server enriches from the right source', async () => {
    // refresh-metadata picks its adapter from the item's stored type, while
    // the picker searched using the form's. Send only the link and those can
    // disagree: pick a film from TMDB on a row still stored as a game, and the
    // server hands a TMDB id to IGDB and writes whatever game has that number.
    const mock = stubApi()
    renderPage()

    await userEvent.selectOptions(await screen.findByLabelText('Type'), 'movie')
    await userEvent.type(screen.getByLabelText(/look up/i), 'Star Fox')
    await userEvent.click(
      await screen.findByRole('button', { name: /^Star Fox/ }),
    )

    await waitFor(() => expect(writeCalls(mock)).toHaveLength(2))
    expect(JSON.parse(writeCalls(mock)[0][1].body).type).toBe('movie')
  })

  it('keeps unsaved edits when re-linking', async () => {
    // Noticing the cover is wrong halfway through correcting a title must not
    // cost the title. The refresh route already refuses to cause that loss
    // server-side; rebuilding the form from its response would reintroduce it.
    stubApi()
    renderPage()

    const title = await screen.findByLabelText('Title')
    await userEvent.clear(title)
    await userEvent.type(title, 'Star Fox 64')

    await userEvent.type(screen.getByLabelText(/look up/i), 'Star Fox')
    await userEvent.click(
      await screen.findByRole('button', { name: /^Star Fox/ }),
    )

    await waitFor(() =>
      expect(screen.getByLabelText('Title')).toHaveValue('Star Fox 64'),
    )
  })

  it('never sends the title when re-linking', async () => {
    // A hand-corrected title has to survive: the refresh route deliberately
    // leaves it alone, and this must not undo that from the other side.
    const mock = stubApi()
    renderPage()

    await userEvent.type(await screen.findByLabelText(/look up/i), 'Star Fox')
    await userEvent.click(
      await screen.findByRole('button', { name: /^Star Fox/ }),
    )

    await waitFor(() => expect(writeCalls(mock)).toHaveLength(2))
    expect(JSON.parse(writeCalls(mock)[0][1].body)).not.toHaveProperty('title')
  })

  it('keeps the link when the refresh fails, and says so', async () => {
    // The link is right even when enrichment is briefly unavailable.
    stubApi({
      onWrite: (url) =>
        String(url).includes('refresh-metadata')
          ? { ok: false, status: 502, json: async () => ({}) }
          : null,
    })
    renderPage()

    await userEvent.type(await screen.findByLabelText(/look up/i), 'Star Fox')
    await userEvent.click(
      await screen.findByRole('button', { name: /^Star Fox/ }),
    )

    expect(
      await screen.findByText(/linked, but the metadata couldn’t be fetched/i),
    ).toBeInTheDocument()
  })

  it('says so when the item does not exist', async () => {
    // A blank form for a missing id would look like an item with no data.
    stubApi({ status: 404 })
    renderPage()

    expect(await screen.findByText(/no item with that id/i)).toBeInTheDocument()
  })
})

describe('AdminItem take', () => {
  it('counts the characters live and caps the field at 200', async () => {
    stubApi({ item: { ...ITEM, take: 'Short.' } })
    renderPage()

    const take = await screen.findByLabelText('Take')
    expect(take).toHaveValue('Short.')
    expect(take).toHaveAttribute('maxlength', '200')
    expect(screen.getByText('6 / 200')).toBeInTheDocument()
    await userEvent.type(take, ' Yes')
    expect(screen.getByText('10 / 200')).toBeInTheDocument()
  })

  it('saves a take, and clears it to null when blanked', async () => {
    const mock = stubApi({ item: { ...ITEM, take: 'Old.' } })
    renderPage()

    const take = await screen.findByLabelText('Take')
    await userEvent.clear(take)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({ take: null })
    })
  })

  it('sends a new take trimmed', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.type(await screen.findByLabelText('Take'), ' Great. ')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({
        take: 'Great.',
      })
    })
  })
})

describe('AdminItem copy fields', () => {
  it('sends only the copy fields that changed, as the API expects them', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.selectOptions(
      await screen.findByLabelText('Platform'),
      'Nintendo Switch 2',
    )
    await userEvent.selectOptions(
      screen.getByLabelText('Copy format'),
      'game_card',
    )
    await userEvent.type(screen.getByLabelText('Region'), 'eur')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      const [, options] = writeCalls(mock)[0]
      expect(JSON.parse(options.body)).toEqual({
        platform_id: 508,
        physical_format: 'game_card',
        region: 'eur',
      })
    })
  })

  it('does not send hidden game-only fields after switching to another type (#1035)', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.selectOptions(
      await screen.findByLabelText('Platform'),
      'Nintendo Switch 2',
    )
    await userEvent.type(screen.getByLabelText('Cart ID'), 'LP-AAC4B-USA-0')
    await userEvent.type(screen.getByLabelText('Region'), 'eur')
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'movie')
    expect(screen.queryByLabelText('Platform')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({ type: 'movie' })
    })
  })

  it('drops a tag edit after switching to another type, and keeps it back on game (#1035)', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'RPG' }))
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'movie')
    expect(
      screen.queryByRole('button', { name: 'RPG' }),
    ).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({ type: 'movie' })
    })
  })

  it('keeps a tag edit when the type is back on game (#1035)', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'RPG' }))
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'movie')
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'game')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({
        tags: [{ group: 'play_style', tag: 'rpg' }],
      })
    })
  })

  it('still sends the game fields when the type is back on game (#1035)', async () => {
    const mock = stubApi()
    renderPage()

    await userEvent.type(await screen.findByLabelText('Region'), 'eur')
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'movie')
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'game')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({ region: 'eur' })
    })
  })

  it('shows a refused rule in words and keeps what was typed', async () => {
    const detail = 'That cart ID does not look like LX-XXXXX-XXX-X.'
    stubApi({
      onWrite: () => ({
        ok: false,
        status: 422,
        json: async () => ({ detail }),
      }),
    })
    renderPage()

    await userEvent.type(await screen.findByLabelText('Cart ID'), 'nope')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
    expect(screen.getByLabelText('Cart ID')).toHaveValue('nope')
  })

  it('offers completeness only for a cartridge-era platform', async () => {
    stubApi()
    renderPage()

    const platform = await screen.findByLabelText('Platform')
    expect(screen.queryByLabelText('Completeness')).not.toBeInTheDocument()

    await userEvent.selectOptions(platform, 'Nintendo 64')
    expect(screen.getByLabelText('Completeness')).toBeInTheDocument()
  })

  it('edits the acquired and release dates', async () => {
    const mock = stubApi()
    renderPage()

    const acquired = await screen.findByLabelText('Acquired')
    await userEvent.type(acquired, '2025-12-25')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(JSON.parse(writeCalls(mock)[0][1].body)).toEqual({
        acquired_at: '2025-12-25',
      }),
    )
    expect(screen.getByLabelText('Release date')).toBeInTheDocument()
  })
})

describe('AdminItem Play next controls', () => {
  it('offers Restore only when Play next excludes the item', async () => {
    stubApi({ item: { ...ITEM, play_next_excluded: false } })
    renderPage()
    await screen.findByDisplayValue('Star Fox')

    expect(
      screen.queryByRole('button', { name: 'Restore' }),
    ).not.toBeInTheDocument()
  })

  it('restores an excluded item and shows it restored', async () => {
    let excluded = true
    const mock = stubApi()
    // Every GET answers with the current exclusion state.
    mock.mockImplementation(async (url, options = {}) => {
      const method = options.method ?? 'GET'
      if (method === 'GET') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ...ITEM, play_next_excluded: excluded }),
        }
      }
      excluded = false
      return { ok: true, status: 204, json: async () => ({}) }
    })
    renderPage()

    expect(
      await screen.findByText('Excluded from Play next.'),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }))

    await waitFor(() =>
      expect(
        screen.queryByText('Excluded from Play next.'),
      ).not.toBeInTheDocument(),
    )
    const [url, options] = writeCalls(mock)[0]
    expect(String(url)).toContain('/api/picker/events/abc/never')
    expect(options.method).toBe('DELETE')
  })

  it('pins the item as Up next and reflects the result', async () => {
    const mock = stubApi()
    mock.mockImplementation(async (url, options = {}) => {
      const method = options.method ?? 'GET'
      if (method === 'GET') {
        return { ok: true, status: 200, json: async () => ITEM }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ...ITEM,
          pinned_at: '2026-09-23T20:00:00Z',
          status: 'active',
        }),
      }
    })
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: 'Pin as Up next' }),
    )

    expect(
      await screen.findByRole('button', { name: 'Unpin' }),
    ).toBeInTheDocument()
    const [url, options] = writeCalls(mock)[0]
    expect(String(url)).toContain('/api/items/abc/pin')
    expect(options.method).toBe('POST')
    // The pin moved the game to Playing, and the form shows it.
    expect(screen.getByLabelText('Status')).toHaveValue('active')
  })

  it('unpins a pinned item', async () => {
    const pinned = { ...ITEM, pinned_at: '2026-09-23T20:00:00Z' }
    const mock = stubApi({ item: pinned })
    mock.mockImplementation(async (url, options = {}) => {
      const method = options.method ?? 'GET'
      return {
        ok: true,
        status: 200,
        json: async () =>
          method === 'GET' ? pinned : { ...ITEM, pinned_at: null },
      }
    })
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Unpin' }))

    expect(
      await screen.findByRole('button', { name: 'Pin as Up next' }),
    ).toBeInTheDocument()
    expect(writeCalls(mock)[0][1].method).toBe('DELETE')
  })
})

describe('AdminItem edits made while a pin is in flight', () => {
  // A cold start can hold the pin request for thirty seconds; anything typed
  // meanwhile must survive the server's answer.
  it('keeps them', async () => {
    let answer
    const mock = stubApi()
    mock.mockImplementation(async (url, options = {}) => {
      const method = options.method ?? 'GET'
      if (method === 'GET') {
        return { ok: true, status: 200, json: async () => ITEM }
      }
      return new Promise((resolve) => {
        answer = () =>
          resolve({
            ok: true,
            status: 200,
            json: async () => ({ ...ITEM, pinned_at: '2026-09-23T20:00:00Z' }),
          })
      })
    })
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: 'Pin as Up next' }),
    )
    await userEvent.type(screen.getByLabelText('Rating'), '8')
    answer()

    expect(
      await screen.findByRole('button', { name: 'Unpin' }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Rating')).toHaveValue(8)
  })
})

describe('AdminItem edits made while a re-link is in flight', () => {
  // The refresh re-fetches from the metadata source on a free-tier backend,
  // which can hold it for thirty seconds; anything typed meanwhile must
  // survive the server's answer, whichever way it goes.

  /** Links at once, then holds the refresh until `answer` is called. */
  function stubHeldRefresh(refreshResponse) {
    let answer
    const mock = stubApi()
    mock.mockImplementation(async (url, options = {}) => {
      const method = options.method ?? 'GET'
      if (method === 'GET' && String(url).includes('search-metadata')) {
        return { ok: true, status: 200, json: async () => [CANDIDATE] }
      }
      if (method === 'GET') {
        return { ok: true, status: 200, json: async () => ITEM }
      }
      if (String(url).includes('refresh-metadata')) {
        return new Promise((resolve) => {
          answer = () => resolve(refreshResponse)
        })
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ ...ITEM, ...JSON.parse(options.body) }),
      }
    })
    return () => answer()
  }

  async function relinkThenRate() {
    await userEvent.type(await screen.findByLabelText(/look up/i), 'Star Fox')
    await userEvent.click(
      await screen.findByRole('button', { name: /^Star Fox/ }),
    )
    await screen.findByText(adminCopy.item.relinking)
    await userEvent.type(screen.getByLabelText('Rating'), '8')
  }

  it('keeps them when the refresh succeeds', async () => {
    const answer = stubHeldRefresh({
      ok: true,
      status: 200,
      json: async () => ({ ...ITEM, external_id: '222', year: 2026 }),
    })
    renderPage()

    await relinkThenRate()
    answer()

    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    // The refreshed record landed, and the rating typed meanwhile survived it.
    expect(screen.getByLabelText('Year')).toHaveValue(2026)
    expect(screen.getByLabelText('Rating')).toHaveValue(8)
  })

  it('keeps them when the link lands but the refresh fails', async () => {
    const answer = stubHeldRefresh({
      ok: false,
      status: 502,
      json: async () => ({}),
    })
    renderPage()

    await relinkThenRate()
    answer()

    expect(
      await screen.findByText(/linked, but the metadata couldn’t be fetched/i),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Rating')).toHaveValue(8)
  })
})

describe('the registry line', () => {
  const SWITCH_2_ITEM = {
    ...ITEM,
    platform_id: 508,
    platform: 'Nintendo Switch 2',
    physical_format: 'game_card',
    format_source: 'manual',
    cart_id: null,
    region: null,
  }
  const EDITION = {
    id: 'e-1',
    region: 'USA',
    physical_format: 'game_key_card',
    format_words: 'Game-Key Card',
    cart_id: 'LP-AAC4B-USA-0',
  }
  const DISAGREES = {
    edition: EDITION,
    agrees: false,
    note:
      'r/NSCollectors lists the USA edition as Game-Key Card (LP-AAC4B-USA-0); ' +
      'you recorded full game on cartridge (manual)',
  }
  const AGREES = {
    edition: EDITION,
    agrees: true,
    note: 'Registry agrees: Game-Key Card (USA)',
  }

  /** The item, its registry note (a function of the saved item), and PATCH. */
  function stubRegistry({ item = SWITCH_2_ITEM, noteFor, patch } = {}) {
    let saved = item
    const mock = vi.fn(async (url, options = {}) => {
      const path = String(url)
      const method = options.method ?? 'GET'
      if (path.endsWith('/registry')) {
        return { ok: true, status: 200, json: async () => noteFor(saved) }
      }
      if (method === 'PATCH') {
        const answer = patch?.(JSON.parse(options.body))
        if (answer) return answer
        saved = {
          ...saved,
          physical_format: 'game_key_card',
          format_source: 'registry',
        }
        return { ok: true, status: 200, json: async () => saved }
      }
      return { ok: true, status: 200, json: async () => saved }
    })
    vi.stubGlobal('fetch', mock)
    return mock
  }

  it('says when the registry agrees', async () => {
    stubRegistry({ noteFor: () => AGREES })
    renderPage()
    expect(
      await screen.findByText('Registry agrees: Game-Key Card (USA)'),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Use registry value' }),
    ).not.toBeInTheDocument()
  })

  it('offers the registry value and turns into agreement', async () => {
    const mock = stubRegistry({
      noteFor: (saved) =>
        saved.format_source === 'registry' ? AGREES : DISAGREES,
    })
    renderPage()
    expect(await screen.findByText(DISAGREES.note)).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: 'Use registry value' }),
    )
    expect(
      await screen.findByText('Registry agrees: Game-Key Card (USA)'),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Copy format')).toHaveValue('game_key_card')
    const [, patch] = writeCalls(mock)[0]
    expect(JSON.parse(patch.body)).toEqual({ edition_id: 'e-1' })
  })

  it('adopting the registry value invalidates the shared items read', async () => {
    stubRegistry({
      noteFor: (saved) =>
        saved.format_source === 'registry' ? AGREES : DISAGREES,
    })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    await userEvent.click(
      await screen.findByRole('button', { name: 'Use registry value' }),
    )
    await screen.findByText('Registry agrees: Game-Key Card (USA)')
    expect(watch.times()).toBe(1)
  })

  it('says a refused adopt in words', async () => {
    stubRegistry({
      noteFor: () => DISAGREES,
      patch: () => ({
        ok: false,
        status: 422,
        json: async () => ({
          detail: "This copy's cart ID LP-AAC4B-USA-0 decides its format",
        }),
      }),
    })
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Use registry value' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "This copy's cart ID LP-AAC4B-USA-0 decides its format",
    )
  })

  it('shows a 409 detail on adopt, not the refresh wording', async () => {
    stubRegistry({
      noteFor: () => DISAGREES,
      patch: () => ({
        ok: false,
        status: 409,
        json: async () => ({ detail: 'Already on your shelf' }),
      }),
    })
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Use registry value' }),
    )
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Already on your shelf')
    expect(alert).not.toHaveTextContent('A refresh is already running')
  })

  it('shows the adopt fallback when a 409 body has no string detail', async () => {
    stubRegistry({
      noteFor: () => DISAGREES,
      patch: () => ({
        ok: false,
        status: 409,
        json: async () => ({ detail: null }),
      }),
    })
    renderPage()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Use registry value' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t adopt that edition.',
    )
  })

  it('says a copy is not in the registry', async () => {
    stubRegistry({
      noteFor: () => ({
        edition: null,
        agrees: null,
        note: 'Not in the registry',
      }),
    })
    renderPage()
    expect(await screen.findByText('Not in the registry')).toBeInTheDocument()
  })

  it('is absent for other platforms', async () => {
    const mock = stubRegistry({
      item: { ...SWITCH_2_ITEM, platform_id: 130, platform: 'Nintendo Switch' },
      noteFor: () => AGREES,
    })
    renderPage()
    expect(await screen.findByDisplayValue('Star Fox')).toBeInTheDocument()
    expect(
      mock.mock.calls.some(([url]) => String(url).endsWith('/registry')),
    ).toBe(false)
  })
})

describe('AdminItem for a comic', () => {
  it('sends a comic to its own page', async () => {
    stubApi({ item: { ...ITEM, type: 'comic', title: 'Saga' } })
    renderWithAdminClient(
      <MemoryRouter initialEntries={['/admin/collection/abc']}>
        <Routes>
          <Route path="/admin/collection/:id" element={<AdminItem />} />
          <Route
            path="/admin/shelf/comics/:id"
            element={<p>the comic page</p>}
          />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('the comic page')).toBeInTheDocument()
  })

  it('offers no Comic Vine refresh and no comic type on a game', async () => {
    stubApi()
    renderPage()
    await screen.findByDisplayValue('Star Fox')
    expect(
      screen.queryByRole('button', { name: 'Refresh from Comic Vine' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('option', { name: 'comic' }),
    ).not.toBeInTheDocument()
  })
})

describe('AdminItem playthroughs', () => {
  const REPLAYED = {
    ...ITEM,
    status: 'finished',
    times_completed: 2,
    playthroughs: [
      {
        number: 1,
        started_on: '2024-03-01',
        finished_on: '2024-03-20',
        paused_on: null,
        outcome: 'finished',
        journal_days: 0,
        journal_minutes: 0,
      },
      {
        number: 2,
        started_on: '2026-10-03',
        finished_on: '2026-10-19',
        paused_on: null,
        outcome: 'finished',
        journal_days: 6,
        journal_minutes: 660,
      },
    ],
  }

  it('moves the status through the status route, naming Replay', async () => {
    const mock = stubApi({ item: REPLAYED })
    renderPage()

    await userEvent.selectOptions(
      await screen.findByLabelText('Status'),
      screen.getByRole('option', { name: 'Replay, starts playthrough 3' }),
    )

    await waitFor(() => {
      const [url, options] = writeCalls(mock)[0]
      expect(String(url)).toMatch(/\/api\/items\/abc\/status$/)
      expect(options.method).toBe('POST')
      expect(JSON.parse(options.body).status).toBe('active')
    })
  })

  it('no longer edits status, dates or completions in the form', async () => {
    stubApi({ item: REPLAYED })
    renderPage()
    await screen.findByDisplayValue('Star Fox')

    expect(screen.queryByLabelText('Times completed')).toBeNull()
    expect(screen.queryByLabelText('Started')).toBeNull()
    expect(screen.queryByLabelText('Finished')).toBeNull()
  })

  it('lists every run with its journal', async () => {
    stubApi({ item: REPLAYED })
    renderPage()

    expect(await screen.findByText('6 days · 11 h')).toBeInTheDocument()
    expect(screen.getByLabelText('Finished, playthrough 1')).toHaveValue(
      '2024-03-20',
    )
  })

  it('saves a corrected date for one run only', async () => {
    const mock = stubApi({ item: REPLAYED })
    renderPage()

    const input = await screen.findByLabelText('Started, playthrough 1')
    await userEvent.clear(input)
    await userEvent.type(input, '2024-02-28')
    await userEvent.click(
      screen.getByRole('button', { name: 'Save playthrough 1' }),
    )

    await waitFor(() => {
      const [url, options] = writeCalls(mock)[0]
      expect(String(url)).toMatch(/\/api\/items\/abc\/playthroughs\/1$/)
      expect(options.method).toBe('PATCH')
      expect(JSON.parse(options.body)).toEqual({ started_on: '2024-02-28' })
    })
  })

  it('deletes a closed run', async () => {
    const mock = stubApi({ item: REPLAYED })
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete playthrough 2' }),
    )

    await waitFor(() => {
      const [url, options] = writeCalls(mock)[0]
      expect(String(url)).toMatch(/\/api\/items\/abc\/playthroughs\/2$/)
      expect(options.method).toBe('DELETE')
    })
  })

  it('adds a past playthrough', async () => {
    const mock = stubApi({ item: REPLAYED })
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: 'Add a past playthrough' }),
    )
    const group = screen.getByRole('group', { name: 'Past playthrough' })
    const [started, finished] = group.querySelectorAll('input')
    await userEvent.type(started, '2020-01-01')
    await userEvent.type(finished, '2020-02-01')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))

    await waitFor(() => {
      const [url, options] = writeCalls(mock)[0]
      expect(String(url)).toMatch(/\/api\/items\/abc\/playthroughs$/)
      expect(options.method).toBe('POST')
      expect(JSON.parse(options.body)).toEqual({
        started_on: '2020-01-01',
        finished_on: '2020-02-01',
      })
    })
  })

  it('shows the server’s reason when a move is refused', async () => {
    stubApi({
      item: REPLAYED,
      onWrite: () => ({
        ok: false,
        status: 422,
        json: async () => ({ detail: 'That date is too far from today.' }),
      }),
    })
    renderPage()

    await userEvent.selectOptions(
      await screen.findByLabelText('Status'),
      'backlog',
    )

    expect(
      await screen.findByText('That date is too far from today.'),
    ).toBeInTheDocument()
  })

  // #1077: a run's 409 is the route's own refusal, read through errorMessage.
  it('shows a refused move’s 409 in the route’s words, not the lock', async () => {
    const detail = 'A playthrough is already open.'
    stubApi({
      item: REPLAYED,
      onWrite: () => ({
        ok: false,
        status: 409,
        json: async () => ({ detail }),
      }),
    })
    renderPage()

    await userEvent.selectOptions(
      await screen.findByLabelText('Status'),
      'backlog',
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
  })

  it('falls back to the generic line on a 409 with no detail', async () => {
    stubApi({
      item: REPLAYED,
      onWrite: () => ({
        ok: false,
        status: 409,
        json: async () => {
          throw new Error('not json')
        },
      }),
    })
    renderPage()

    await userEvent.selectOptions(
      await screen.findByLabelText('Status'),
      'backlog',
    )

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/Couldn’t change that/)
    expect(alert).not.toHaveTextContent('A refresh is already running')
  })
})

describe('AdminItem game-only fields (#971)', () => {
  const GAME_ONLY = ['Platform', 'Copy format', 'Cart ID', 'Region']

  it('shows the game-only fields on a game', async () => {
    stubApi()
    renderPage()
    await screen.findByDisplayValue('Star Fox')
    for (const label of GAME_ONLY) {
      expect(screen.getByLabelText(new RegExp(label, 'i'))).toBeInTheDocument()
    }
  })

  it.each(['movie', 'boardgame'])('hides them on a %s', async (type) => {
    stubApi({ item: { ...ITEM, type } })
    renderPage()
    await screen.findByDisplayValue('Star Fox')
    for (const label of GAME_ONLY) {
      expect(screen.queryByLabelText(new RegExp(label, 'i'))).toBeNull()
    }
  })
})

describe('AdminItem pin and restore guards (#955)', () => {
  it('ignores a second pin while the first is in flight', async () => {
    const mock = stubApi()
    const original = mock.getMockImplementation()
    let release
    mock.mockImplementation(async (url, options = {}) => {
      if (String(url).includes('/pin')) {
        await new Promise((resolve) => {
          release = resolve
        })
        return {
          ok: true,
          status: 200,
          json: async () => ({ ...ITEM, pinned_at: '2026-09-23T20:00:00Z' }),
        }
      }
      return original(url, options)
    })
    renderPage()
    const pin = await screen.findByRole('button', { name: 'Pin as Up next' })
    await userEvent.click(pin)
    await waitFor(() => expect(release).toBeTypeOf('function'))
    expect(pin).toBeDisabled()
    await userEvent.click(pin)
    release()
    await screen.findByRole('button', { name: 'Unpin' })
    expect(writeCalls(mock)).toHaveLength(1)
  })
})

describe('AdminItem keeps the shared items read fresh (#1082)', () => {
  const PLAYED = {
    ...ITEM,
    status: 'finished',
    times_completed: 1,
    playthroughs: [
      {
        number: 1,
        started_on: '2024-03-01',
        finished_on: '2024-03-20',
        paused_on: null,
        outcome: 'finished',
        journal_days: 0,
        journal_minutes: 0,
      },
    ],
  }

  it('save invalidates the read and holds Saving… until it is back', async () => {
    stubApi()
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    const release = watch.hold()

    await userEvent.type(await screen.findByLabelText('Rating'), '8')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(watch.times()).toBe(1))
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
    release()
    expect(
      await screen.findByRole('button', { name: 'Save' }),
    ).toBeInTheDocument()
  })

  it('a lost save reply still invalidates the read', async () => {
    stubApi({
      onWrite: () => {
        throw new Error('offline')
      },
    })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)

    await userEvent.type(await screen.findByLabelText('Rating'), '8')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(watch.times()).toBe(1))
    expect(
      await screen.findByRole('button', { name: 'Save' }),
    ).toBeInTheDocument()
  })

  it('a lost delete reply still invalidates the read', async () => {
    stubApi({
      onWrite: (url, options) => {
        if (options.method === 'DELETE') throw new Error('offline')
      },
    })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)

    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete Star Fox' }),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete Star Fox for good' }),
    )

    await waitFor(() => expect(watch.times()).toBe(1))
    expect(screen.queryByText('collection list')).not.toBeInTheDocument()
  })

  it('a refused save does not invalidate', async () => {
    stubApi({
      onWrite: () => ({ ok: false, status: 500, json: async () => ({}) }),
    })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)

    await userEvent.type(await screen.findByLabelText('Rating'), '8')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await screen.findByRole('alert')
    expect(watch.times()).toBe(0)
  })

  it('save finishing after the page is gone still invalidates', async () => {
    const mock = stubApi()
    const original = mock.getMockImplementation()
    let answer
    mock.mockImplementation(async (url, options = {}) => {
      if (options.method === 'PATCH') {
        await new Promise((resolve) => {
          answer = resolve
        })
      }
      return original(url, options)
    })
    const { client, unmount } = renderPage()
    const watch = watchItemsInvalidation(client)

    await userEvent.type(await screen.findByLabelText('Rating'), '8')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(answer).toBeTypeOf('function'))
    unmount()
    answer()

    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('a status move invalidates, and after the page is gone too', async () => {
    const mock = stubApi({ item: PLAYED })
    const original = mock.getMockImplementation()
    let answer
    mock.mockImplementation(async (url, options = {}) => {
      if (String(url).endsWith('/status')) {
        await new Promise((resolve) => {
          answer = resolve
        })
      }
      return original(url, options)
    })
    const { client, unmount } = renderPage()
    const watch = watchItemsInvalidation(client)

    await userEvent.selectOptions(
      await screen.findByLabelText('Status'),
      screen.getByRole('option', { name: 'Replay, starts playthrough 2' }),
    )
    await waitFor(() => expect(answer).toBeTypeOf('function'))
    unmount()
    answer()

    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('a playthrough edit invalidates', async () => {
    stubApi({ item: PLAYED })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)

    const input = await screen.findByLabelText('Started, playthrough 1')
    await userEvent.clear(input)
    await userEvent.type(input, '2024-02-28')
    await userEvent.click(
      screen.getByRole('button', { name: 'Save playthrough 1' }),
    )

    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('re-link invalidates, and still does when the refresh fails', async () => {
    const mock = stubApi({
      onWrite: (url) =>
        url.includes('/refresh-metadata')
          ? { ok: false, status: 502, json: async () => ({}) }
          : null,
    })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)

    await userEvent.type(await screen.findByLabelText(/look up/i), 'Star Fox')
    await userEvent.click(
      await screen.findByRole('button', { name: /^Star Fox/ }),
    )

    await waitFor(() => expect(writeCalls(mock)).toHaveLength(2))
    await screen.findByText(/Linked, but the metadata/)
    expect(watch.times()).toBe(1)
  })

  it('a refused link does not invalidate', async () => {
    stubApi({
      onWrite: () => ({ ok: false, status: 500, json: async () => ({}) }),
    })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)

    await userEvent.type(await screen.findByLabelText(/look up/i), 'Star Fox')
    await userEvent.click(
      await screen.findByRole('button', { name: /^Star Fox/ }),
    )

    await screen.findByText('Couldn’t link that record.')
    expect(watch.times()).toBe(0)
  })

  it('pin invalidates', async () => {
    stubApi()
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)

    await userEvent.click(
      await screen.findByRole('button', { name: 'Pin as Up next' }),
    )

    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('unpin invalidates', async () => {
    stubApi({ item: { ...ITEM, pinned_at: '2026-09-23T20:00:00Z' } })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)

    await userEvent.click(await screen.findByRole('button', { name: 'Unpin' }))

    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('restoring to Play next invalidates', async () => {
    stubApi({ item: { ...ITEM, play_next_excluded: true } })
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)

    await userEvent.click(
      await screen.findByRole('button', { name: 'Restore' }),
    )

    await waitFor(() => expect(watch.times()).toBe(1))
  })

  it('delete invalidates before it navigates away', async () => {
    stubApi()
    const { client } = renderPage()
    const watch = watchItemsInvalidation(client)
    const release = watch.hold()

    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete Star Fox' }),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete Star Fox for good' }),
    )

    await waitFor(() => expect(watch.times()).toBe(1))
    expect(screen.queryByText('collection list')).not.toBeInTheDocument()
    release()
    expect(await screen.findByText('collection list')).toBeInTheDocument()
  })
})
