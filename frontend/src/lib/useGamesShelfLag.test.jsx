import { act, renderHook, waitFor } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readSnapshot } from './snapshot.js'
import { useGamesShelf } from './useGamesShelf.js'

// A router whose location update arrives later than the call that asked for
// it, as it does when React Router commits inside a transition.
const lag = vi.hoisted(() => ({ search: '', queue: [], listeners: new Set() }))
vi.mock('react-router', () => ({
  useSearchParams: () => {
    const [, tick] = useState(0)
    useEffect(() => {
      const listener = () => tick((n) => n + 1)
      lag.listeners.add(listener)
      return () => lag.listeners.delete(listener)
    }, [])
    return [
      new URLSearchParams(lag.search),
      (next) => lag.queue.push(new URLSearchParams(next).toString()),
    ]
  },
}))
vi.mock('./snapshot.js', async (importOriginal) => ({
  ...(await importOriginal()),
  readSnapshot: vi.fn(),
}))

/** Delivers one queued location update. */
function deliver() {
  act(() => {
    lag.search = lag.queue.shift()
    for (const listener of lag.listeners) listener()
  })
}

afterEach(() => {
  lag.search = ''
  lag.queue = []
  vi.unstubAllGlobals()
})

describe('useGamesShelf with a slow location', () => {
  it('keeps every keystroke while the URL catches up', async () => {
    vi.mocked(readSnapshot).mockImplementation(async (name) =>
      name === 'items' ? [] : null,
    )
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const hook = renderHook(() => useGamesShelf())
    await waitFor(() => expect(hook.result.current.itemsRead.data).toBeTruthy())
    act(() => hook.result.current.setQuery('m'))
    act(() => hook.result.current.setQuery('ma'))
    act(() => hook.result.current.setQuery('mar'))
    expect(lag.queue).toEqual(['q=m', 'q=ma', 'q=mar'])
    deliver()
    expect(hook.result.current.query).toBe('mar')
    deliver()
    expect(hook.result.current.query).toBe('mar')
    deliver()
    expect(hook.result.current.query).toBe('mar')
    expect(lag.search).toBe('q=mar')
  })
})
