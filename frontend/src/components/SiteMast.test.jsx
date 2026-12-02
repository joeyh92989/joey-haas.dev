import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SiteMast from './SiteMast.jsx'

const ITEMS = [
  { to: '/', label: 'Home', end: true },
  { to: '/about', label: 'About' },
  { to: '/shelf', label: 'My Shelf', also: ['/daily'] },
]

const MORE = [
  { to: '/now', label: 'Now', desc: 'Playing' },
  { to: '/colophon', label: 'Colophon', desc: 'Built' },
]

function renderAt(path = '/', props = {}) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SiteMast
        theme="dark"
        onToggleTheme={() => {}}
        items={ITEMS}
        more={MORE}
        {...props}
      />
    </MemoryRouter>,
  )
}

function menuButton() {
  return screen.getByRole('button', { name: 'Menu' })
}

function sheet(container) {
  return container.querySelector('dialog.nav-sheet')
}

// jsdom does not implement the modal half of <dialog> (there is no
// showModal at all); these stand in for the browser's: showModal sets
// `open`, close clears it.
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
  vi.restoreAllMocks()
})

describe('SiteMast', () => {
  it('marks the current page in the nav', () => {
    renderAt('/shelf/abc')
    const nav = screen.getByRole('navigation', { name: 'Site' })
    expect(within(nav).getByRole('link', { name: 'My Shelf' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(nav).getByRole('link', { name: 'Home' })).not.toHaveAttribute(
      'aria-current',
    )
  })

  it('marks My Shelf on /daily, a shelf tab outside /shelf (#192)', () => {
    renderAt('/daily')
    const nav = screen.getByRole('navigation', { name: 'Site' })
    expect(within(nav).getByRole('link', { name: 'My Shelf' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(nav).getByRole('link', { name: 'Home' })).not.toHaveAttribute(
      'aria-current',
    )
  })

  it('links the résumé PDF', () => {
    renderAt()
    expect(screen.getByRole('link', { name: 'Resume (PDF)' })).toHaveAttribute(
      'href',
      '/resume.pdf',
    )
  })

  it('names the toggle for the theme it switches to', () => {
    const onToggleTheme = vi.fn()
    renderAt('/', { onToggleTheme })
    const toggle = screen.getByRole('button', {
      name: 'Switch to light theme',
    })
    expect(toggle).toHaveTextContent('Switch to light')
    fireEvent.click(toggle)
    expect(onToggleTheme).toHaveBeenCalledOnce()
  })

  it('shows the icon of the theme it switches to, for a phone', () => {
    const { container } = renderAt('/')
    expect(container.querySelector('svg[data-icon]')).toHaveAttribute(
      'data-icon',
      'sun',
    )
    expect(container.querySelector('svg[data-icon]')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
  })

  it('opens the sheet from Menu and closes it with Close', () => {
    const { container } = renderAt()
    expect(sheet(container)).not.toHaveAttribute('open')
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(menuButton())
    expect(sheet(container)).toHaveAttribute('open')
    expect(menuButton()).toHaveAttribute('aria-expanded', 'true')
    expect(
      within(sheet(container)).getByRole('link', { name: 'About' }),
    ).toBeInTheDocument()

    fireEvent.click(
      within(sheet(container)).getByRole('button', { name: 'Close' }),
    )
    expect(sheet(container)).not.toHaveAttribute('open')
    expect(document.activeElement).toBe(menuButton())
  })

  // Escape fires the dialog's cancel event; the sheet closes and focus goes
  // back to the button that opened it.
  it('closes on Escape and returns focus to Menu', () => {
    const { container } = renderAt()
    fireEvent.click(menuButton())

    fireEvent(sheet(container), new Event('cancel', { cancelable: true }))

    expect(sheet(container)).not.toHaveAttribute('open')
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
    expect(document.activeElement).toBe(menuButton())
  })

  // Any other native close (a form, devtools) brings the state back in step.
  it('follows a close it did not ask for', () => {
    const { container } = renderAt()
    fireEvent.click(menuButton())
    sheet(container).removeAttribute('open')
    fireEvent(sheet(container), new Event('close'))
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(menuButton())
    expect(sheet(container)).toHaveAttribute('open')
  })

  it('closes when a link in the sheet is followed', () => {
    const { container } = renderAt()
    fireEvent.click(menuButton())
    fireEvent.click(
      within(sheet(container)).getByRole('link', { name: 'About' }),
    )
    expect(sheet(container)).not.toHaveAttribute('open')
  })

  // A closed sheet must not put a second "Site" nav on the page.
  it('renders no sheet links while closed', () => {
    const { container } = renderAt()
    expect(sheet(container).querySelector('a')).toBeNull()
  })
})

describe('SiteMast More', () => {
  it('puts More last in the Site nav, always rendered', () => {
    renderAt('/')
    const nav = screen.getByRole('navigation', { name: 'Site' })
    const more = within(nav).getByRole('button', { name: 'More' })
    expect(nav.lastElementChild.contains(more)).toBe(true)
  })

  it('underlines More on one of its pages', () => {
    renderAt('/colophon')
    expect(screen.getByRole('button', { name: 'More' })).toHaveClass('active')
  })

  it('shows the same pages in the sheet under a More group', () => {
    const { container } = renderAt('/')
    fireEvent.click(menuButton())
    const group = within(sheet(container)).getByRole('group', { name: 'More' })
    expect(within(group).getByRole('link', { name: 'Now' })).toBeInTheDocument()
  })

  it('shows no More without pages', () => {
    renderAt('/', { more: [] })
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull()
  })
})

describe('SiteMast search button', () => {
  it('is offered only with a handler, before the theme toggle', () => {
    const onOpenSearch = vi.fn()
    const { container } = renderAt('/', { onOpenSearch })
    const button = screen.getByRole('button', { name: 'Search' })
    const end = container.querySelector('.mast-end')
    expect(end.contains(button)).toBe(true)
    expect(
      button.compareDocumentPosition(
        screen.getByRole('button', { name: /theme/ }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(button).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(button)
    expect(onOpenSearch).toHaveBeenCalledOnce()
  })

  it('is absent without a handler', () => {
    renderAt('/')
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull()
  })
})

describe('SiteMast theme toggle (#651)', () => {
  it('is 44px wide on a phone', () => {
    renderAt()
    expect(
      screen.getByRole('button', { name: 'Switch to light theme' }).className,
    ).toMatch(/max-\[700px\]:min-w-11/)
  })
})
