import '@testing-library/jest-dom'
import { lazy } from 'react'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import {
  MemoryRouter,
  Navigate,
  Route,
  Routes,
  useNavigate,
  useOutletContext,
} from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import RootLayout from './RootLayout.jsx'
import AdminLayout from './AdminLayout.jsx'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'

function renderAt(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <RootLayout />
    </MemoryRouter>,
  )
}

/** The toggle is labelled by its action, and named for the theme it switches to. */
function toggle(target) {
  return screen.getByRole('button', { name: `Switch to ${target} theme` })
}

beforeEach(() => {
  localStorage.clear()
  delete document.documentElement.dataset.theme
})

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('RootLayout theme toggle', () => {
  it('defaults to dark when nothing is stored', () => {
    renderAt()
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(toggle('light')).toHaveTextContent('Switch to light')
  })

  it('restores a stored preference', () => {
    localStorage.setItem('theme', 'light')
    renderAt()
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(toggle('dark')).toHaveTextContent('Switch to dark')
  })

  // A stray value must not leave the page on a theme with no token block.
  it('falls back to dark when the stored value is not a theme', () => {
    localStorage.setItem('theme', 'solarized')
    renderAt()
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('flips the theme on click and persists the choice', () => {
    renderAt()

    fireEvent.click(toggle('light'))

    expect(document.documentElement.dataset.theme).toBe('light')
    expect(localStorage.getItem('theme')).toBe('light')
    expect(toggle('dark')).toBeInTheDocument()
  })

  // Nothing is stored until the visitor chooses: writing the default on mount
  // would pin everyone to it if the default ever changed.
  it('does not persist a theme the visitor never chose', () => {
    renderAt()
    expect(localStorage.getItem('theme')).toBeNull()
  })

  // Storage throws outright in some private-browsing modes. An uncaught throw
  // here would blank the layout on every route.
  it('still renders and toggles when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })

    renderAt()
    expect(document.documentElement.dataset.theme).toBe('dark')

    fireEvent.click(toggle('light'))
    expect(document.documentElement.dataset.theme).toBe('light')
  })
})

describe('RootLayout masthead on Daily', () => {
  it('marks My Shelf current on /daily (#192)', () => {
    renderAt('/daily')
    const nav = screen.getByRole('navigation', { name: 'Site' })
    expect(within(nav).getByRole('link', { name: 'My Shelf' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })
})

describe('RootLayout page widths', () => {
  function pageClass(path) {
    const { container } = renderAt(path)
    return container.querySelector('main').className
  }

  // The tracker pages break out to 75rem; everything nested under one too.
  it.each(['/shelf', '/shelf/abc', '/shelf/year/2026', '/daily'])(
    'widens %s',
    (path) => {
      expect(pageClass(path)).toBe('page page-wide')
    },
  )

  // Cards and columns take the masthead's 75rem measure.
  it.each(['/', '/about', '/projects', '/about/'])(
    'gives %s the content width',
    (path) => {
      expect(pageClass(path)).toBe('page page-content')
    },
  )

  // Prose keeps the reading column, including pages nested under a content
  // route's path.
  it.each(['/now', '/colophon', '/about/x'])(
    'keeps %s to the reading column',
    (path) => {
      expect(pageClass(path)).toBe('page')
    },
  )
})

describe('RootLayout outlet context', () => {
  // #646: a slow mount-time check must not undo a sign-out AdminLayout reported.
  it('keeps the sign-out /admin reported and sends no quiet check after it (#646, #952)', async () => {
    let answerQuiet
    vi.stubGlobal(
      'fetch',
      vi.fn((url) => {
        const path = String(url)
        if (path.includes('/api/auth/me?quiet=1'))
          return new Promise((done) => {
            answerQuiet = () =>
              done({
                ok: true,
                status: 200,
                json: async () => ({ signed_in: true }),
              })
          })
        if (path.includes('/api/auth/me'))
          return Promise.resolve({
            ok: false,
            status: 401,
            json: async () => ({}),
          })
        return Promise.resolve({
          ok: false,
          status: 404,
          json: async () => ({}),
        })
      }),
    )
    try {
      renderWithAdminClient(
        <MemoryRouter initialEntries={['/admin']}>
          <Routes>
            <Route element={<RootLayout />}>
              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<p>admin page</p>} />
              </Route>
              <Route path="/" element={<p>public home</p>} />
            </Route>
          </Routes>
        </MemoryRouter>,
      )
      await screen.findByText(/sign in with google/i)
      fireEvent.click(
        screen
          .getAllByRole('link')
          .find((link) => link.getAttribute('href') === '/'),
      )
      await screen.findByText('public home')
      // The shell skipped the mount-time check, so there is no late answer to
      // overwrite the sign-out, and leaving does not ask again.
      expect(answerQuiet).toBeUndefined()
      const footer = within(screen.getByRole('contentinfo'))
      expect(footer.getByRole('link', { name: 'Sign in' })).toBeInTheDocument()
      expect(footer.queryByRole('link', { name: 'Admin' })).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  // #646: signing out in /admin must reach the public pages without a reload.
  it('shows Sign in on the public footer after signing out in /admin', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        const path = String(url)
        if (path.includes('/api/auth/logout') && init?.method === 'POST')
          return { ok: true, status: 204 }
        if (path.includes('/api/auth/me'))
          return {
            ok: true,
            status: 200,
            json: async () => ({ email: 'a@b.c', signed_in: true }),
          }
        return { ok: false, status: 404, json: async () => ({}) }
      }),
    )
    try {
      renderWithAdminClient(
        <MemoryRouter initialEntries={['/admin']}>
          <Routes>
            <Route element={<RootLayout />}>
              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<p>admin page</p>} />
              </Route>
              <Route path="/" element={<p>public home</p>} />
            </Route>
          </Routes>
        </MemoryRouter>,
      )
      fireEvent.click(await screen.findByRole('button', { name: /^Account/ }))
      fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }))
      await screen.findByText(/sign in with google/i)

      // The signed-out panel's link home is an SPA navigation, no reload.
      const home = screen
        .getAllByRole('link')
        .find((link) => link.getAttribute('href') === '/')
      fireEvent.click(home)
      await screen.findByText('public home')
      const footer = within(screen.getByRole('contentinfo'))
      expect(footer.getByRole('link', { name: 'Sign in' })).toBeInTheDocument()
      expect(footer.queryByRole('link', { name: 'Admin' })).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  function Probe() {
    const { signedIn, session } = useOutletContext()
    return (
      <p>
        signed in: {String(signedIn)}, session: {session}
      </p>
    )
  }

  describe('on a cold /admin load (#952)', () => {
    const meCalls = (spy) =>
      spy.mock.calls.filter(([url]) => String(url).includes('/api/auth/me'))

    function stub() {
      return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        const path = String(url)
        if (path.includes('/api/auth/me'))
          return new Response('{"signed_in":true,"email":"a@b.c"}', {
            status: 200,
          })
        return new Response('[]', { status: 200 })
      })
    }

    it('sends one /api/auth/me, AdminLayout asking and RootLayout leaving it', async () => {
      const spy = stub()
      renderWithAdminClient(
        <MemoryRouter initialEntries={['/admin']}>
          <Routes>
            <Route element={<RootLayout />}>
              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<p>admin page</p>} />
              </Route>
            </Route>
          </Routes>
        </MemoryRouter>,
      )
      await screen.findByText('admin page')
      expect(meCalls(spy)).toHaveLength(1)
      expect(String(meCalls(spy)[0][0])).not.toContain('quiet=1')
    })

    it('still checks the session when the visitor leaves the admin shell untold', async () => {
      const spy = stub()
      function Out() {
        const navigate = useNavigate()
        return <button onClick={() => navigate('/probe')}>leave</button>
      }
      render(
        <MemoryRouter initialEntries={['/admin']}>
          <Routes>
            <Route element={<RootLayout />}>
              <Route path="/admin" element={<Out />} />
              <Route path="/probe" element={<Probe />} />
            </Route>
          </Routes>
        </MemoryRouter>,
      )
      await screen.findByText('leave')
      expect(meCalls(spy)).toHaveLength(0)
      fireEvent.click(screen.getByText('leave'))
      expect(
        await screen.findByText('signed in: true, session: in'),
      ).toBeInTheDocument()
      expect(meCalls(spy)).toHaveLength(1)
    })
  })

  function renderProbe() {
    return render(
      <MemoryRouter initialEntries={['/probe']}>
        <Routes>
          <Route element={<RootLayout />}>
            <Route path="/probe" element={<Probe />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
  }

  // Routed pages read the session the layout already fetched, rather than
  // each asking /api/auth/me again.
  it('is false until the session check resolves ok, then true', async () => {
    let resolve
    vi.spyOn(globalThis, 'fetch').mockReturnValue(
      new Promise((done) => {
        resolve = done
      }),
    )

    renderProbe()
    expect(screen.getByText(/signed in: false/)).toBeInTheDocument()

    resolve(new Response('{}', { status: 200 }))
    expect(await screen.findByText(/signed in: true/)).toBeInTheDocument()
  })

  it('reports a session of checking, then in or out', async () => {
    let resolve
    vi.spyOn(globalThis, 'fetch').mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      }),
    )
    renderProbe()
    expect(
      screen.getByText('signed in: false, session: checking'),
    ).toBeInTheDocument()
    resolve(new Response('{"signed_in":true}', { status: 200 }))
    expect(
      await screen.findByText('signed in: true, session: in'),
    ).toBeInTheDocument()
  })

  it('reports a session of out when the check fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('{}', { status: 401 }),
    )
    renderProbe()
    expect(
      await screen.findByText('signed in: false, session: out'),
    ).toBeInTheDocument()
  })

  it('asks quietly, so a signed-out visitor gets no 401 in the console', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{"signed_in":false}', { status: 200 }))

    renderProbe()
    await waitFor(() => expect(spy).toHaveBeenCalled())
    expect(String(spy.mock.calls[0][0])).toContain('/api/auth/me?quiet=1')
    // A 200 that says signed_in: false is signed out.
    await Promise.resolve()
    expect(screen.getByText(/signed in: false/)).toBeInTheDocument()
  })

  it('is true for a quiet answer that says signed_in: true', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('{"email":"a@b.c","signed_in":true}', { status: 200 }),
    )
    renderProbe()
    expect(await screen.findByText(/signed in: true/)).toBeInTheDocument()
  })

  it('stays false when the session check fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('{}', { status: 401 }),
    )

    renderProbe()
    // Let the rejected check settle before asserting nothing changed.
    await Promise.resolve()
    expect(screen.getByText(/signed in: false/)).toBeInTheDocument()
  })
})

