import '@testing-library/jest-dom'
import { lazy } from 'react'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { FLAGS } from '../lib/flags.js'
import FlaggedRoute from './FlaggedRoute.jsx'

const loaded = vi.fn()
const Page = lazy(() => {
  loaded()
  return Promise.resolve({ default: () => <h1>Flagged page</h1> })
})

function renderRoute(session) {
  return render(
    <MemoryRouter initialEntries={['/p']}>
      <Routes>
        <Route element={<Outlet context={{ session }} />}>
          <Route
            path="/p"
            element={
              <FlaggedRoute flag="shelf3dRoom" fallback={<h1>Not found</h1>}>
                <Page />
              </FlaggedRoute>
            }
          />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

const original = { ...FLAGS }
afterEach(() => {
  Object.assign(FLAGS, original)
  loaded.mockClear()
})

describe('FlaggedRoute', () => {
  it('shows a status line while the session is checking', () => {
    FLAGS.shelf3dRoom = 'admin'
    renderRoute('checking')
    expect(screen.getByRole('status')).toHaveTextContent('Loading…')
    expect(loaded).not.toHaveBeenCalled()
  })

  it('shows the fallback and never loads the page when the flag is off', () => {
    FLAGS.shelf3dRoom = 'admin'
    renderRoute('out')
    expect(
      screen.getByRole('heading', { name: 'Not found' }),
    ).toBeInTheDocument()
    expect(loaded).not.toHaveBeenCalled()
  })

  it('shows the page when the flag is on', async () => {
    FLAGS.shelf3dRoom = 'admin'
    renderRoute('in')
    expect(
      await screen.findByRole('heading', { name: 'Flagged page' }),
    ).toBeInTheDocument()
    expect(loaded).toHaveBeenCalledTimes(1)
  })
})
