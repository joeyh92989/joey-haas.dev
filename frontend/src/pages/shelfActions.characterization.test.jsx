import '@testing-library/jest-dom'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import {
  DELETE_FAILED,
  DELETE_MANY_FAILED,
  REDO_FAILED,
} from '../content/shelfDelete.js'
import { ACTION_ERROR } from '../content/status.js'
import { ADMIN_KEYS } from '../lib/adminQueries.js'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import { watchItemsInvalidation } from '../testing/watchItemsInvalidation.js'
import AdminCollection from './AdminCollection.jsx'
import AdminComics from './AdminComics.jsx'

/**
 * Characterization (#1084): what the shelf actions of AdminCollection and
 * AdminComics do today, request by request, so moving them into one hook can
 * be shown to change nothing. The existing page tests cover the happy paths
 * and the lost-reply cases for Collection; this file adds the rest (non-ok
 * answers, lost replies on Comics, delete and bulk delete bodies, and
 * writes that settle after the page is gone).
 */

vi.mock('../lib/useMediaQuery.js', () => ({
  useMediaQuery: (query) => query === '(hover: hover)',
}))

const ok = (body = {}) => ({ ok: true, status: 200, json: async () => body })
const refused = (body = {}, status = 500) => ({
  ok: false,
  status,
  json: async () => body,
})
const offline = () => {
  throw new Error('offline')
}

