import { describe, expect, it, vi } from 'vitest'
import { ADMIN_KEYS, createAdminQueryClient } from './adminQueries.js'
import { refreshRecs } from './refreshRecs.js'

describe('refreshRecs', () => {
  it('invalidates the three recommendation reads and returns the promise', async () => {
    const client = createAdminQueryClient()
    const spy = vi.spyOn(client, 'invalidateQueries')
    const done = refreshRecs(client)
    expect(done).toBeInstanceOf(Promise)
    await done
    const keys = spy.mock.calls.map(([filters]) => filters.queryKey)
    expect(keys).toEqual([
      ADMIN_KEYS.recsDiscover,
      ADMIN_KEYS.recsRadar,
      ADMIN_KEYS.recsWatching,
    ])
  })

  it('marks cached recommendation data stale and leaves other keys alone', async () => {
    const client = createAdminQueryClient()
    for (const key of [
      ADMIN_KEYS.recsDiscover,
      ADMIN_KEYS.recsRadar,
      ADMIN_KEYS.recsWatching,
      ADMIN_KEYS.items,
    ])
      client.setQueryData(key, [])
    await refreshRecs(client)
    expect(client.getQueryState(ADMIN_KEYS.recsDiscover).isInvalidated).toBe(
      true,
    )
    expect(client.getQueryState(ADMIN_KEYS.recsRadar).isInvalidated).toBe(true)
    expect(client.getQueryState(ADMIN_KEYS.recsWatching).isInvalidated).toBe(
      true,
    )
    expect(client.getQueryState(ADMIN_KEYS.items).isInvalidated).toBe(false)
  })
})
