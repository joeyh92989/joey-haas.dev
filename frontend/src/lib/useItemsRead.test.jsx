import '@testing-library/jest-dom'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import { useItemsRead } from './useItemsRead.js'

function Probe() {
  const { items, status, slow, retry } = useItemsRead()
  return (
    <div>
      <p data-testid="state">
        {status}
        {slow ? ' slow' : ''}
      </p>
      <p data-testid="count">{items.length}</p>
      <button onClick={retry}>Retry</button>
    </div>
  )
}

describe('useItemsRead retry', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('reports loading while a retry runs, then the list', async () => {
    const user = userEvent.setup()
    let release
    let attempt = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        attempt += 1
        if (attempt === 1)
          return { ok: false, status: 500, json: async () => ({}) }
        await new Promise((resolve) => {
          release = resolve
        })
        return { ok: true, status: 200, json: async () => [{ id: 'a' }] }
      }),
    )
    renderWithAdminClient(<Probe />)
    await waitFor(() =>
      expect(screen.getByTestId('state')).toHaveTextContent('error'),
    )
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() =>
      expect(screen.getByTestId('state')).toHaveTextContent('loading'),
    )
    await act(async () => release())
    await waitFor(() =>
      expect(screen.getByTestId('state')).toHaveTextContent('ready'),
    )
    expect(screen.getByTestId('count')).toHaveTextContent('1')
  })

  it('returns to error when the retry fails, and re-arms the slow timer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const releases = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await new Promise((resolve) => releases.push(resolve))
        return { ok: false, status: 500, json: async () => ({}) }
      }),
    )
    renderWithAdminClient(<Probe />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100)
    })
    expect(screen.getByTestId('state')).toHaveTextContent('loading slow')
    await act(async () => releases.shift()())
    await waitFor(() =>
      expect(screen.getByTestId('state')).toHaveTextContent(/^error$/),
    )
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() =>
      expect(screen.getByTestId('state')).toHaveTextContent(/^loading$/),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100)
    })
    expect(screen.getByTestId('state')).toHaveTextContent('loading slow')
    await act(async () => releases.shift()())
    await waitFor(() =>
      expect(screen.getByTestId('state')).toHaveTextContent(/^error$/),
    )
  })
})
