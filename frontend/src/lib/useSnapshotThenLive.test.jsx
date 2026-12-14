import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { READ_DEADLINE_MS } from './waits.js'
import { readSnapshot } from './snapshot.js'
import { useSnapshotThenLive } from './useSnapshotThenLive.js'

// Records every call to a useState setter, so a test can prove the hook sets
// no state once it is unmounted (React 19 no longer warns about that).
const setterCalls = vi.hoisted(() => vi.fn())

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    useState: (initial) => {
      const [value, set] = actual.useState(initial)
      return [
        value,
        (next) => {
          setterCalls()
          set(next)
        },
      ]
    },
  }
})

vi.mock('./snapshot.js', async (importOriginal) => ({
  ...(await importOriginal()),
  readSnapshot: vi.fn(),
}))

// Every list What's next reads: the live body is held to the snapshot's shape.
const BODY = {
  tonight: { up_next: null, picks: [] },
  wanted: [],
  buy_now: [],
  preorders: [],
  later: [],
  not_on_cartridge: [],
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('useSnapshotThenLive', () => {
  it('shares one live request between two hooks of the same name', async () => {
    vi.mocked(readSnapshot).mockResolvedValue(null)
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => BODY })
    vi.stubGlobal('fetch', fetchMock)
    const { result } = renderHook(() => ({
      a: useSnapshotThenLive('next'),
      b: useSnapshotThenLive('next'),
    }))
    await waitFor(() => {
      expect(result.current.a.live).toBe(true)
      expect(result.current.b.live).toBe(true)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    vi.mocked(readSnapshot).mockReset()
  })

  it('makes no read at all while disabled, and reads once enabled', async () => {
    vi.mocked(readSnapshot).mockResolvedValue(BODY)
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => BODY })
    vi.stubGlobal('fetch', fetchMock)
    const { result, rerender } = renderHook(
      ({ enabled }) => useSnapshotThenLive('next', { enabled }),
      { initialProps: { enabled: false } },
    )
    await act(async () => {})
    expect(fetchMock).not.toHaveBeenCalled()
    expect(readSnapshot).not.toHaveBeenCalled()
    expect(result.current.data).toBeNull()
    rerender({ enabled: true })
    await waitFor(() => expect(result.current.live).toBe(true))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('paints the snapshot, then live data replaces it', async () => {
    vi.mocked(readSnapshot).mockResolvedValue({
      ...BODY,
      buy_now: [{ title: 'Old' }],
    })
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => BODY }),
    )
    const { result } = renderHook(() => useSnapshotThenLive('next'))
    await waitFor(() => expect(result.current.live).toBe(true))
    expect(result.current.data.buy_now).toEqual([])
  })

  it('keeps a painted snapshot when the API fails', async () => {
    vi.mocked(readSnapshot).mockResolvedValue(BODY)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')))
    const { result } = renderHook(() => useSnapshotThenLive('next'))
    await waitFor(() => expect(result.current.failed).toBe(true))
    expect(result.current.data).toEqual(BODY)
  })

  it('ignores a live body of the wrong shape', async () => {
    vi.mocked(readSnapshot).mockResolvedValue(null)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
    )
    const { result } = renderHook(() => useSnapshotThenLive('next'))
    await waitFor(() => expect(result.current.failed).toBe(true))
    expect(result.current.data).toBeNull()
  })

  it('does not let a late snapshot overwrite live data', async () => {
    let resolveSnapshot
    vi.mocked(readSnapshot).mockReturnValue(
      new Promise((resolve) => {
        resolveSnapshot = resolve
      }),
    )
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => BODY }),
    )
    const { result } = renderHook(() => useSnapshotThenLive('next'))
    await waitFor(() => expect(result.current.live).toBe(true))
    resolveSnapshot({ ...BODY, buy_now: [{ title: 'Old' }] })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(result.current.data.buy_now).toEqual([])
  })

  it('sets no state after unmount', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    let resolveFetch
    vi.mocked(readSnapshot).mockResolvedValue(BODY)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolveFetch = resolve
        }),
      ),
    )
    const { unmount } = renderHook(() => useSnapshotThenLive('next'))
    unmount()
    setterCalls.mockClear()
    resolveFetch({ ok: true, json: async () => BODY })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(setterCalls).not.toHaveBeenCalled()
    expect(errors).not.toHaveBeenCalled()
  })

  it('sets no state after unmount when the API fails', async () => {
    let rejectFetch
    vi.mocked(readSnapshot).mockResolvedValue(BODY)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockReturnValue(
        new Promise((_, reject) => {
          rejectFetch = reject
        }),
      ),
    )
    const { unmount } = renderHook(() => useSnapshotThenLive('next'))
    unmount()
    setterCalls.mockClear()
    rejectFetch(new Error('down'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(setterCalls).not.toHaveBeenCalled()
  })

  it('reads the live stats for games only, as the snapshot holds them', async () => {
    vi.mocked(readSnapshot).mockResolvedValue(null)
    const stats = { total: 1, rating_histogram: {}, finishes_by_month: {} }
    const fetchMock = vi.fn(() =>
      Promise.resolve({ ok: true, json: async () => stats }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const { result } = renderHook(() => useSnapshotThenLive('stats'))
    await waitFor(() => expect(result.current.live).toBe(true))
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/api/public/stats?type=game',
    )
  })

  it('forgets the previous name when the name changes', async () => {
    vi.mocked(readSnapshot).mockResolvedValue(null)
    vi.stubGlobal(
      'fetch',
      vi.fn((url) =>
        url.includes('/api/public/next')
          ? Promise.resolve({ ok: true, json: async () => BODY })
          : new Promise(() => {}),
      ),
    )
    const { result, rerender } = renderHook(
      ({ name }) => useSnapshotThenLive(name),
      { initialProps: { name: 'next' } },
    )
    await waitFor(() => expect(result.current.live).toBe(true))
    rerender({ name: 'stats' })
    expect(result.current).toMatchObject({
      data: null,
      live: false,
      failed: false,
    })
  })

  it('fails at the deadline when the live read hangs, keeping the snapshot', async () => {
    vi.useFakeTimers()
    vi.mocked(readSnapshot).mockResolvedValue(BODY)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    const { result } = renderHook(() => useSnapshotThenLive('next'))
    await act(() => vi.advanceTimersByTimeAsync(READ_DEADLINE_MS + 1))
    expect(result.current.failed).toBe(true)
    expect(result.current.data).toEqual(BODY)
    vi.useRealTimers()
  })

  it('retry re-runs the live read, clears failed and keeps painted data', async () => {
    vi.mocked(readSnapshot).mockResolvedValue({
      ...BODY,
      buy_now: [{ title: 'Old' }],
    })
    vi.mocked(readSnapshot).mockClear()
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce({ ok: true, json: async () => BODY })
    vi.stubGlobal('fetch', fetchMock)
    const { result } = renderHook(() => useSnapshotThenLive('next'))
    await waitFor(() => expect(result.current.failed).toBe(true))
    expect(result.current.data.buy_now).toHaveLength(1)
    act(() => {
      result.current.retry()
    })
    expect(result.current.failed).toBe(false)
    expect(result.current.data.buy_now).toHaveLength(1)
    await waitFor(() => expect(result.current.live).toBe(true))
    expect(result.current.data.buy_now).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(readSnapshot).toHaveBeenCalledTimes(1)
  })

  it('retry resolves with whether the re-read failed', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce({ ok: true, json: async () => BODY })
    vi.stubGlobal('fetch', fetchMock)
    const { result } = renderHook(() => useSnapshotThenLive('next'))
    await waitFor(() => expect(result.current.failed).toBe(true))
    let landed
    act(() => {
      landed = result.current.retry()
    })
    await expect(landed).resolves.toEqual({ failed: false })
  })

  it('retry resolves failed at once while disabled (#970)', async () => {
    const { result } = renderHook(() =>
      useSnapshotThenLive('next', { enabled: false }),
    )
    let landed
    act(() => {
      landed = result.current.retry()
    })
    await expect(landed).resolves.toEqual({ failed: true })
  })

  it('retry resolves failed when a name change supersedes it (#970)', async () => {
    vi.mocked(readSnapshot).mockResolvedValue(null)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    const { result, rerender } = renderHook(
      ({ name }) => useSnapshotThenLive(name),
      { initialProps: { name: 'next' } },
    )
    let landed
    act(() => {
      landed = result.current.retry()
    })
    rerender({ name: 'items' })
    await expect(landed).resolves.toEqual({ failed: true })
  })
})
