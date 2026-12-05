import '@testing-library/jest-dom'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { readSnapshot } from '../lib/snapshot.js'
import Games from './Games.jsx'

const flag = vi.hoisted(() => ({ value: true }))
vi.mock('../lib/flags.js', () => ({ useFlag: () => flag.value }))
vi.mock('../lib/useMediaQuery.js', () => ({ useMediaQuery: () => false }))
vi.mock('../lib/snapshot.js', async (importOriginal) => ({
  ...(await importOriginal()),
  readSnapshot: vi.fn(),
}))

const game = {
  id: '1',
  type: 'game',
  title: 'Dune',
  status: 'finished',
  created_at: '2026-01-01T00:00:00Z',
}

async function mount(path = '/shelf/games') {
  vi.mocked(readSnapshot).mockImplementation(async (name) =>
    name === 'items' ? [game] : null,
  )
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  render(
    <MemoryRouter initialEntries={[path]}>
      <Games />
    </MemoryRouter>,
  )
  await waitFor(() =>
    expect(screen.getByRole('group', { name: /layout|view/i })).toBeTruthy(),
  )
}

describe('the 3D chip on the cards page', () => {
  it('shows while the shelf3d flag is on, carrying the query', async () => {
    flag.value = true
    await mount('/shelf/games?status=finished')
    expect(screen.getByRole('link', { name: '3D' })).toHaveAttribute(
      'href',
      '/shelf/3d?status=finished',
    )
  })

  it('is hidden when the flag is off', async () => {
    flag.value = false
    await mount()
    expect(screen.queryByRole('link', { name: '3D' })).toBeNull()
  })

  it('is hidden while an admin flag is still being checked', async () => {
    flag.value = 'checking'
    await mount()
    expect(screen.queryByRole('link', { name: '3D' })).toBeNull()
  })
})
