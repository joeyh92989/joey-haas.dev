import { act, render } from '@testing-library/react'
import { useEffect } from 'react'
import { MemoryRouter, useNavigate } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRouteFocus } from './useRouteFocus.js'

const nav = { go: null }
const go = (...args) => nav.go(...args)
function Shell({ bare = false }) {
  const mainRef = useRouteFocus()
  const navigate = useNavigate()
  useEffect(() => {
    nav.go = navigate
  }, [navigate])
  return (
    <main ref={mainRef} tabIndex={-1}>
      <h1>Page</h1>
      {!bare && <section data-shelf-toolbar />}
      <p data-view-group>
        <a href="/x" data-view="cards">
          Cards
        </a>
      </p>
    </main>
  )
}

function mount() {
  render(
    <MemoryRouter initialEntries={['/shelf/games']}>
      <Shell />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  window.scrollTo = vi.fn()
  window.scrollBy = vi.fn()
})
afterEach(() => vi.restoreAllMocks())

function toolbarTopIs(top) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function rect() {
      return this.hasAttribute('data-shelf-toolbar')
        ? { top }
        : { top: 0, left: 0, width: 0, height: 0 }
    },
  )
}

describe('useRouteFocus', () => {
  it('falls back to the heading when the new view never draws a toolbar', () => {
    vi.useFakeTimers()
    try {
      render(
        <MemoryRouter initialEntries={['/shelf/games']}>
          <Shell bare />
        </MemoryRouter>,
      )
      act(() =>
        go('/shelf/3d', {
          state: { viewSwitch: { toolbarTop: 10, view: '3d' } },
        }),
      )
      expect(window.scrollTo).not.toHaveBeenCalled()
      act(() => vi.advanceTimersByTime(2500))
      expect(window.scrollTo).toHaveBeenCalledWith(0, 0)
      expect(document.activeElement).toBe(document.querySelector('h1'))
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops correcting once the visitor scrolls', () => {
    mount()
    toolbarTopIs(300)
    act(() => go('/shelf/3d', { state: { viewSwitch: { toolbarTop: 120 } } }))
    expect(window.scrollBy).toHaveBeenCalledTimes(1)
    window.scrollY = 500
    act(() => {
      window.dispatchEvent(new Event('scroll'))
    })
    act(() => {
      window.dispatchEvent(new Event('wheel'))
    })
    expect(window.scrollBy).toHaveBeenCalledTimes(1)
  })

  it('scrolls to the top and focuses the heading on an ordinary push', () => {
    mount()
    act(() => go('/shelf/3d'))
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0)
    expect(document.activeElement).toBe(document.querySelector('h1'))
  })

  it('on a view switch keeps the page where it is and moves the toolbar back to its offset', () => {
    mount()
    toolbarTopIs(300)
    act(() =>
      go('/shelf/3d', {
        state: { viewSwitch: { toolbarTop: 120, view: 'cards' } },
      }),
    )
    expect(window.scrollTo).not.toHaveBeenCalled()
    expect(window.scrollBy).toHaveBeenCalledWith(0, 180)
    expect(document.activeElement).toBe(
      document.querySelector('[data-view="cards"]'),
    )
  })

  it('leaves the scroll alone when the toolbar is already in place', () => {
    mount()
    toolbarTopIs(120)
    act(() => go('/shelf/3d', { state: { viewSwitch: { toolbarTop: 120 } } }))
    expect(window.scrollBy).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(
      document.querySelector('[data-view-group]'),
    )
  })

  it('does nothing on a replace', () => {
    mount()
    act(() => go('/shelf/3d', { replace: true }))
    expect(window.scrollTo).not.toHaveBeenCalled()
  })
})
