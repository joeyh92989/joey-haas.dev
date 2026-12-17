import '@testing-library/jest-dom'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ADMIN_KEYS } from '../../lib/adminQueries.js'
import { CountsProbe, serveCounts } from '../../testing/countsProbe.jsx'
import { renderWithAdminClient } from '../../testing/renderWithAdminClient.jsx'
import { axeViolations } from '../../lib/axe.test-util.js'
import { entry, fakeIntakeApi } from '../../lib/intake.test-util.js'
import { watchItemsInvalidation } from '../../testing/watchItemsInvalidation.js'
import AddSection from './AddSection.jsx'

const media = { phone: false }
vi.mock('../../lib/useMediaQuery.js', () => ({
  useMediaQuery: (query) => query === '(max-width: 900px)' && media.phone,
}))

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>
}

let lastClient = null

function renderAt(area = 'shelf', onAdded = vi.fn()) {
  const home = area === 'closet' ? '/admin/closet' : '/admin/collection'
  ;({ client: lastClient } = renderWithAdminClient(
    <MemoryRouter initialEntries={[home]}>
      <Routes>
        <Route
          path={home}
          element={
            <AddSection area={area} onAdded={onAdded}>
              <p>the grid</p>
            </AddSection>
          }
        />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  ))
  return onAdded
}

