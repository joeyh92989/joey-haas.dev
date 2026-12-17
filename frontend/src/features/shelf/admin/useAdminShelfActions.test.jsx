import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DELETE_FAILED,
  DELETE_MANY_FAILED,
  REDO_FAILED,
} from '../../../content/shelfDelete.js'
import { ACTION_ERROR } from '../../../content/status.js'
import { createAdminQueryClient } from '../../../lib/adminQueries.js'
import { watchItemsInvalidation } from '../../../testing/watchItemsInvalidation.js'
import { useAdminShelfActions } from './useAdminShelfActions.js'

const ok = (body = {}) => ({ ok: true, status: 200, json: async () => body })
const refused = (body = {}) => ({
  ok: false,
  status: 500,
  json: async () => body,
})

function setup(...answers) {
  const fetchMock = vi.fn()
  for (const a of answers) {
    if (a === 'lost') fetchMock.mockRejectedValueOnce(new Error('offline'))
    else fetchMock.mockResolvedValueOnce(a)
  }
  vi.stubGlobal('fetch', fetchMock)
  const client = createAdminQueryClient({ retry: false, gcTime: Infinity })
  const watch = watchItemsInvalidation(client)
  const page = {
    setError: vi.fn(),
    setNotice: vi.fn(),
    navigate: vi.fn(),
  }
  const wrapper = ({ children }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const view = renderHook(() => useAdminShelfActions(page), { wrapper })
  return { ...view, page, watch, fetchMock }
}

const call = (fetchMock, n = 0) => {
  const [url, init] = fetchMock.mock.calls[n]
  return { url: String(url), init }
}

afterEach(() => vi.unstubAllGlobals())

describe('setAllVisibility', () => {
  it('posts the ids, holds busy until the read lands, then re-reads', async () => {
    const { result, watch, fetchMock } = setup(ok())
    await act(() => result.current.setAllVisibility(['a', 'b'], true))
    const { url, init } = call(fetchMock)
    expect(url).toMatch(/\/api\/items\/visibility$/)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ is_public: true, ids: ['a', 'b'] })
    expect(watch.times()).toBe(1)
    expect(result.current.busy).toBe(false)
  })

  it('says so on a refusal and does not re-read', async () => {
    const { result, page, watch } = setup(refused())
    await act(() => result.current.setAllVisibility(['a'], false))
    expect(page.setError).toHaveBeenLastCalledWith(
      'Couldn’t change visibility.',
    )
    expect(watch.times()).toBe(0)
    expect(result.current.busy).toBe(false)
  })

  it('re-reads after a lost reply', async () => {
    const { result, page, watch } = setup('lost')
    await act(() => result.current.setAllVisibility(['a'], false))
    expect(page.setError).toHaveBeenLastCalledWith(ACTION_ERROR)
    expect(watch.times()).toBe(1)
  })

  it('is busy while the re-read is held', async () => {
    const { result, watch } = setup(ok())
    const release = watch.hold()
    let done
    act(() => {
      done = result.current.setAllVisibility(['a'], true)
    })
    await waitFor(() => expect(watch.times()).toBe(1))
    expect(result.current.busy).toBe(true)
    release()
    await act(() => done)
    expect(result.current.busy).toBe(false)
  })

  it('still re-reads after unmount', async () => {
    const { result, unmount, watch } = setup(ok())
    const run = result.current.setAllVisibility(['a'], true)
    unmount()
    await run
    expect(watch.times()).toBe(1)
  })
})

describe('refreshMetadata', () => {
  it('posts the type, keeps the counts and re-reads', async () => {
    const counts = { updated: 2, skipped: 1, failed: 0 }
    const { result, watch, fetchMock } = setup(ok(counts))
    await act(() => result.current.refreshMetadata('comic'))
    const { url, init } = call(fetchMock)
    expect(url).toMatch(/\/api\/items\/refresh-metadata\/bulk\?type=comic$/)
    expect(init.method).toBe('POST')
    expect(result.current.refreshResult).toEqual(counts)
    expect(result.current.refreshing).toBeNull()
    expect(watch.times()).toBe(1)
  })

  it('names the type on a refusal and does not re-read', async () => {
    const { result, page, watch } = setup(refused())
    await act(() => result.current.refreshMetadata('movie'))
    expect(page.setError).toHaveBeenLastCalledWith(
      'Couldn’t refresh movie metadata.',
    )
    expect(watch.times()).toBe(0)
    expect(result.current.refreshing).toBeNull()
  })

  it('re-reads after a lost reply', async () => {
    const { result, page, watch } = setup('lost')
    await act(() => result.current.refreshMetadata('game'))
    expect(page.setError).toHaveBeenLastCalledWith(ACTION_ERROR)
    expect(watch.times()).toBe(1)
    expect(result.current.refreshing).toBeNull()
  })

  it('still re-reads after unmount', async () => {
    const { result, unmount, watch } = setup(ok({ updated: 0 }))
    const run = result.current.refreshMetadata('game')
    unmount()
    await run
    expect(watch.times()).toBe(1)
  })
})

