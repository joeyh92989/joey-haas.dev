import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

// The build found an empty comics snapshot (#125).
vi.mock('../lib/snapshotPresence.js', () => ({
  hasComics: false,
  hasGames: true,
  hasLists: true,
}))

const { default: SpineTabs } = await import('./SpineTabs.jsx')

function renderTabs(props) {
  return render(
    <MemoryRouter initialEntries={['/shelf']}>
      <SpineTabs {...props} />
    </MemoryRouter>,
  )
}

describe('SpineTabs', () => {
  it('leaves Lists out when the build found no public list', () => {
    renderTabs({ lists: false })
    expect(screen.queryByRole('link', { name: 'Lists' })).toBeNull()
    renderTabs()
    expect(screen.getByRole('link', { name: 'Lists' })).toHaveAttribute(
      'href',
      '/shelf/lists',
    )
  })

  it('leaves Comics out when the build says there are none', () => {
    renderTabs()
    expect(screen.queryByRole('link', { name: 'Comics' })).toBeNull()
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(
      [
        'Games',
        'Lists',
        'Watched',
        'This week',
        'What’s next',
        'Year in review',
        'Taste Match',
        'Tour',
        'Daily game',
      ],
    )
  })

  it('leaves Games and Taste Match out when told there are none', () => {
    renderTabs({ games: false })
    expect(screen.queryByRole('link', { name: 'Games' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Taste Match' })).toBeNull()
  })

  it('always shows Watched, after Lists, linking to the diary', () => {
    renderTabs({ games: false, lists: true })
    const names = screen.getAllByRole('link').map((link) => link.textContent)
    expect(names.indexOf('Watched')).toBe(names.indexOf('Lists') + 1)
    expect(screen.getByRole('link', { name: 'Watched' })).toHaveAttribute(
      'href',
      '/shelf/watched',
    )
  })

  it('always shows This week, after Watched, linking to the queue', () => {
    renderTabs({ games: false, lists: true })
    const names = screen.getAllByRole('link').map((link) => link.textContent)
    expect(names.indexOf('This week')).toBe(names.indexOf('Watched') + 1)
    expect(screen.getByRole('link', { name: 'This week' })).toHaveAttribute(
      'href',
      '/shelf/queue',
    )
  })

  it('shows Comics when told to', () => {
    renderTabs({ comics: true })
    expect(screen.getByRole('link', { name: 'Comics' })).toHaveAttribute(
      'href',
      '/shelf/comics',
    )
  })

  it('scrolls only its own row to a current tab hidden by the fade', () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const scrolled = vi.fn()
    const spies = [
      vi
        .spyOn(HTMLElement.prototype, 'scrollWidth', 'get')
        .mockReturnValue(600),
      vi
        .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
        .mockReturnValue(300),
      vi
        .spyOn(HTMLElement.prototype, 'scrollLeft', 'set')
        .mockImplementation(scrolled),
      // The row starts at 0; the current tab (Daily) is at 500, 80 wide.
      vi
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockImplementation(function box() {
          const tab = this.matches('a.active')
          return { left: tab ? 500 : 0, width: tab ? 80 : 300 }
        }),
    ]
    render(
      <MemoryRouter initialEntries={['/daily']}>
        <SpineTabs />
      </MemoryRouter>,
    )
    // The tab ends at 580; the row shows 300 wide, so it scrolls to 280.
    expect(scrolled).toHaveBeenCalledWith(280)
    expect(scrollIntoView).not.toHaveBeenCalled()
    for (const spy of spies) spy.mockRestore()
    delete Element.prototype.scrollIntoView
  })

  it('fades the left edge only once the row has scrolled (#652)', () => {
    renderTabs()
    const row = screen.getByRole('navigation', { name: /sections/ })
    expect(row).not.toHaveAttribute('data-scrolled')
    row.scrollLeft = 40
    fireEvent.scroll(row)
    expect(row).toHaveAttribute('data-scrolled', 'true')
    row.scrollLeft = 0
    fireEvent.scroll(row)
    expect(row).not.toHaveAttribute('data-scrolled')
  })
})