/** AddSection under a stand-in badge reading one admin key (#1080). */
function renderBadged(
  area,
  field,
  queryKey = ADMIN_KEYS.intakeCounts,
  pick = (body) => body[field],
) {
  const home = area === 'closet' ? '/admin/closet' : '/admin/collection'
  return renderWithAdminClient(
    <MemoryRouter initialEntries={[home]}>
      <Routes>
        <Route
          element={
            <CountsProbe queryKey={queryKey} pick={pick} label="Add badge" />
          }
        >
          <Route
            path={home}
            element={
              <AddSection area={area}>
                <p>the grid</p>
              </AddSection>
            }
          />
          <Route path="*" element={<Where />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

const result = (kind, id, title, extra = {}) => ({
  kind,
  external_source: { comic: 'comicvine', game: 'igdb', movie: 'tmdb' }[kind],
  external_id: id,
  title,
  year: 2012,
  thumbnail_url: null,
  owned_item_id: null,
  ...extra,
})

const SAGA = {
  results: [
    result('comic', 'cv-1', 'Saga'),
    result('game', 'ig-9', 'SaGa Frontier', { year: 2021 }),
    result('comic', 'cv-7', 'Saga of the Swamp Thing', {
      owned_item_id: 'item-7',
    }),
  ],
  sources: [
    { kind: 'game', state: 'ok', reason: null },
    {
      kind: 'movie',
      state: 'busy',
      reason: 'tmdb is busy; try again in a moment',
    },
    { kind: 'comic', state: 'ok', reason: null },
    {
      kind: 'boardgame',
      state: 'not_configured',
      reason: 'BGG unavailable: it needs a registered app',
    },
  ],
}

async function search(user, query = 'saga') {
  const field = await screen.findByRole('searchbox', { name: 'Add' })
  await user.type(field, `${query}{Enter}`)
  return field
}

afterEach(() => {
  media.phone = false
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('AddSection on the shelf', () => {
  it('searches every source on submit and labels each result with its kind', async () => {
    const user = userEvent.setup()
    const api = fakeIntakeApi({ search: () => SAGA })
    renderAt()
    await search(user)
    const list = await screen.findByRole('list', { name: 'Results for “saga”' })
    const rows = within(list).getAllByRole('listitem')
    expect(
      rows.map((row) => row.querySelector('.intake-result-kind').textContent),
    ).toEqual(['Comic', 'Game', 'Comic'])
    // An owned result links to it instead of adding it twice.
    const owned = rows[2]
    expect(
      within(owned).getByRole('link', { name: /On shelf/ }),
    ).toHaveAttribute('href', '/admin/collection/item-7')
    expect(within(owned).queryByRole('button', { name: /^Add/ })).toBeNull()
    expect(api.calls('GET', /\/api\/intake\/search/)[0].url).toBe(
      '/api/intake/search?area=shelf&query=saga',
    )
    // Per-source states, in words; a source with no credentials is a
    // disabled way in with its reason (AC 11).
    // Movie and Board game have no list to find them in, so Add says
    // nothing of their sources (#493).
    expect(screen.queryByText(/Movie: tmdb/)).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Search Board game' }),
    ).toBeNull()
    expect(await axeViolations(document.querySelector('.intake-add'))).toEqual(
      [],
    )
  })

  it('adds a result through the commit service from the drawer', async () => {
    const user = userEvent.setup()
    const api = fakeIntakeApi({ search: () => SAGA })
    const onAdded = renderAt()
    await search(user)
    const add = await screen.findByRole('button', { name: 'Add Saga' })
    await user.click(add)
    const drawer = screen.getByRole('complementary', { name: 'Saga' })
    expect(within(drawer).getByText('Comic · comicvine')).toBeInTheDocument()
    await user.type(within(drawer).getByLabelText('Issues owned'), '1-6')
    await user.click(
      within(drawer).getByRole('button', { name: 'Add to shelf' }),
    )
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull())
    const [sent] = api.calls('POST', /\/api\/intake\/add$/)
    expect(sent.body).toMatchObject({
      kind: 'comic',
      chosen: { external_id: 'cv-1', title: 'Saga' },
      payload: { issues_owned: '1-6' },
    })
    expect(sent.body.today).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(onAdded).toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent('Saga added, private')
    // Private, and what publishing does, with a way to open it (#490).
    expect(
      screen.getByText(/not on the public site until you publish/, {
        selector: '.intake-notice',
      }),
    ).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'Open it to publish' }),
    ).toHaveAttribute('href', '/admin/shelf/comics/item-new')
    // The results close once the item is in (#494); the bar is ready.
    expect(screen.getByRole('searchbox')).toHaveValue('')
    expect(screen.queryByRole('list', { name: /Results/ })).toBeNull()
  })

  it('sends one request id per add action and reuses it when the add is retried', async () => {
    const user = userEvent.setup()
    let calls = 0
    const api = fakeIntakeApi({
      search: () => SAGA,
      add: () =>
        ++calls === 1
          ? { status: 500, body: { detail: 'timed out' } }
          : { status: 201, body: { added: 1, issues_added: 0 } },
    })
    renderAt()
    await search(user)
    await user.click(await screen.findByRole('button', { name: 'Add Saga' }))
    const addToShelf = () =>
      screen.getByRole('button', { name: 'Add to shelf' })
    await user.click(addToShelf())
    await waitFor(() => expect(calls).toBe(1))
    await user.click(
      await screen.findByRole('button', { name: 'Add to shelf' }),
    )
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull())
    // The results closed once Saga was in; search again for another add.
    await search(user)
    await user.click(await screen.findByRole('button', { name: 'Add Saga' }))
    await user.click(addToShelf())
    await waitFor(() => expect(calls).toBe(3))
    const [one, two, three] = api
      .calls('POST', /\/api\/intake\/add$/)
      .map((call) => call.body.request_id)
    expect(one).toMatch(/^[0-9a-f-]{36}$/)
    expect(two).toBe(one)
    expect(three).not.toBe(one)
  })

  it('says how many issues an owned series gained', async () => {
    const user = userEvent.setup()
    fakeIntakeApi({
      search: () => SAGA,
      add: () => ({
        status: 200,
        body: {
          added: 0,
          already_owned: 0,
          issues_added: 2,
          created: [],
          garment_id: null,
        },
      }),
    })
    renderAt()
    await search(user)
    await user.click(await screen.findByRole('button', { name: 'Add Saga' }))
    const drawer = screen.getByRole('complementary', { name: 'Saga' })
    await user.type(within(drawer).getByLabelText('Issues owned'), '3-4')
    await user.click(
      within(drawer).getByRole('button', { name: 'Add to shelf' }),
    )
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull())
    expect(screen.getByRole('status')).toHaveTextContent(
      'Added 2 issues to Saga',
    )
  })

  it('closes on Escape, traps focus while open, and returns it to Add', async () => {
    const user = userEvent.setup()
    fakeIntakeApi({ search: () => SAGA })
    renderAt()
    await search(user)
    const add = await screen.findByRole('button', { name: 'Add SaGa Frontier' })
    await user.click(add)
    const drawer = screen.getByRole('complementary', { name: 'SaGa Frontier' })
    expect(drawer).toContainElement(document.activeElement)
    const cancel = within(drawer).getByRole('button', { name: 'Cancel' })
    cancel.focus()
    await user.tab()
    expect(drawer).toContainElement(document.activeElement)
    await user.tab({ shift: true })
    expect(cancel).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(add).toHaveFocus()
  })

  it('keeps a search with no match as typed: a manual row', async () => {
    const user = userEvent.setup()
    const api = fakeIntakeApi()
    renderAt()
    await search(user, 'Heat')
    expect(await screen.findByText('No match for “Heat”.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Keep as typed Game' }))
    const drawer = screen.getByRole('complementary', { name: 'Heat' })
    expect(within(drawer).getByLabelText('Title')).toHaveValue('Heat')
    await user.click(
      within(drawer).getByRole('button', { name: 'Add to shelf' }),
    )
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull())
    const [sent] = api.calls('POST', /\/api\/intake\/add$/)
    expect(sent.body).toMatchObject({
      kind: 'game',
      chosen: null,
      payload: { title: 'Heat' },
    })
  })

  it('does not offer a kind with no list to find it in (#493)', async () => {
    const user = userEvent.setup()
    fakeIntakeApi({ search: () => SAGA })
    renderAt()
    await search(user, 'Wingspan')
    const keep = await screen.findByRole('group', { name: 'Keep as typed' })
    expect(
      within(keep)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Keep as typed Game', 'Keep as typed Comic'])
  })

  it('adds and searches again: the bar cleared and focused', async () => {
    const user = userEvent.setup()
    fakeIntakeApi({ search: () => SAGA })
    renderAt()
    const field = await search(user)
    await user.click(await screen.findByRole('button', { name: 'Add Saga' }))
    await user.click(
      screen.getByRole('button', { name: 'Add and search again' }),
    )
    await waitFor(() => expect(field).toHaveFocus())
    expect(field).toHaveValue('')
    expect(screen.queryByRole('list', { name: /Results/ })).toBeNull()
  })

  it('shows the write path’s refusal beside its field and stays open', async () => {
    const user = userEvent.setup()
    fakeIntakeApi({
      search: () => SAGA,
      add: () => ({
        status: 422,
        body: {
          detail: 'Issue ranges run low to high',
          refused: [
            {
              entry_id: 'x',
              field: 'issues_owned',
              message: 'Issue ranges run low to high',
            },
          ],
        },
      }),
    })
    renderAt()
    await search(user)
    await user.click(await screen.findByRole('button', { name: 'Add Saga' }))
    await user.click(screen.getByRole('button', { name: 'Add to shelf' }))
    const drawer = screen.getByRole('complementary', { name: 'Saga' })
    expect(
      await within(drawer).findByText('Issue ranges run low to high'),
    ).toBeInTheDocument()
    expect(within(drawer).getByLabelText('Issues owned')).toHaveAttribute(
      'aria-invalid',
      'true',
    )
  })

  it('says why when the refusal names a field the drawer does not draw', async () => {
    const user = userEvent.setup()
    fakeIntakeApi({
      search: () => SAGA,
      add: () => ({
        status: 422,
        body: {
          detail: 'Year must be a four-digit year',
          refused: [
            {
              entry_id: 'x',
              field: 'year',
              message: 'Year must be a four-digit year',
            },
          ],
        },
      }),
    })
    renderAt()
    await search(user)
    await user.click(await screen.findByRole('button', { name: 'Add Saga' }))
    await user.click(screen.getByRole('button', { name: 'Add to shelf' }))
    const drawer = screen.getByRole('complementary', { name: 'Saga' })
    expect(await within(drawer).findByRole('alert')).toHaveTextContent(
      'Year must be a four-digit year',
    )
  })

  it('is a modal bottom sheet below 900px', async () => {
    media.phone = true
    // jsdom has no showModal; the sheet is a native modal dialog (Sheet).
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute('open', '')
    }
    onTestFinished(() => delete HTMLDialogElement.prototype.showModal)
    const user = userEvent.setup()
    fakeIntakeApi({ search: () => SAGA })
    renderAt()
    await search(user)
    await user.click(await screen.findByRole('button', { name: 'Add Saga' }))
    const drawer = screen.getByRole('dialog', { name: 'Saga' })
    expect(drawer.tagName).toBe('DIALOG')
    expect(drawer).toHaveAttribute('open')
    expect(drawer).toHaveClass('intake-drawer-sheet')
  })

  it('shows an unfinished sitting as one line with Resume', async () => {
    fakeIntakeApi({
      sittings: [
        {
          id: 's1',
          area: 'shelf',
          kind: 'comic',
          label: 'Longbox 1',
          entries: [
            entry('e1', 'check'),
            entry('e2', 'exact'),
            entry('e3', 'exact'),
          ],
        },
      ],
    })
    renderAt()
    const line = await screen.findByText(/is unfinished/)
    expect(line).toHaveTextContent(
      'Longbox 1 is unfinished · 1 to check, 2 ready',
    )
    expect(
      screen.getByRole('link', { name: 'Resume Longbox 1' }),
    ).toHaveAttribute('href', '/admin/collection/add/s1')
    // Resume and Discard sit together at the right of the line (#676).
    expect(
      screen.getByRole('link', { name: 'Resume Longbox 1' }).parentElement,
    ).toBe(
      screen.getByRole('button', { name: 'Discard Longbox 1' }).parentElement,
    )
    expect(screen.getByText('the grid')).toBeInTheDocument()
  })

  it('discards the one unfinished sitting after a confirm naming what goes', async () => {
    const user = userEvent.setup()
    const api = fakeIntakeApi({
      sittings: [
        {
          id: 's1',
          area: 'shelf',
          kind: 'comic',
          label: 'Comic · Nov 11, 7:42 PM',
          entries: [entry('e1', 'check'), entry('e2', 'exact')],
        },
      ],
    })
    renderAt()
    await user.click(
      await screen.findByRole('button', {
        name: 'Discard Comic · Nov 11, 7:42 PM',
      }),
    )
    expect(
      screen.getByText(
        'Discard Comic · Nov 11, 7:42 PM? Its 2 entries go with it.',
      ),
    ).toBeInTheDocument()
    expect(api.calls('DELETE', /sittings\/s1$/)).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: 'Yes, discard' }))

    await waitFor(() =>
      expect(screen.queryByText(/is unfinished/)).not.toBeInTheDocument(),
    )
    expect(screen.queryByText(/Discard/)).not.toBeInTheDocument()
    expect(api.calls('DELETE', /sittings\/s1$/)).toHaveLength(1)
  })

  it('has the Add badge follow a discarded sitting (#1080)', async () => {
    const user = userEvent.setup()
    fakeIntakeApi({
      sittings: [
        {
          id: 's1',
          area: 'shelf',
          kind: 'comic',
          label: 'Comic · Nov 11, 7:42 PM',
          entries: [entry('e1', 'check')],
        },
      ],
    })
    let unfinished = 1
    serveCounts({
      '/api/intake/counts': () => ({ shelf: unfinished, closet: 0 }),
    })
    renderBadged('shelf', 'shelf')
    const badge = await screen.findByLabelText('Add badge')
    await waitFor(() => expect(badge).toHaveTextContent('1'))
    await user.click(
      await screen.findByRole('button', {
        name: 'Discard Comic · Nov 11, 7:42 PM',
      }),
    )
    unfinished = 0
    await user.click(screen.getByRole('button', { name: 'Yes, discard' }))
    await waitFor(() => expect(badge).toHaveTextContent('0'))
  })

  it('has the Add badge follow a sitting started from a file (#1080)', async () => {
    const user = userEvent.setup()
    fakeIntakeApi()
    let unfinished = 0
    serveCounts({
      '/api/intake/counts': () => ({ shelf: 0, closet: unfinished }),
    })
    renderBadged('closet', 'closet')
    const badge = await screen.findByLabelText('Add badge')
    await waitFor(() => expect(badge).toHaveTextContent('0'))
    await screen.findByRole('button', { name: 'Add from a file' })
    unfinished = 1
    await user.upload(
      screen.getByLabelText('Seed file'),
      new File(['a,b'], 'closet.csv', { type: 'text/csv' }),
    )
    await screen.findByTestId('where')
    await waitFor(() => expect(badge).toHaveTextContent('1'))
  })

  it('has the shelf rows follow an add (#1080)', async () => {
    const user = userEvent.setup()
    fakeIntakeApi({ search: () => SAGA })
    const rows = [{ id: 'a' }]
    serveCounts({ '/api/items': () => [...rows] })
    renderBadged('shelf', 'shelf', ADMIN_KEYS.items, (body) => body.length)
    const badge = await screen.findByLabelText('Add badge')
    await waitFor(() => expect(badge).toHaveTextContent('1'))
    await search(user)
    await user.click(await screen.findByRole('button', { name: 'Add Saga' }))
    rows.push({ id: 'b' })
    await user.click(
      within(screen.getByRole('complementary', { name: 'Saga' })).getByRole(
        'button',
        { name: 'Add to shelf' },
      ),
    )
    await waitFor(() => expect(badge).toHaveTextContent('2'))
  })

  it('reads the items once per add, and again for an issues-only add', async () => {
    const user = userEvent.setup()
    let added = 1
    let issues = 0
    fakeIntakeApi({
      search: () => SAGA,
      add: () => ({
        status: 200,
        body: {
          added,
          already_owned: 0,
          issues_added: issues,
          created: [],
          garment_id: null,
        },
      }),
    })
    let reads = 0
    serveCounts({
      '/api/items': () => {
        reads += 1
        return []
      },
    })
    renderBadged('shelf', 'shelf', ADMIN_KEYS.items, (body) => body.length)
    await waitFor(() => expect(reads).toBe(1))
    const addOne = async (issuesOwned) => {
      await search(user)
      await user.click(await screen.findByRole('button', { name: 'Add Saga' }))
      const drawer = screen.getByRole('complementary', { name: 'Saga' })
      await user.type(
        within(drawer).getByLabelText('Issues owned'),
        issuesOwned,
      )
      await user.click(
        within(drawer).getByRole('button', { name: 'Add to shelf' }),
      )
      await waitFor(() =>
        expect(screen.queryByRole('complementary')).toBeNull(),
      )
    }
    await addOne('1-6')
    await waitFor(() => expect(reads).toBe(2))
    added = 0
    issues = 2
    await addOne('3-4')
    await waitFor(() => expect(reads).toBe(3))
  })

  it('keeps the sitting on Keep it', async () => {
    const user = userEvent.setup()
    fakeIntakeApi({
      sittings: [{ id: 's1', area: 'shelf', kind: 'comic', label: 'Box' }],
    })
    renderAt()
    await user.click(await screen.findByRole('button', { name: 'Discard Box' }))
    expect(
      screen.getByText('Discard Box? It has no photos or entries.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Keep it' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Keep it' }))
    expect(screen.getByRole('button', { name: 'Discard Box' })).toHaveFocus()
    expect(screen.getByText(/is unfinished/)).toHaveTextContent(
      'Box is unfinished',
    )
  })

  it('names a sitting with no label as Untitled batch', async () => {
    fakeIntakeApi({ sittings: [{ id: 's1', area: 'shelf', kind: 'game' }] })
    renderAt()
    expect(await screen.findByText(/is unfinished/)).toHaveTextContent(
      'Untitled batch is unfinished',
    )
  })

  it('offers no Discard on the line for several sittings', async () => {
    const sitting = (id) => ({ id, area: 'shelf', kind: 'comic', label: 'X' })
    fakeIntakeApi({ sittings: [sitting('s1'), sitting('s2')] })
    renderAt()
    await screen.findByText(/are unfinished/)
    expect(screen.queryByRole('button', { name: /Discard/ })).toBeNull()
  })

  it('counts several unfinished sittings and links to the list', async () => {
    const sitting = (id) => ({
      id,
      area: 'shelf',
      kind: 'comic',
      label: 'Comic · Nov 11',
      entries: [entry(`e${id}`, 'check')],
    })
    fakeIntakeApi({ sittings: [sitting('s1'), sitting('s2')] })
    renderAt()
    const line = await screen.findByText(/are unfinished/)
    expect(line).toHaveTextContent('2 batches are unfinished')
    expect(
      screen.getByRole('link', { name: /See them on the Add page/ }),
    ).toHaveAttribute('href', '/admin/collection/add')
    expect(screen.queryByText('Comic · Nov 11')).not.toBeInTheDocument()
  })

  it('sends ▤ Photos to the Add page to choose a kind', async () => {
    const user = userEvent.setup()
    fakeIntakeApi()
    renderAt()
    expect(
      await screen.findByRole('button', { name: /Scan a barcode/ }),
    ).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Add from photos' }))
    expect(await screen.findByTestId('where')).toHaveTextContent(
      '/admin/collection/add',
    )
  })
})

