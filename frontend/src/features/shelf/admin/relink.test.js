import { afterEach, describe, expect, it, vi } from 'vitest'
import { relinkRecord } from './relink.js'

const reply = (ok, body = {}) => ({
  ok,
  status: ok ? 200 : 400,
  json: async () => body,
})
const CANDIDATE = { external_source: 'igdb', external_id: '42', title: 'x' }

function stub(...answers) {
  const fetchMock = vi.fn()
  for (const a of answers) fetchMock.mockResolvedValueOnce(a)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

describe('relinkRecord', () => {
  it('stores the link with its type, then calls the refresh route given', async () => {
    const refreshed = reply(true, { id: 'abc', title: 'New' })
    const fetchMock = stub(reply(true), refreshed)

    const result = await relinkRecord('abc', {
      type: 'game',
      candidate: CANDIDATE,
      refreshPath: '/api/items/abc/refresh-metadata',
    })

    const [linkUrl, link] = fetchMock.mock.calls[0]
    expect(String(linkUrl)).toMatch(/\/api\/items\/abc$/)
    expect(link.method).toBe('PATCH')
    expect(link.credentials).toBe('include')
    expect(JSON.parse(link.body)).toEqual({
      type: 'game',
      external_source: 'igdb',
      external_id: '42',
    })
    const [refreshUrl, refresh] = fetchMock.mock.calls[1]
    expect(String(refreshUrl)).toMatch(/\/api\/items\/abc\/refresh-metadata$/)
    expect(refresh.method).toBe('POST')
    expect(result).toEqual({ step: 'done', refreshed })
  })

  it('stops after a refused link, without refreshing', async () => {
    const fetchMock = stub(reply(false))
    const result = await relinkRecord('abc', {
      type: 'comic',
      candidate: CANDIDATE,
      refreshPath: '/api/comics/abc/refresh',
    })
    expect(result).toEqual({ step: 'link' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('hands back the linked item when the refresh is refused', async () => {
    const linkedItem = { id: 'abc', external_id: '42' }
    const fetchMock = stub(reply(true, linkedItem), reply(false))
    const result = await relinkRecord('abc', {
      type: 'comic',
      candidate: CANDIDATE,
      refreshPath: '/api/comics/abc/refresh',
    })
    expect(String(fetchMock.mock.calls[1][0])).toMatch(
      /\/api\/comics\/abc\/refresh$/,
    )
    expect(result).toEqual({ step: 'refresh', linked: linkedItem })
  })

  it('lets a network error through to the caller', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await expect(
      relinkRecord('abc', {
        type: 'game',
        candidate: CANDIDATE,
        refreshPath: '/x',
      }),
    ).rejects.toThrow('offline')
  })
})
