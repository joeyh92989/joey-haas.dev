import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router'
import { FLAGS, useFlag } from './flags.js'

function Show({ name }) {
  return <p>flag: {String(useFlag(name))}</p>
}

function renderFlag(name, { session, url = '/p' } = {}) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route element={<Outlet context={{ session }} />}>
          <Route path="/p" element={<Show name={name} />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

const original = { ...FLAGS }
afterEach(() => {
  Object.assign(FLAGS, original)
  vi.unstubAllEnvs()
})

describe('useFlag', () => {
  it.each([
    ['on', 'checking', 'true'],
    ['on', 'out', 'true'],
    ['off', 'in', 'false'],
    ['off', 'checking', 'false'],
    ['admin', 'checking', 'checking'],
    ['admin', 'in', 'true'],
    ['admin', 'out', 'false'],
  ])('%s with session %s is %s', (state, session, expected) => {
    FLAGS.shelf3dRoom = state
    renderFlag('shelf3dRoom', { session })
    expect(screen.getByText(`flag: ${expected}`)).toBeInTheDocument()
  })

  it('throws on an unknown flag', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => renderFlag('nope', { session: 'in' })).toThrow(
      'Unknown flag: nope',
    )
  })

  it('throws for an admin flag when the context has no session', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    FLAGS.shelf3dRoom = 'admin'
    expect(() => renderFlag('shelf3dRoom', {})).toThrow(
      "useFlag('shelf3dRoom') needs RootLayout's outlet context",
    )
  })

  it('turns a flag on from ?flags= in dev, signed out', () => {
    vi.stubEnv('DEV', true)
    FLAGS.shelf3dRoom = 'admin'
    renderFlag('shelf3dRoom', {
      session: 'out',
      url: '/p?flags=other,shelf3dRoom',
    })
    expect(screen.getByText('flag: true')).toBeInTheDocument()
  })

  it('ignores ?flags= when not in dev', () => {
    vi.stubEnv('DEV', false)
    FLAGS.shelf3dRoom = 'admin'
    renderFlag('shelf3dRoom', { session: 'out', url: '/p?flags=shelf3dRoom' })
    expect(screen.getByText('flag: false')).toBeInTheDocument()
  })
})