describe('RootLayout nav', () => {
  function navLabels() {
    return within(screen.getByRole('navigation'))
      .getAllByRole('link')
      .map((link) => link.textContent)
  }

  it('lists Home, About, Projects and My Shelf', () => {
    renderAt('/about')
    expect(navLabels()).toEqual(['Home', 'About', 'Projects', 'My Shelf'])
  })

  it('keeps My Shelf current on an item page', () => {
    renderAt('/shelf/abc')
    expect(
      within(screen.getByRole('navigation')).getByRole('link', {
        name: 'My Shelf',
      }),
    ).toHaveAttribute('aria-current', 'page')
  })
})

describe('RootLayout footer', () => {
  it('credits the current year and links the source', () => {
    renderAt('/about')
    const footer = screen.getByRole('contentinfo')
    expect(footer).toHaveTextContent(`© ${new Date().getFullYear()} Joey Haas`)
    expect(
      within(footer).getByRole('link', { name: 'Source' }),
    ).toHaveAttribute('href', 'https://github.com/joeyh92989/joey-haas.dev')
  })

  it('keeps the contact links and the sign-in door', () => {
    renderAt('/about')
    const footer = within(screen.getByRole('contentinfo'))
    expect(footer.getByRole('link', { name: 'GitHub' })).toBeInTheDocument()
    expect(footer.getByRole('link', { name: 'Sign in' })).toBeInTheDocument()
  })
})