const GAMES = [
  {
    id: 'a',
    type: 'game',
    title: 'Star Fox',
    status: 'backlog',
    rating: null,
    is_public: false,
    cover_url: null,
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

const run = {
  owned: 10,
  released: 10,
  missing: 0,
  state: 'complete',
  ongoing: false,
  segments: [{ kind: 'owned', length: 10 }],
  read: 10,
  unread: 0,
  read_next: null,
  owned_text: '1–10',
}

const comic = (id, title, fields = {}) => ({
  id,
  type: 'comic',
  title,
  status: 'finished',
  rating: null,
  is_public: true,
  year: 2020,
  creator: 'Image',
  cover_url: null,
  external_source: 'comicvine',
  external_id: `ext-${id}`,
  owned_format: 'physical',
  following: false,
  read_to: 10,
  comic_run: run,
  created_at: '2026-10-01T00:00:00Z',
  ...fields,
})

// Comics sees only the comics; the game is there to prove it is left out.
const COMICS = [
  comic('s', 'Saga'),
  comic('m', 'Monstress', { is_public: false, status: 'backlog' }),
  { ...GAMES[0], id: 'g' },
]

function stubApi(items, onWrite) {
  const mock = vi.fn(async (url, options = {}) => {
    const method = options.method ?? 'GET'
    if (method === 'GET' && String(url).endsWith('/api/items'))
      return ok([...items])
    if (String(url).endsWith('/api/items/delete-preview')) {
      const { ids } = JSON.parse(options.body)
      return ok({
        items: ids.length,
        playthroughs: 0,
        play_sessions: 0,
        comic_issues: 0,
        pick_events: 0,
        titles: ids.map((id) => items.find((item) => item.id === id).title),
      })
    }
    return onWrite?.(String(url), options) ?? ok()
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

/** The writes; the delete preview is a POST that changes nothing. */
const writes = (mock) =>
  mock.mock.calls.filter(
    ([url, options]) =>
      (options?.method ?? 'GET') !== 'GET' &&
      !String(url).endsWith('/api/items/delete-preview'),
  )

const itemReads = (mock) =>
  mock.mock.calls.filter(
    ([url, options]) =>
      (options?.method ?? 'GET') === 'GET' &&
      String(url).endsWith('/api/items'),
  )

/** Holds every write whose URL has `fragment` until the test releases it. */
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

const invalidated = (client) =>
  client.getQueryState(ADMIN_KEYS.items).isInvalidated

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>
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

describe('AdminCollection shelf actions', () => {
  async function open({ list = false } = {}) {
    if (list) localStorage.setItem('shelf.admin.view', '"list"')
    const view = renderWithAdminClient(
      <MemoryRouter>
        <AdminCollection />
        <Where />
      </MemoryRouter>,
    )
    await screen.findByText('Star Fox')
    const watch = watchItemsInvalidation(view.client)
    return { ...view, watch }
  }

  const hideAll = () =>
    screen.getByRole('button', { name: adminCopy.collection.hideAll })
  const refresh = () =>
    screen.getByRole('button', { name: 'Refresh game metadata' })

  async function confirmDelete() {
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Delete Star Fox' })[0],
    )
    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete Star Fox for good' }),
    )
  }

  async function confirmRedo() {
    await userEvent.click(
      await screen.findByRole('button', { name: 'Redo Star Fox' }),
    )
    await userEvent.click(
      await screen.findByRole('button', { name: 'Yes, redo, Star Fox' }),
    )
  }

  async function confirmBulkDelete() {
    await userEvent.click(
      await screen.findByLabelText(adminCopy.collection.selectAll),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete 2 items' }),
    )
    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete 2 items for good' }),
    )
  }

  describe('visibility', () => {
    it('a refused change says so, keeps the page and does not read again', async () => {
      stubApi(GAMES, (url) => (url.endsWith('/visibility') ? refused() : null))
      const { watch } = await open()
      await userEvent.click(hideAll())
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Couldn’t change visibility.',
      )
      expect(watch.times()).toBe(0)
      expect(hideAll()).toBeEnabled()
    })

    it('a lost reply says the server is unreachable and reads again once', async () => {
      stubApi(GAMES, (url) => url.endsWith('/visibility') && offline())
      const { watch } = await open()
      await userEvent.click(hideAll())
      expect(await screen.findByRole('alert')).toHaveTextContent(ACTION_ERROR)
      await waitFor(() => expect(hideAll()).toBeEnabled())
      expect(watch.times()).toBe(1)
    })

    it('a success clears an earlier error and reads again once', async () => {
      let refuse = true
      stubApi(GAMES, (url) =>
        url.endsWith('/visibility') && refuse ? refused() : null,
      )
      const { watch } = await open()
      await userEvent.click(hideAll())
      await screen.findByRole('alert')
      refuse = false
      await userEvent.click(hideAll())
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
      expect(watch.times()).toBe(1)
    })

    it('still invalidates the shelf when the write ends after the page is gone', async () => {
      const mock = stubApi(GAMES)
      const release = holdWrite(mock, '/visibility')
      const { unmount, client } = await open()
      await userEvent.click(hideAll())
      unmount()
      expect(invalidated(client)).toBe(false)
      release()
      await waitFor(() => expect(invalidated(client)).toBe(true))
    })

    it('does not block row writes: a held bulk write leaves Delete usable', async () => {
      const mock = stubApi(GAMES)
      const release = holdWrite(mock, '/visibility')
      await open()
      await userEvent.click(hideAll())
      expect(hideAll()).toBeDisabled()
      expect(
        screen.getAllByRole('button', { name: 'Delete Star Fox' })[0],
      ).toBeEnabled()
      release()
      await waitFor(() => expect(hideAll()).toBeEnabled())
    })
  })

  describe('bulk metadata refresh', () => {
    it('a refused refresh names the type, shows no counts and does not read again', async () => {
      stubApi(GAMES, (url) =>
        url.includes('refresh-metadata/bulk') ? refused() : null,
      )
      const { watch } = await open()
      await userEvent.click(refresh())
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Couldn’t refresh game metadata.',
      )
      expect(screen.queryByText(/Updated \d+/)).toBeNull()
      expect(watch.times()).toBe(0)
      expect(refresh()).toBeEnabled()
    })

    it('a lost reply re-enables the button', async () => {
      stubApi(
        GAMES,
        (url) => url.includes('refresh-metadata/bulk') && offline(),
      )
      await open()
      await userEvent.click(refresh())
      expect(await screen.findByRole('alert')).toHaveTextContent(ACTION_ERROR)
      await waitFor(() => expect(refresh()).toBeEnabled())
    })

    it('a new run clears the previous counts and error first', async () => {
      let answer = ok({ updated: 4, skipped: 1, failed: 0 })
      stubApi(GAMES, (url) =>
        url.includes('refresh-metadata/bulk') ? answer : null,
      )
      await open()
      await userEvent.click(refresh())
      await screen.findByText('Updated 4 · skipped 1 · failed 0')
      answer = refused()
      await userEvent.click(refresh())
      await screen.findByRole('alert')
      expect(screen.queryByText(/Updated 4/)).toBeNull()
    })
  })

  describe('delete', () => {
    it('sends DELETE, says which row went and reads again once', async () => {
      const mock = stubApi(GAMES)
      const { watch } = await open()
      await confirmDelete()
      expect(await screen.findByText('Deleted “Star Fox”.')).toBeVisible()
      expect(writes(mock)).toHaveLength(1)
      expect(writes(mock)[0][0]).toMatch(/\/api\/items\/a$/)
      expect(writes(mock)[0][1].method).toBe('DELETE')
      await waitFor(() => expect(watch.times()).toBe(1))
    })

    it('a refused delete says so and does NOT read again', async () => {
      stubApi(GAMES, (url, options) =>
        options.method === 'DELETE' ? refused() : null,
      )
      const { watch } = await open()
      await confirmDelete()
      expect(await screen.findByRole('alert')).toHaveTextContent(DELETE_FAILED)
      expect(screen.queryByText('Deleted “Star Fox”.')).toBeNull()
      expect(watch.times()).toBe(0)
    })

    it('a lost reply says the server is unreachable and reads again once', async () => {
      stubApi(GAMES, (url, options) => options.method === 'DELETE' && offline())
      const { watch } = await open()
      await confirmDelete()
      expect(await screen.findByRole('alert')).toHaveTextContent(ACTION_ERROR)
      expect(screen.queryByText('Deleted “Star Fox”.')).toBeNull()
      await waitFor(() => expect(watch.times()).toBe(1))
    })

    it('does not disable the bulk buttons while a delete is in flight', async () => {
      const mock = stubApi(GAMES)
      const release = holdWrite(mock, '/api/items/a')
      await open()
      await confirmDelete()
      expect(hideAll()).toBeEnabled()
      expect(refresh()).toBeEnabled()
      release()
      await screen.findByText('Deleted “Star Fox”.')
    })
  })

  describe('bulk delete', () => {
    it('sends the armed ids, says how many went and reads again once', async () => {
      const mock = stubApi(GAMES, (url) =>
        url.endsWith('/bulk-delete') ? ok({ deleted: 2 }) : null,
      )
      const { watch } = await open({ list: true })
      await confirmBulkDelete()
      expect(await screen.findByText(/Deleted 2/)).toBeVisible()
      const [url, options] = writes(mock)[0]
      expect(url).toMatch(/\/api\/items\/bulk-delete$/)
      expect(options.method).toBe('POST')
      expect(JSON.parse(options.body)).toEqual({ ids: ['a', 'b'] })
      await waitFor(() => expect(watch.times()).toBe(1))
    })

    it('a refusal shows the server detail after the lead-in and does NOT read again', async () => {
      stubApi(GAMES, (url) =>
        url.endsWith('/bulk-delete')
          ? refused({ detail: 'No such item: x' }, 404)
          : null,
      )
      const { watch } = await open({ list: true })
      await confirmBulkDelete()
      expect(await screen.findByRole('alert')).toHaveTextContent(
        `${DELETE_MANY_FAILED} No such item: x`,
      )
      expect(watch.times()).toBe(0)
    })

    it('a lost reply says the server is unreachable, keeps the selection and reads again once', async () => {
      stubApi(GAMES, (url) => url.endsWith('/bulk-delete') && offline())
      const { watch } = await open({ list: true })
      await confirmBulkDelete()
      expect(await screen.findByRole('alert')).toHaveTextContent(ACTION_ERROR)
      expect(screen.getByLabelText('Select Star Fox')).toBeChecked()
      await waitFor(() => expect(watch.times()).toBe(1))
    })

    it('still invalidates the shelf when the write ends after the page is gone', async () => {
      const mock = stubApi(GAMES, (url) =>
        url.endsWith('/bulk-delete') ? ok({ deleted: 2 }) : null,
      )
      const release = holdWrite(mock, '/bulk-delete')
      const { unmount, client } = await open({ list: true })
      await confirmBulkDelete()
      unmount()
      expect(invalidated(client)).toBe(false)
      release()
      await waitFor(() => expect(invalidated(client)).toBe(true))
    })
  })

  describe('redo', () => {
    const redone = (url) =>
      url.endsWith('/redo') ? ok({ sitting_id: 's1', entry_id: 'e1' }) : null

    it('sends POST, reads again once and goes to the sitting', async () => {
      const mock = stubApi(GAMES, redone)
      const { watch } = await open({ list: true })
      await confirmRedo()
      await waitFor(() =>
        expect(screen.getByTestId('where')).toHaveTextContent(
          '/admin/collection/add/s1',
        ),
      )
      expect(writes(mock)).toHaveLength(1)
      expect(writes(mock)[0][1].method).toBe('POST')
      expect(writes(mock)[0][1].body).toBeUndefined()
      await waitFor(() => expect(watch.times()).toBe(1))
    })

    it('a refusal says so, stays on the page and does NOT read again', async () => {
      stubApi(GAMES, (url) => (url.endsWith('/redo') ? refused() : null))
      const { watch } = await open({ list: true })
      await confirmRedo()
      expect(await screen.findByRole('alert')).toHaveTextContent(REDO_FAILED)
      expect(screen.getByTestId('where')).toHaveTextContent('/')
      expect(screen.getByTestId('where').textContent).not.toMatch(/add/)
      expect(watch.times()).toBe(0)
    })

    it('a lost reply says the server is unreachable, stays and reads again once', async () => {
      stubApi(GAMES, (url) => url.endsWith('/redo') && offline())
      const { watch } = await open({ list: true })
      await confirmRedo()
      expect(await screen.findByRole('alert')).toHaveTextContent(ACTION_ERROR)
      expect(screen.getByTestId('where').textContent).not.toMatch(/add/)
      await waitFor(() => expect(watch.times()).toBe(1))
    })
  })
})

