import '@testing-library/jest-dom'
import { act, render, waitFor } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { BrowserRouter, Route, Routes, useNavigate } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { announceView, pageReady, switchView } from './viewSwitch.js'

afterEach(() => {
  delete document.startViewTransition
  vi.unstubAllGlobals()
  document.getElementById('view-announcer')?.remove()
  window.history.replaceState(null, '', '/')
})

// Both views draw a toolbar, as the real pages do; only the marker differs.
function Cards() {
  return (
    <section data-view-page="cards">
      <div data-shelf-toolbar />
    </section>
  )
}
// The 3D page's toolbar shows a little after it mounts, as it does while the
// games load.
function ThreeD() {
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    const id = setTimeout(() => setLoaded(true), 60)
    return () => clearTimeout(id)
  }, [])
  return (
    <section data-view-page="3d">
      {loaded && <div data-shelf-toolbar />}
    </section>
  )
}

const nav = { go: null }
function Grab() {
  const navigate = useNavigate()
  useEffect(() => {
    nav.go = navigate
  }, [navigate])
  return null
}

function app() {
  render(
    <BrowserRouter>
      <Grab />
      <Routes>
        <Route path="/" element={<Cards />} />
        <Route path="/shelf/3d" element={<ThreeD />} />
      </Routes>
    </BrowserRouter>,
  )
}

/** A browser's startViewTransition, with the callback's promise exposed. */
function fakeTransition() {
  const calls = []
  document.startViewTransition = vi.fn((update) => {
    const done = Promise.resolve()
      .then(update)
      .then(() =>
        calls.push(document.querySelector('[data-view-page]').dataset.viewPage),
      )
    return {
      ready: done,
      updateCallbackDone: done,
      finished: done,
    }
  })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  return calls
}

describe('switchView against a real router', () => {
  it('resolves its update only once the new page, not the old one, has its toolbar', async () => {
    const seenAtResolve = fakeTransition()
    app()
    await switchView(nav.go, '/shelf/3d', { view: '3d' })
    await waitFor(() => expect(seenAtResolve).toEqual(['3d']))
    // The old page's toolbar was in the document throughout; the callback
    // still waited for the 3D page's own.
    expect(seenAtResolve).toEqual(['3d'])
    expect(
      document.querySelector('[data-view-page="3d"] [data-shelf-toolbar]'),
    ).not.toBeNull()
  })

  it('does not start a second transition while one runs, and catches rejections', async () => {
    let finish
    document.startViewTransition = vi.fn((update) => {
      update()
      const rejected = Promise.reject(new Error('skipped'))
      return {
        ready: rejected,
        updateCallbackDone: rejected,
        finished: new Promise((resolve) => (finish = resolve)),
      }
    })
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const navigate = vi.fn()
    await switchView(navigate, '/a', { view: 'cards' })
    await switchView(navigate, '/b', { view: 'cards' })
    expect(document.startViewTransition).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('/b', expect.anything())
    await act(async () => {
      finish()
      await Promise.resolve()
    })
    await switchView(navigate, '/c', { view: 'cards' })
    expect(document.startViewTransition).toHaveBeenCalledTimes(2)
    finish()
  })
})

describe('pageReady', () => {
  it('gives up after its limit', async () => {
    const start = performance.now()
    await pageReady('3d', 80)
    expect(performance.now() - start).toBeGreaterThanOrEqual(70)
  })
})

describe('announceView', () => {
  it('says the view in one polite live region, reused', async () => {
    announceView('3d')
    announceView('cards')
    await new Promise((resolve) => requestAnimationFrame(resolve))
    const regions = document.querySelectorAll('#view-announcer')
    expect(regions).toHaveLength(1)
    expect(regions[0]).toHaveAttribute('aria-live', 'polite')
    expect(regions[0].textContent).toBe('Games shelf, cards view')
  })
})
