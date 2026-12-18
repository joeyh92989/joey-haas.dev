import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminShell from './AdminShell.jsx'

const media = vi.hoisted(() => ({ phone: false }))
vi.mock('../lib/useMediaQuery.js', () => ({
  useMediaQuery: (query) => query === '(max-width: 900px)' && media.phone,
}))

function renderAt(path = '/admin', props = {}) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AdminShell email="admin@example.com" onSignOut={() => {}} {...props}>
        <p>Page body</p>
      </AdminShell>
    </MemoryRouter>,
  )
}

// jsdom has no showModal; these stand in for the browser's.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
})

afterEach(() => {
  delete HTMLDialogElement.prototype.showModal
  delete HTMLDialogElement.prototype.close
  media.phone = false
  vi.restoreAllMocks()
})

const areas = () => screen.getByRole('navigation', { name: 'Areas' })

describe('AdminShell on a desktop', () => {
  it('shows a rail of areas, each landing on its home', () => {
    renderAt()
    expect(
      within(areas())
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['⌂Home', '/admin'],
      ['▦Shelf', '/admin/shelf/games'],
      ['▷Watching', '/admin/watching/queue'],
      ['◫Closet', '/admin/closet/today'],
      ['◇Site & jobs', '/admin/analytics'],
    ])
  })

  it('draws no page list on Home, which has one page', () => {
    renderAt('/admin')
    expect(screen.queryByRole('navigation', { name: 'Home pages' })).toBeNull()
    expect(document.querySelector('.admin-side')).toBeNull()
  })

  it('draws the rail and the page list as full-height columns with a sticky inside', () => {
    renderAt('/admin/jobs')
    for (const hook of ['.admin-rail', '.admin-side']) {
      const column = document.querySelector(hook)
      const sticky = column.firstElementChild
      // The column itself carries the fill, so the hook reads its colour.
      expect(column.className).toContain('border-r')
      expect(sticky.className).toContain('sticky')
      expect(sticky.className).toContain('h-dvh')
      // The border and fill sit on the column, which stretches with the row.
      expect(sticky.className).not.toContain('border-r')
    }
  })

  it('marks the current area, nested pages included', () => {
    renderAt('/admin/collection/42')
    expect(
      within(areas()).getByRole('link', { name: 'Shelf' }),
    ).toHaveAttribute('aria-current', 'true')
    expect(
      within(areas()).getByRole('link', { name: 'Home' }),
    ).not.toHaveAttribute('aria-current')
  })

  it('lists Week after Today in the Closet page list', () => {
    renderAt('/admin/closet/week')
    const list = screen.getByRole('navigation', { name: 'Closet pages' })
    expect(
      within(list)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      'Today',
      'Week',
      'Closet',
      'Add',
      'Review',
      'Profile',
      'History',
      'Looks',
      'Trips',
    ])
    expect(within(list).getByRole('link', { name: 'Week' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('marks only the longest matching page current', () => {
    renderAt('/admin/closet/profile')
    const list = screen.getByRole('navigation', { name: 'Closet pages' })
    expect(within(list).getByRole('link', { name: 'Profile' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(
      within(list).getByRole('link', { name: 'Closet' }),
    ).not.toHaveAttribute('aria-current')
  })

  it("marks Closet current on a garment's page", () => {
    renderAt('/admin/closet/12')
    expect(
      within(areas()).getByRole('link', { name: 'Closet' }),
    ).toHaveAttribute('aria-current', 'true')
    const list = screen.getByRole('navigation', { name: 'Closet pages' })
    expect(within(list).getByRole('link', { name: 'Closet' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(
      within(list).getByRole('link', { name: 'Profile' }),
    ).not.toHaveAttribute('aria-current')
  })

  it("lists the current area's pages under their kickers", () => {
    renderAt('/admin/radar')
    const nav = screen.getByRole('navigation', { name: 'Shelf pages' })
    const groups = within(nav)
      .getAllByRole('list')
      .map((list) => [
        document.getElementById(list.getAttribute('aria-labelledby'))
          .textContent,
        within(list)
          .getAllByRole('link')
          .map((link) => link.firstChild.textContent),
      ])
    expect(groups).toEqual([
      ['Shelf', ['Games', 'Comics', 'Lists', 'Add']],
      ['Recommend', ['Play next', 'Discover', 'Radar', 'Pull list']],
      ['Data', ['Sources', 'Store list']],
    ])
    expect(within(nav).getByRole('link', { name: 'Radar' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('titles the page list with the area and its description', () => {
    renderAt('/admin/jobs')
    expect(screen.getByText('traffic and nightly jobs')).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Site & jobs pages' })
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/admin/analytics', '/admin/jobs', '/admin/site/submissions'])
  })

  it('marks Jobs and its area, never Home, on /admin/jobs', () => {
    renderAt('/admin/jobs')
    expect(
      within(areas()).getByRole('link', { name: 'Site & jobs' }),
    ).toHaveAttribute('aria-current', 'true')
    expect(
      within(areas()).getByRole('link', { name: 'Home' }),
    ).not.toHaveAttribute('aria-current')
    const nav = screen.getByRole('navigation', { name: 'Site & jobs pages' })
    expect(within(nav).getByRole('link', { name: 'Jobs' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(
      screen.queryByRole('navigation', { name: 'Home pages' })?.textContent ??
        '',
    ).not.toContain('Jobs')
  })

  it('shows no count beside Games: counts are not shown for any list', () => {
    renderAt('/admin/collection')
    expect(
      within(screen.getByRole('navigation', { name: 'Shelf pages' })).getByRole(
        'link',
        { name: 'Games' },
      ),
    ).toBeInTheDocument()
  })

  it("reads an area's badge as part of its name", () => {
    renderAt('/admin', { badges: { site: { value: 2, words: 'jobs failed' } } })
    expect(
      within(areas()).getByRole('link', { name: 'Site & jobs, 2 jobs failed' }),
    ).toBeInTheDocument()
  })

  it("reads a page's badge as part of its name", () => {
    renderAt('/admin/collection', {
      pageBadges: { 'intake.shelf': { value: 7, words: 'to check' } },
    })
    expect(
      within(screen.getByRole('navigation', { name: 'Shelf pages' })).getByRole(
        'link',
        { name: 'Add, 7 to check' },
      ),
    ).toHaveAttribute('href', '/admin/collection/add')
  })

  it('makes the rail mark the Account button, with the menu in it', () => {
    const onSignOut = vi.fn()
    renderAt('/admin', { onSignOut })
    const rail = document.querySelector('.admin-rail')
    const account = within(rail).getByRole('button', {
      name: 'Account, admin@example.com',
    })
    expect(account).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(account)
    expect(
      within(rail).getAllByRole('link', { name: /view site/i }),
    ).toHaveLength(1)
    fireEvent.click(within(rail).getByRole('button', { name: 'Sign out' }))
    expect(onSignOut).toHaveBeenCalledOnce()
  })

  it('has no sidebar foot and no View site arrow in the rail', () => {
    renderAt()
    expect(document.querySelector('.admin-side-foot')).toBeNull()
    expect(document.querySelector('.admin-rail-site')).toBeNull()
    // The email and View site exist only inside the closed menu.
    expect(
      screen.getAllByRole('link', { name: /view site/i, hidden: true }),
    ).toHaveLength(1)
    expect(
      document.querySelector('.admin-side')?.textContent ?? '',
    ).not.toContain('admin@example.com')
  })

  it('passes a pending or failed sign-out into the menu', () => {
    renderAt('/admin', { signOutPending: true, signOutFailed: true })
    fireEvent.click(screen.getByRole('button', { name: /^Account/ }))
    expect(
      screen.getByRole('button', { name: 'Signing out…' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(/couldn’t sign out/i)
  })

  it('renders the page in <main>', () => {
    renderAt()
    expect(screen.getByRole('main')).toHaveTextContent('Page body')
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main')
  })
})

describe('AdminShell on a phone', () => {
  beforeEach(() => {
    media.phone = true
  })

  it('replaces the rail and page list with a tab bar of areas', () => {
    renderAt()
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    expect(
      within(areas())
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([
      '/admin',
      '/admin/shelf/games',
      '/admin/watching/queue',
      '/admin/closet/today',
      '/admin/analytics',
    ])
  })

  it('marks the current area tab', () => {
    renderAt('/admin/jobs')
    expect(
      within(areas()).getByRole('link', { name: 'Site & jobs' }),
    ).toHaveAttribute('aria-current', 'true')
  })

  it("shows the area's pages as segments, the current one marked", () => {
    renderAt('/admin/jobs')
    const sub = screen.getByRole('navigation', { name: 'Site & jobs pages' })
    expect(within(sub).getByRole('link', { name: 'Jobs' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(
      within(sub)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Analytics', 'Jobs', 'Submissions'])
  })

  it('marks More, not Closet, on the profile page', () => {
    renderAt('/admin/closet/profile')
    const sub = screen.getByRole('navigation', { name: 'Closet pages' })
    expect(within(sub).getByRole('button', { name: 'More' })).toHaveAttribute(
      'aria-current',
      'true',
    )
    expect(
      within(sub).getByRole('link', { name: 'Closet' }),
    ).not.toHaveAttribute('aria-current')
  })

  it('lists Week after Today and puts Profile, History, Looks and Trips behind More', () => {
    renderAt('/admin/closet/week')
    const sub = screen.getByRole('navigation', { name: 'Closet pages' })
    expect(
      [...sub.querySelectorAll('a, button')].map((el) => el.textContent),
    ).toEqual(['Today', 'Week', 'Closet', 'Add', 'Review', 'More'])
    expect(within(sub).getByRole('link', { name: 'Week' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    fireEvent.click(within(sub).getByRole('button', { name: 'More' }))
    const sheet = screen.getByRole('dialog', { name: 'More' })
    expect(
      within(sheet)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Profile', 'History', 'Looks', 'Trips'])
  })

  describe('when the segments overflow', () => {
    const size = (proto, name, value) =>
      Object.defineProperty(proto, name, { configurable: true, get: value })
    // Put back whatever the prototype had (jsdom's own getters), not nothing.
    const NAMES = ['scrollWidth', 'clientWidth', 'offsetLeft', 'offsetWidth']
    const saved = {}
    beforeEach(() => {
      for (const name of NAMES)
        saved[name] = Object.getOwnPropertyDescriptor(
          HTMLElement.prototype,
          name,
        )
    })
    afterEach(() => {
      for (const name of NAMES) {
        if (saved[name])
          Object.defineProperty(HTMLElement.prototype, name, saved[name])
        else delete HTMLElement.prototype[name]
      }
    })

    it('scrolls the strip to the current segment and leaves the window alone', () => {
      size(HTMLElement.prototype, 'scrollWidth', () => 600)
      size(HTMLElement.prototype, 'clientWidth', () => 280)
      size(HTMLElement.prototype, 'offsetWidth', () => 100)
      size(HTMLElement.prototype, 'offsetLeft', function () {
        return this.hasAttribute('aria-current') ? 450 : 0
      })
      const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
      const scrollIntoView = vi.fn()
      Element.prototype.scrollIntoView = scrollIntoView
      try {
        renderAt('/admin/closet/profile')
      } finally {
        delete Element.prototype.scrollIntoView
      }
      const sub = screen.getByRole('navigation', { name: 'Closet pages' })
      // Right edge 550 less the 280 visible.
      expect(sub.scrollLeft).toBe(270)
      expect(scrollIntoView).not.toHaveBeenCalled()
      expect(scrollTo).not.toHaveBeenCalled()
    })

    it('does nothing when the strip fits', () => {
      size(HTMLElement.prototype, 'scrollWidth', () => 280)
      size(HTMLElement.prototype, 'clientWidth', () => 280)
      renderAt('/admin/closet/profile')
      const sub = screen.getByRole('navigation', { name: 'Closet pages' })
      expect(sub.scrollLeft).toBe(0)
    })
  })

  it("marks the Closet segment on a garment's page", () => {
    renderAt('/admin/closet/12')
    const sub = screen.getByRole('navigation', { name: 'Closet pages' })
    expect(within(sub).getByRole('link', { name: 'Closet' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('gives Shelf three pages and one sheet', () => {
    renderAt('/admin/collection')
    const sub = screen.getByRole('navigation', { name: 'Shelf pages' })
    expect(
      [...sub.querySelectorAll('a, button')].map((el) => el.textContent),
    ).toEqual(['Games', 'Comics', 'Add', 'More'])
  })

  it("reads the Add segment's badge as part of its name", () => {
    renderAt('/admin/collection', {
      pageBadges: { 'intake.shelf': { value: 7, words: 'to check' } },
    })
    const sub = screen.getByRole('navigation', { name: 'Shelf pages' })
    expect(
      within(sub).getByRole('link', { name: 'Add, 7 to check' }),
    ).toBeInTheDocument()
  })

  it('marks the segment whose sheet holds the current page', () => {
    renderAt('/admin/radar')
    const sub = screen.getByRole('navigation', { name: 'Shelf pages' })
    expect(within(sub).getByRole('button', { name: 'More' })).toHaveAttribute(
      'aria-current',
      'true',
    )
  })

  it.each([
    [
      'More',
      [
        'Lists',
        'Play next',
        'Discover',
        'Radar',
        'Pull list',
        'Sources',
        'Store list',
      ],
    ],
  ])('opens %s as a sheet of its pages', (label, links) => {
    renderAt('/admin/collection')
    fireEvent.click(screen.getByRole('button', { name: label }))
    const sheet = screen.getByRole('dialog', { name: label })
    expect(sheet).toHaveAttribute('open')
    expect(
      within(sheet)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(links)
  })

  it('closes a sheet on Escape and returns focus to its segment', () => {
    renderAt('/admin/collection')
    const button = screen.getByRole('button', { name: 'More' })
    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    const sheet = screen.getByRole('dialog', { name: 'More' })
    fireEvent(sheet, new Event('cancel', { cancelable: true }))
    expect(sheet).not.toHaveAttribute('open')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).toHaveFocus()
  })

  it('closes an open sheet when the width leaves the phone layout', () => {
    // A new element each time: React skips a rerender of the same one.
    const tree = () => (
      <MemoryRouter initialEntries={['/admin/collection']}>
        <AdminShell email={null} onSignOut={() => {}}>
          <p>Page body</p>
        </AdminShell>
      </MemoryRouter>
    )
    const { rerender } = render(tree())
    fireEvent.click(screen.getByRole('button', { name: 'More' }))
    media.phone = false
    rerender(tree())
    media.phone = true
    rerender(tree())
    expect(screen.getByRole('button', { name: 'More' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('puts the Account pill at the left of the segment row, with no foot', () => {
    renderAt('/admin/shelf/games')
    const top = document.querySelector('.admin-phone-top')
    expect(top.firstElementChild).toContainElement(
      screen.getByRole('button', { name: 'Account, admin@example.com' }),
    )
    expect(top).toContainElement(
      screen.getByRole('navigation', { name: 'Shelf pages' }),
    )
    expect(document.querySelector('.admin-phone-foot')).toBeNull()
    expect(
      screen.getAllByRole('link', { name: /view site/i, hidden: true }),
    ).toHaveLength(1)
  })

  it('signs out from the pill menu', () => {
    const onSignOut = vi.fn()
    renderAt('/admin', { onSignOut })
    fireEvent.click(screen.getByRole('button', { name: /^Account/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(onSignOut).toHaveBeenCalledOnce()
  })
})