describe('RootLayout admin routes', () => {
  // The admin shell brings its own frame, so the public one steps aside.
  it.each(['/admin', '/admin/collection/abc'])(
    'renders no masthead or footer on %s',
    (path) => {
      const { container } = renderAt(path)
      expect(container.querySelector('.mast')).toBeNull()
      expect(container.querySelector('.site-footer')).toBeNull()
      expect(container.firstChild).toHaveClass('site-admin')
      expect(screen.getByRole('link', { name: /skip to/i })).toBeInTheDocument()
    },
  )
})

describe('RootLayout masthead', () => {
  // One masthead everywhere: the tracker no longer gets a compact variant.
  it.each(['/', '/about', '/shelf', '/shelf/next'])(
    'is the same masthead on %s',
    (path) => {
      const { container } = renderAt(path)
      expect(container.querySelectorAll('.mast')).toHaveLength(1)
      expect(screen.getByRole('link', { name: /Joey Haas/ })).toHaveAttribute(
        'href',
        '/',
      )
    },
  )

  it('keeps My Shelf current on What’s next', () => {
    renderAt('/shelf/next')
    expect(screen.getByRole('link', { name: 'My Shelf' })).toHaveClass('active')
  })

  it('keeps the toggle outside the nav landmark', () => {
    renderAt('/shelf')
    const nav = screen.getByRole('navigation', { name: /site/i })
    // More is a disclosure of destinations, so it may live in the nav.
    expect(
      within(nav)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['More'])
  })
})