describe('AddSection in the Closet', () => {
  it('shows a word on every add-bar button, never a glyph alone (#495)', async () => {
    fakeIntakeApi()
    renderAt('closet')
    const bar = (await screen.findByRole('textbox', { name: 'Add' })).closest(
      'form',
    )
    for (const button of within(bar).getAllByRole('button')) {
      const visible = [...button.childNodes]
        .filter(
          (node) => node.nodeType === 3 || !node.hasAttribute?.('aria-hidden'),
        )
        .map((node) => node.textContent)
        .join('')
        .trim()
      expect(visible, button.outerHTML).not.toBe('')
    }
  })

  it('types a piece by hand: no search, the garment’s fields', async () => {
    const user = userEvent.setup()
    const api = fakeIntakeApi()
    const onAdded = renderAt('closet')
    const field = await screen.findByRole('textbox', { name: 'Add' })
    expect(field).toHaveAttribute('placeholder', 'Add a piece')
    await user.type(field, 'Navy blazer{Enter}')
    const drawer = screen.getByRole('complementary', { name: 'Navy blazer' })
    expect(within(drawer).getByLabelText('Name')).toHaveValue('Navy blazer')
    await user.click(
      within(drawer).getByRole('button', { name: 'Add to closet' }),
    )
    await waitFor(() => expect(onAdded).toHaveBeenCalled())
    await waitFor(() => expect(field).toHaveValue(''))
    expect(field).toHaveFocus()
    expect(api.calls('GET', /\/api\/intake\/search/)).toEqual([])
    expect(api.calls('POST', /\/api\/intake\/add$/)[0].body).toMatchObject({
      kind: 'garment',
      chosen: null,
      payload: { name: 'Navy blazer' },
    })
  })

  it('keeps the typed text when nothing was added (a duplicate)', async () => {
    const user = userEvent.setup()
    fakeIntakeApi({
      add: () => ({
        status: 201,
        body: { added: 0, already_owned: 1, issues_added: 0, created: [] },
      }),
    })
    renderAt('closet')
    const field = await screen.findByRole('textbox', { name: 'Add' })
    await user.type(field, 'Navy blazer{Enter}')
    const drawer = screen.getByRole('complementary', { name: 'Navy blazer' })
    await user.click(
      within(drawer).getByRole('button', { name: 'Add to closet' }),
    )
    await waitFor(() =>
      expect(
        screen.queryByRole('complementary', { name: 'Navy blazer' }),
      ).not.toBeInTheDocument(),
    )
    expect(field).toHaveValue('Navy blazer')
  })

  it('goes straight to Shoot from ▤ Photos: the closet has one photo kind', async () => {
    const user = userEvent.setup()
    const api = fakeIntakeApi()
    renderAt('closet')
    await user.click(
      await screen.findByRole('button', { name: 'Add from photos' }),
    )
    expect(await screen.findByTestId('where')).toHaveTextContent(
      '/admin/closet/add/new-1',
    )
    expect(api.calls('POST', /\/api\/intake\/sittings$/)[0].body).toMatchObject(
      {
        area: 'closet',
        kind: 'garment',
      },
    )
  })

  describe('From a file (the closet)', () => {
    const csv = (name = 'seed.csv', size) => {
      const file = new File(['source,name,still_owned\n'], name, {
        type: 'text/csv',
      })
      if (size) Object.defineProperty(file, 'size', { value: size })
      return file
    }

    it('is offered in the closet only', async () => {
      fakeIntakeApi()
      renderAt('shelf')
      await screen.findByRole('searchbox', { name: 'Add' })
      expect(
        screen.queryByRole('button', { name: 'Add from a file' }),
      ).toBeNull()
    })

    it('starts a sitting, sends the file into it and opens it', async () => {
      const user = userEvent.setup()
      const api = fakeIntakeApi()
      renderAt('closet')
      await screen.findByRole('button', { name: 'Add from a file' })
      await user.upload(screen.getByLabelText('Seed file'), csv())
      expect(await screen.findByTestId('where')).toHaveTextContent(
        '/admin/closet/add/new-1',
      )
      expect(
        api.calls('POST', /\/api\/intake\/sittings$/)[0].body,
      ).toMatchObject({ area: 'closet', kind: 'garment' })
      expect(api.calls('POST', /sittings\/new-1\/file$/)).toHaveLength(1)
    })

    it('says why a file is refused and leaves no empty sitting behind', async () => {
      const user = userEvent.setup()
      const api = fakeIntakeApi({
        file: () => ({
          status: 422,
          body: { detail: 'That file has no header row naming source' },
        }),
      })
      renderAt('closet')
      await screen.findByRole('button', { name: 'Add from a file' })
      await user.upload(screen.getByLabelText('Seed file'), csv())
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'That file has no header row naming source',
      )
      expect(api.calls('DELETE', /sittings\/new-1$/)).toHaveLength(1)
      expect(screen.queryByTestId('where')).toBeNull()
    })

    it('refuses a file over the limit without sending it', async () => {
      const user = userEvent.setup()
      const api = fakeIntakeApi()
      renderAt('closet')
      await screen.findByRole('button', { name: 'Add from a file' })
      await user.upload(
        screen.getByLabelText('Seed file'),
        csv('big.csv', 5 * 1024 * 1024),
      )
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'big.csv is over 1024 KB',
      )
      expect(api.calls('POST', /\/api\/intake\/sittings$/)).toEqual([])
    })
  })

  describe('From links (the closet)', () => {
    const open = async (user) => {
      await user.click(
        await screen.findByRole('button', { name: 'Add from product links' }),
      )
      return screen.getByRole('textbox', {
        name: 'Product links, one per line',
      })
    }

    it('is offered in the closet only', async () => {
      fakeIntakeApi()
      renderAt('shelf')
      await screen.findByRole('searchbox', { name: 'Add' })
      expect(
        screen.queryByRole('button', { name: 'Add from product links' }),
      ).toBeNull()
    })

    it('starts a sitting, sends the links one per line and opens it', async () => {
      const user = userEvent.setup()
      const api = fakeIntakeApi()
      renderAt('closet')
      const box = await open(user)
      await user.type(
        box,
        'https://a.test/products/x{Enter}{Enter}https://b.test/products/y',
      )
      await user.click(screen.getByRole('button', { name: 'Read the links' }))
      expect(await screen.findByTestId('where')).toHaveTextContent(
        '/admin/closet/add/new-1',
      )
      expect(
        api.calls('POST', /\/api\/intake\/sittings$/)[0].body,
      ).toMatchObject({ area: 'closet', kind: 'garment' })
      expect(api.calls('POST', /sittings\/new-1\/links$/)[0].body).toEqual({
        urls: ['https://a.test/products/x', 'https://b.test/products/y'],
      })
    })

    it('has the Add badge follow a sitting started from links (#1080)', async () => {
      const user = userEvent.setup()
      fakeIntakeApi()
      let unfinished = 0
      serveCounts({
        '/api/intake/counts': () => ({ shelf: 0, closet: unfinished }),
      })
      renderBadged('closet', 'closet')
      const badge = await screen.findByLabelText('Add badge')
      await waitFor(() => expect(badge).toHaveTextContent('0'))
      const box = await open(user)
      await user.type(box, 'https://a.test/products/x')
      unfinished = 1
      await user.click(screen.getByRole('button', { name: 'Read the links' }))
      await screen.findByTestId('where')
      await waitFor(() => expect(badge).toHaveTextContent('1'))
    })

    it('reads a link typed into the bar as one pasted link', async () => {
      const user = userEvent.setup()
      const api = fakeIntakeApi()
      renderAt('closet')
      await user.type(
        await screen.findByRole('textbox', { name: 'Add' }),
        'https://a.test/products/x{Enter}',
      )
      expect(await screen.findByTestId('where')).toHaveTextContent(
        '/admin/closet/add/new-1',
      )
      expect(api.calls('POST', /sittings\/new-1\/links$/)[0].body).toEqual({
        urls: ['https://a.test/products/x'],
      })
    })

    it('says why nothing was taken and leaves no empty sitting behind', async () => {
      const user = userEvent.setup()
      const api = fakeIntakeApi({
        links: () => ({
          status: 422,
          body: { detail: 'Paste product addresses that start with https://' },
        }),
      })
      renderAt('closet')
      await user.type(await open(user), 'hello')
      await user.click(screen.getByRole('button', { name: 'Read the links' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Paste product addresses that start with https://',
      )
      expect(api.calls('DELETE', /sittings\/new-1$/)).toHaveLength(1)
      expect(screen.queryByTestId('where')).toBeNull()
    })

    it('refuses more links than the server reads without sending them', async () => {
      const user = userEvent.setup()
      const api = fakeIntakeApi()
      renderAt('closet')
      const box = await open(user)
      await user.click(box)
      await user.paste(
        Array.from(
          { length: 11 },
          (_, i) => `https://a.test/products/${i}`,
        ).join('\n'),
      )
      await user.click(screen.getByRole('button', { name: 'Read the links' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Paste at most 10 links at a time',
      )
      expect(api.calls('POST', /\/api\/intake\/sittings$/)).toEqual([])
    })
  })
})

describe('AddSection after a lost reply (#1082)', () => {
  it('a lost add reply on the shelf still reads the items again', async () => {
    const user = userEvent.setup()
    fakeIntakeApi({ search: () => SAGA })
    const inner = globalThis.fetch
    vi.stubGlobal('fetch', (url, init) => {
      if (String(url).endsWith('/api/intake/add')) {
        return Promise.reject(new Error('offline'))
      }
      return inner(url, init)
    })
    renderAt()
    const watch = watchItemsInvalidation(lastClient)
    await search(user)
    await user.click(await screen.findByRole('button', { name: 'Add Saga' }))
    const drawer = screen.getByRole('complementary', { name: 'Saga' })
    await user.click(
      within(drawer).getByRole('button', { name: 'Add to shelf' }),
    )
    expect(await screen.findByText(/did not answer/)).toBeInTheDocument()
    expect(watch.times()).toBe(1)
  })

  it('a lost add reply in the closet leaves the items read alone', async () => {
    const user = userEvent.setup()
    fakeIntakeApi()
    const inner = globalThis.fetch
    vi.stubGlobal('fetch', (url, init) => {
      if (String(url).endsWith('/api/intake/add')) {
        return Promise.reject(new Error('offline'))
      }
      return inner(url, init)
    })
    renderAt('closet')
    const watch = watchItemsInvalidation(lastClient)
    const field = await screen.findByRole('textbox', { name: 'Add' })
    await user.type(field, 'Navy blazer{Enter}')
    const drawer = screen.getByRole('complementary', { name: 'Navy blazer' })
    await user.click(
      within(drawer).getByRole('button', { name: 'Add to closet' }),
    )
    expect(await screen.findByText(/did not answer/)).toBeInTheDocument()
    expect(watch.times()).toBe(0)
  })
})