describe('removeItem', () => {
  it('deletes, runs onDeleted, then re-reads, with no busy flag', async () => {
    const { result, page, watch, fetchMock } = setup(ok())
    const order = []
    const onDeleted = vi.fn(() => order.push(watch.times()))
    let done
    await act(async () => {
      done = await result.current.removeItem('a', { onDeleted })
    })
    const { url, init } = call(fetchMock)
    expect(url).toMatch(/\/api\/items\/a$/)
    expect(init.method).toBe('DELETE')
    expect(done).toBe(true)
    expect(order).toEqual([0])
    expect(page.setNotice).toHaveBeenCalledWith(null)
    expect(watch.times()).toBe(1)
    expect(result.current.busy).toBe(false)
  })

  it('says so on a refusal and neither re-reads nor calls onDeleted', async () => {
    const { result, page, watch } = setup(refused())
    const onDeleted = vi.fn()
    await act(() => result.current.removeItem('a', { onDeleted }))
    expect(page.setError).toHaveBeenLastCalledWith(DELETE_FAILED)
    expect(onDeleted).not.toHaveBeenCalled()
    expect(watch.times()).toBe(0)
  })

  it('re-reads after a lost reply', async () => {
    const { result, page, watch } = setup('lost')
    await act(() => result.current.removeItem('a'))
    expect(page.setError).toHaveBeenLastCalledWith(ACTION_ERROR)
    expect(watch.times()).toBe(1)
  })

  it('still re-reads after unmount', async () => {
    const { result, unmount, watch } = setup(ok())
    const run = result.current.removeItem('a')
    unmount()
    await run
    expect(watch.times()).toBe(1)
  })
})

describe('removeItemBusy', () => {
  it('deletes through the shared busy flag and re-reads', async () => {
    const { result, watch, fetchMock } = setup(ok())
    let done
    await act(async () => {
      done = await result.current.removeItemBusy('a')
    })
    expect(call(fetchMock).init.method).toBe('DELETE')
    expect(done).toBe(true)
    expect(watch.times()).toBe(1)
    expect(result.current.busy).toBe(false)
  })

  it('reports a refusal and a lost reply', async () => {
    const { result, page, watch } = setup(refused(), 'lost')
    let first
    await act(async () => {
      first = await result.current.removeItemBusy('a')
    })
    expect(first).toBe(false)
    expect(page.setError).toHaveBeenLastCalledWith(DELETE_FAILED)
    expect(watch.times()).toBe(0)
    await act(() => result.current.removeItemBusy('a'))
    expect(page.setError).toHaveBeenLastCalledWith(ACTION_ERROR)
    expect(watch.times()).toBe(1)
  })

  it('still re-reads after unmount', async () => {
    const { result, unmount, watch } = setup(ok())
    const run = result.current.removeItemBusy('a')
    unmount()
    await run
    expect(watch.times()).toBe(1)
  })
})

describe('removeMany', () => {
  it('posts the ids and hands the count to onDeleted before the read', async () => {
    const { result, watch, fetchMock } = setup(ok({ deleted: 2 }))
    const seen = []
    await act(() =>
      result.current.removeMany(['a', 'b'], {
        onDeleted: (n) => seen.push([n, watch.times()]),
      }),
    )
    const { url, init } = call(fetchMock)
    expect(url).toMatch(/\/api\/items\/bulk-delete$/)
    expect(JSON.parse(init.body)).toEqual({ ids: ['a', 'b'] })
    expect(seen).toEqual([[2, 0]])
    expect(watch.times()).toBe(1)
  })

  it('shows the server reason on a refusal, with no re-read', async () => {
    const { result, page, watch } = setup(refused({ detail: 'Nope.' }))
    const onDeleted = vi.fn()
    await act(() => result.current.removeMany(['a'], { onDeleted }))
    expect(page.setError.mock.lastCall[0]).toMatch(
      new RegExp(`^${DELETE_MANY_FAILED}`),
    )
    expect(onDeleted).not.toHaveBeenCalled()
    expect(watch.times()).toBe(0)
  })

  it('re-reads after a lost reply', async () => {
    const { result, page, watch } = setup('lost')
    await act(() => result.current.removeMany(['a']))
    expect(page.setError).toHaveBeenLastCalledWith(ACTION_ERROR)
    expect(watch.times()).toBe(1)
  })

  it('still re-reads after unmount', async () => {
    const { result, unmount, watch } = setup(ok({ deleted: 1 }))
    const run = result.current.removeMany(['a'])
    unmount()
    await run
    expect(watch.times()).toBe(1)
  })
})

describe('redoItem', () => {
  it('posts, goes to the sitting and re-reads', async () => {
    const { result, page, watch, fetchMock } = setup(ok({ sitting_id: 's1' }))
    await act(() => result.current.redoItem('a'))
    const { url, init } = call(fetchMock)
    expect(url).toMatch(/\/api\/items\/a\/redo$/)
    expect(init.method).toBe('POST')
    expect(page.navigate).toHaveBeenCalledWith('/admin/collection/add/s1')
    expect(watch.times()).toBe(1)
  })

  it('says so on a refusal and stays put', async () => {
    const { result, page, watch } = setup(refused())
    await act(() => result.current.redoItem('a'))
    expect(page.setError).toHaveBeenLastCalledWith(REDO_FAILED)
    expect(page.navigate).not.toHaveBeenCalled()
    expect(watch.times()).toBe(0)
  })

  it('re-reads after a lost reply', async () => {
    const { result, page, watch } = setup('lost')
    await act(() => result.current.redoItem('a'))
    expect(page.setError).toHaveBeenLastCalledWith(ACTION_ERROR)
    expect(watch.times()).toBe(1)
  })

  it('still re-reads after unmount', async () => {
    const { result, unmount, watch } = setup(ok({ sitting_id: 's1' }))
    const run = result.current.redoItem('a')
    unmount()
    await run
    expect(watch.times()).toBe(1)
  })
})