function Boom() {
  throw new Error('render failed')
}

function routedAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<RootLayout />}>
          <Route path="/" element={<h1>Home page</h1>} />
          <Route path="/about" element={<h1>About page</h1>} />
          <Route path="/broken" element={<Boom />} />
          <Route path="/old" element={<Navigate to="/about" replace />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('RootLayout route changes', () => {
  it('offers a skip link to the main content', () => {
    renderAt('/')
    const skip = screen.getByRole('link', { name: 'Skip to content' })
    expect(skip).toHaveAttribute('href', '#main')
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main')
  })

  it('leaves focus and scroll alone on the first page', () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    routedAt('/')
    expect(scroll).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.body)
  })

  it('scrolls to the top and focuses the new page heading', () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    routedAt('/')
    fireEvent.click(screen.getByRole('link', { name: 'About' }))
    const heading = screen.getByRole('heading', { name: 'About page' })
    expect(scroll).toHaveBeenCalledWith(0, 0)
    expect(document.activeElement).toBe(heading)
    expect(heading).toHaveAttribute('tabindex', '-1')
  })

  it('treats a redirect as part of the first load', () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    routedAt('/old')
    expect(screen.getByRole('heading', { name: 'About page' })).toBeVisible()
    expect(scroll).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.body)
  })

  it('keeps the chrome up when a page fails to render', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    routedAt('/broken')
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This page hit a problem',
    )
    expect(
      screen.getByRole('navigation', { name: /site/i }),
    ).toBeInTheDocument()
  })

  it('clears a page error on the next navigation', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    routedAt('/broken')
    fireEvent.click(screen.getByRole('link', { name: 'About' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(
      screen.getByRole('heading', { name: 'About page' }),
    ).toBeInTheDocument()
  })
})

describe('RootLayout analytics beacon', () => {
  let beacon

  beforeEach(() => {
    beacon = vi.fn(() => true)
    Object.defineProperty(navigator, 'sendBeacon', {
      value: beacon,
      configurable: true,
    })
  })

  afterEach(() => {
    delete navigator.sendBeacon
  })

  const paths = () => beacon.mock.calls.map(([, body]) => JSON.parse(body).path)
  const navTo = (name) =>
    fireEvent.click(
      within(screen.getByRole('navigation')).getByRole('link', { name }),
    )

  it('waits for the session check, then sends one per navigation', async () => {
    let resolve
    vi.spyOn(globalThis, 'fetch').mockReturnValue(
      new Promise((done) => {
        resolve = done
      }),
    )
    renderAt('/')
    await Promise.resolve()
    expect(beacon).not.toHaveBeenCalled()

    resolve(new Response('{}', { status: 401 }))
    await waitFor(() => expect(paths()).toEqual(['/']))
    navTo('About')
    navTo('Projects')
    expect(paths()).toEqual(['/', '/about', '/projects'])
  })

  it('counts a session check that throws as signed out', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      new TypeError('Failed to fetch'),
    )
    renderAt('/about')
    await waitFor(() => expect(paths()).toEqual(['/about']))
  })

  it('sends nothing for a signed-in visit', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('{}', { status: 200 }),
    )
    renderAt('/')
    expect(
      await screen.findByRole('link', { name: 'Admin' }),
    ).toBeInTheDocument()
    expect(beacon).not.toHaveBeenCalled()
  })
})