describe('AdminComics shelf actions', () => {
  async function open() {
    const view = renderWithAdminClient(
      <MemoryRouter>
        <AdminComics />
        <Where />
      </MemoryRouter>,
    )
    await waitFor(() =>
      expect(document.querySelector('.poster-grid')).not.toBeNull(),
    )
    const watch = watchItemsInvalidation(view.client)
    return { ...view, watch }
  }

  const hideAll = () =>
    screen.getByRole('button', { name: adminCopy.comics.hideAll })
  const refresh = () =>
    screen.getByRole('button', { name: adminCopy.comics.refreshMetadata })

  async function publishAll() {
    await userEvent.click(
      screen.getByRole('button', { name: /publish all 2/i }),
    )
    await userEvent.click(screen.getByRole('button', { name: /yes, publish/i }))
  }

  async function confirmDelete() {
    const group = screen.getByRole('group', { name: 'Actions for Saga' })
    await userEvent.click(
      within(group).getByRole('button', { name: 'Delete Saga' }),
    )
    await userEvent.click(
      await within(group).findByRole('button', {
        name: 'Delete Saga for good',
      }),
    )
  }

  async function confirmRedo() {
    await userEvent.click(screen.getByRole('button', { name: 'Redo Saga' }))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Yes, redo, Saga' }),
    )
  }

  describe('visibility', () => {
    it('hides every comic by id, never the game', async () => {
      const mock = stubApi(COMICS)
      await open()
      await userEvent.click(hideAll())
      await waitFor(() => expect(writes(mock)).toHaveLength(1))
      const [url, options] = writes(mock)[0]
      expect(url).toMatch(/\/api\/items\/visibility$/)
      expect(options.method).toBe('POST')
      expect(JSON.parse(options.body)).toEqual({
        is_public: false,
        ids: ['s', 'm'],
      })
    })

    it('a refused change says so, re-enables the buttons and does not read again', async () => {
      stubApi(COMICS, (url) => (url.endsWith('/visibility') ? refused() : null))
      const { watch } = await open()
      await userEvent.click(hideAll())
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Couldn’t change visibility.',
      )
      expect(watch.times()).toBe(0)
      expect(hideAll()).toBeEnabled()
    })

    it('a lost reply says the server is unreachable and reads again once', async () => {
      stubApi(COMICS, (url) => url.endsWith('/visibility') && offline())
      const { watch } = await open()
      await userEvent.click(hideAll())
      expect(await screen.findByRole('alert')).toHaveTextContent(ACTION_ERROR)
      await waitFor(() => expect(hideAll()).toBeEnabled())
      expect(watch.times()).toBe(1)
    })

    it('a confirmed Publish all that is refused says so and does not read again', async () => {
      stubApi(COMICS, (url) => (url.endsWith('/visibility') ? refused() : null))
      const { watch } = await open()
      await publishAll()
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Couldn’t change visibility.',
      )
      expect(watch.times()).toBe(0)
    })

    it('still invalidates the shelf when the write ends after the page is gone', async () => {
      const mock = stubApi(COMICS)
      const release = holdWrite(mock, '/visibility')
      const { unmount, client } = await open()
      await userEvent.click(hideAll())
      unmount()
      expect(invalidated(client)).toBe(false)
      release()
      await waitFor(() => expect(invalidated(client)).toBe(true))
    })

    it('shares one busy flag with the row writes: a held Public toggle disables both bulk buttons', async () => {
      const mock = stubApi(COMICS)
      const release = holdWrite(mock, '/api/items/m')
      await open()
      await userEvent.click(screen.getByLabelText('Public: Monstress'))
      await waitFor(() => expect(hideAll()).toBeDisabled())
      expect(
        screen.getByRole('button', { name: /publish all 2/i }),
      ).toBeDisabled()
      // The metadata refresh has its own flag.
      expect(refresh()).toBeEnabled()
      release()
      await waitFor(() => expect(hideAll()).toBeEnabled())
    })

    it('a held delete also disables the bulk buttons', async () => {
      const mock = stubApi(COMICS)
      const release = holdWrite(mock, '/api/items/s')
      await open()
      await confirmDelete()
      await waitFor(() => expect(hideAll()).toBeDisabled())
      release()
      await waitFor(() => expect(hideAll()).toBeEnabled())
    })
  })

  describe('bulk metadata refresh', () => {
    it('shows Refreshing and disables the button until the reply and the reload', async () => {
      const mock = stubApi(COMICS)
      const release = holdWrite(mock, 'refresh-metadata/bulk')
      await open()
      await userEvent.click(refresh())
      const busy = await screen.findByRole('button', {
        name: adminCopy.comics.refreshing,
      })
      expect(busy).toBeDisabled()
      release()
      await waitFor(() => expect(refresh()).toBeEnabled())
    })

    it('a refused refresh says so, shows no counts and does not read again', async () => {
      stubApi(COMICS, (url) =>
        url.includes('refresh-metadata/bulk') ? refused() : null,
      )
      const { watch } = await open()
      await userEvent.click(refresh())
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Couldn’t refresh comic metadata.',
      )
      expect(screen.queryByText(/Updated \d+/)).toBeNull()
      expect(watch.times()).toBe(0)
      expect(refresh()).toBeEnabled()
    })

    it('a lost reply says the server is unreachable and reads again once', async () => {
      stubApi(
        COMICS,
        (url) => url.includes('refresh-metadata/bulk') && offline(),
      )
      const { watch } = await open()
      await userEvent.click(refresh())
      expect(await screen.findByRole('alert')).toHaveTextContent(ACTION_ERROR)
      await waitFor(() => expect(refresh()).toBeEnabled())
      expect(watch.times()).toBe(1)
    })
  })

  describe('delete', () => {
    it('a refused delete says so and does NOT read again', async () => {
      stubApi(COMICS, (url, options) =>
        options.method === 'DELETE' ? refused() : null,
      )
      const { watch } = await open()
      await confirmDelete()
      expect(await screen.findByRole('alert')).toHaveTextContent(DELETE_FAILED)
      expect(screen.queryByText('Deleted “Saga”.')).toBeNull()
      expect(watch.times()).toBe(0)
    })

    it('a lost reply says the server is unreachable, no notice, and reads again once', async () => {
      stubApi(
        COMICS,
        (url, options) => options.method === 'DELETE' && offline(),
      )
      const { watch } = await open()
      await confirmDelete()
      expect(await screen.findByRole('alert')).toHaveTextContent(ACTION_ERROR)
      expect(screen.queryByText('Deleted “Saga”.')).toBeNull()
      expect(watch.times()).toBe(1)
    })

    it('still invalidates the shelf when the delete ends after the page is gone', async () => {
      const mock = stubApi(COMICS)
      const release = holdWrite(mock, '/api/items/s')
      const { unmount, client } = await open()
      await confirmDelete()
      unmount()
      expect(invalidated(client)).toBe(false)
      release()
      await waitFor(() => expect(invalidated(client)).toBe(true))
    })
  })

  describe('redo', () => {
    const redone = (url) =>
      url.endsWith('/redo') ? ok({ sitting_id: 's9', entry_id: 'e9' }) : null

    it('sends POST and goes to the sitting, without the shared busy flag', async () => {
      const mock = stubApi(COMICS, redone)
      const release = holdWrite(mock, '/redo')
      const { watch } = await open()
      await confirmRedo()
      expect(hideAll()).toBeEnabled()
      release()
      await waitFor(() =>
        expect(screen.getByTestId('where')).toHaveTextContent(
          '/admin/collection/add/s9',
        ),
      )
      expect(writes(mock)[0][1].method).toBe('POST')
      expect(writes(mock)[0][0]).toMatch(/\/api\/items\/s\/redo$/)
      await waitFor(() => expect(watch.times()).toBe(1))
    })

    it('a refusal says so, stays on the page and does NOT read again', async () => {
      stubApi(COMICS, (url) => (url.endsWith('/redo') ? refused() : null))
      const { watch } = await open()
      await confirmRedo()
      expect(await screen.findByRole('alert')).toHaveTextContent(REDO_FAILED)
      expect(screen.getByTestId('where').textContent).not.toMatch(/add/)
      expect(watch.times()).toBe(0)
    })

    it('a lost reply says the server is unreachable, stays and reads again once', async () => {
      stubApi(COMICS, (url) => url.endsWith('/redo') && offline())
      const { watch } = await open()
      await confirmRedo()
      expect(await screen.findByRole('alert')).toHaveTextContent(ACTION_ERROR)
      expect(screen.getByTestId('where').textContent).not.toMatch(/add/)
      await waitFor(() => expect(watch.times()).toBe(1))
    })
  })

  it('reads the items once on mount (baseline for the counts above)', async () => {
    const mock = stubApi(COMICS)
    await open()
    expect(itemReads(mock)).toHaveLength(1)
  })
})