describe('RootLayout when the search chunk fails to load', () => {
  afterEach(() => {
    vi.doUnmock('../components/SearchDialog.jsx')
    vi.resetModules()
  })

  it('keeps the page and the Search button, and shows no dialog', async () => {
    vi.resetModules()
    vi.doMock('../components/SearchDialog.jsx', () => {
      throw new Error('chunk 404')
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { default: Layout } = await import('./RootLayout.jsx')
    render(
      <MemoryRouter initialEntries={['/about']}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="*" element={<p>page body</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    await waitFor(() => expect(error).toHaveBeenCalled())
    expect(screen.getByText('page body')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Search' })).toBeNull()
  })
})

describe('RootLayout site search', () => {
  // jsdom has no modal <dialog>; these stand in for the browser's.
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute('open')
    }
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, json: () => null }),
    )
  })

  afterEach(() => {
    delete HTMLDialogElement.prototype.showModal
    delete HTMLDialogElement.prototype.close
    vi.unstubAllGlobals()
  })

  function renderWithField(path = '/') {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<RootLayout />}>
            <Route path="*" element={<input aria-label="Field" />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
  }

  const searchBox = () => screen.queryByRole('combobox', { name: 'Search' })

  it.each([
    ['⌘K', { key: 'k', metaKey: true }],
    ['Ctrl+K', { key: 'k', ctrlKey: true }],
    ['/', { key: '/' }],
  ])('opens on %s', async (_, init) => {
    renderWithField()
    const event = new KeyboardEvent('keydown', {
      ...init,
      bubbles: true,
      cancelable: true,
    })
    act(() => {
      document.body.dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(true)
    expect(
      await screen.findByRole('combobox', { name: 'Search' }),
    ).toBeInTheDocument()
  })

  it('opens from the masthead button', async () => {
    renderWithField()
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    await waitFor(() => expect(searchBox()).toHaveFocus())
  })

  it('leaves / to a text field', () => {
    renderWithField()
    const field = screen.getByRole('textbox', { name: 'Field' })
    field.focus()
    const event = new KeyboardEvent('keydown', {
      key: '/',
      bubbles: true,
      cancelable: true,
    })
    act(() => {
      field.dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(false)
    expect(searchBox()).not.toBeInTheDocument()
  })

  // Back or forward while the dialog is open lands on a new page; the
  // dialog must not stay over it, nor hand focus to a removed element.
  it('closes when the route changes under it', async () => {
    function GoButton() {
      const navigate = useNavigate()
      return (
        <button type="button" onClick={() => navigate('/about')}>
          Go
        </button>
      )
    }
    const go = render(
      <MemoryRouter initialEntries={['/']}>
        <GoButton />
        <Routes>
          <Route element={<RootLayout />}>
            <Route path="*" element={<p>page</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    expect(
      await screen.findByRole('combobox', { name: 'Search' }),
    ).toBeInTheDocument()
    fireEvent.click(
      within(go.container).getByRole('button', { name: 'Go', hidden: true }),
    )
    expect(searchBox()).not.toBeInTheDocument()
  })

  it('does nothing on the admin routes', () => {
    renderWithField('/admin')
    act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'k',
          metaKey: true,
          bubbles: true,
        }),
      )
    })
    expect(searchBox()).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull()
  })
})

describe('RootLayout Suspense fallback', () => {
  it('hides the footer while a lazy route loads, so it cannot jump when the chunk lands (#978)', () => {
    const Pending = lazy(() => new Promise(() => {}))
    render(
      <MemoryRouter initialEntries={['/slow']}>
        <Routes>
          <Route element={<RootLayout />}>
            <Route path="slow" element={<Pending />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    const loading = screen.getByText('Loading…')
    expect(loading).toHaveAttribute('data-route-loading')
    // The rule keys on the marker the fallback carries.
    const site = loading.closest('.site')
    expect(site.className).toContain(
      '[&:has([data-route-loading])_.site-footer]:invisible',
    )
  })
})
