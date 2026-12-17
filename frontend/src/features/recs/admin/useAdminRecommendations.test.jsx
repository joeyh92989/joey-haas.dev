import '@testing-library/jest-dom'
import { act, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderWithAdminClient } from '../../../testing/renderWithAdminClient.jsx'
import { ACTION_ERROR, LOAD_ERROR } from '../../../content/status.js'
import { ADMIN_KEYS } from '../../../lib/adminQueries.js'
import { watchItemsInvalidation } from '../../../testing/watchItemsInvalidation.js'
import { useAdminRecommendations } from './useAdminRecommendations.js'

const DISCOVER_LIST = 'GET /api/recommendations?kind=discover'
const FINISHED = 'GET /api/items?type=game&status=finished'
const RADAR_LIST = 'GET /api/recommendations?kind=radar'
const WATCHING = 'GET /api/recommendations/watching'

const json = (body, status = 200) => ({
  ok: status < 300,
  status,
  json: async () => body,
})

/** A reply the test settles by hand. */
function gate() {
  let resolve
  const promise = new Promise((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const picks = (...ids) => ({
  picks: ids.map((id) => ({ id, title: id.toUpperCase() })),
  personalised: true,
})
const sections = (...ids) => ({
  sections: {
    suggested: ids.map((id) => ({ id, title: id.toUpperCase() })),
    dated_later: [],
    digital: [],
  },
})

/**
 * A fake API: `table` maps "METHOD path" to a reply (or a function of the
 * request's options returning one). `log` lists every request made.
 */
function serve(table) {
  const log = []
  const fetch = vi.fn(async (url, options = {}) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '')
    const key = `${options.method ?? 'GET'} ${path}`
    log.push(key)
    const reply = table[key]
    if (reply === undefined) return json({}, 404)
    return typeof reply === 'function' ? reply(options) : reply
  })
  vi.stubGlobal('fetch', fetch)
  return { table, log, count: (key) => log.filter((k) => k === key).length }
}

const discoverTable = (extra = {}) => ({
  [DISCOVER_LIST]: () => json(picks('a', 'b')),
  [FINISHED]: () => json([{ id: 'g1' }]),
  ...extra,
})
const radarTable = (extra = {}) => ({
  [RADAR_LIST]: () => json(sections('a', 'b')),
  [WATCHING]: () => json([{ id: 'w1' }]),
  ...extra,
})

let hook
function Probe({ kind }) {
  const current = useAdminRecommendations(kind)
  useEffect(() => {
    hook = current
  })
  const { data } = current
  const ids = !data
    ? ''
    : (kind === 'discover' ? data.picks : Object.values(data.sections).flat())
        .map((row) => row.id)
        .join(',')
  return (
    <div>
      <p data-testid="status">{current.status}</p>
      <p data-testid="busy">{String(current.busy)}</p>
      <p data-testid="error">{current.error ?? ''}</p>
      <p data-testid="message">{current.message ?? ''}</p>
      <p data-testid="ids">{ids}</p>
      <p data-testid="extra">{current.extra.length}</p>
    </div>
  )
}

const text = (id) => screen.getByTestId(id)
async function ready(kind, table) {
  const server = serve(table)
  const view = renderWithAdminClient(<Probe kind={kind} />)
  await waitFor(() => expect(text('status')).toHaveTextContent('ready'))
  return { ...server, ...view }
}
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30))
  })

afterEach(() => {
  vi.unstubAllGlobals()
  hook = undefined
})

describe('useAdminRecommendations reads', () => {
  it('discover lists the picks and the finished games', async () => {
    await ready('discover', discoverTable())
    expect(text('ids')).toHaveTextContent('a,b')
    expect(text('extra')).toHaveTextContent('1')
  })

  it('discover still lists picks when the finished-games read fails', async () => {
    await ready('discover', discoverTable({ [FINISHED]: () => json({}, 500) }))
    expect(text('ids')).toHaveTextContent('a,b')
    expect(text('extra')).toHaveTextContent('0')
  })

  it('radar errors when the watching read fails', async () => {
    serve(radarTable({ [WATCHING]: () => json({}, 500) }))
    renderWithAdminClient(<Probe kind="radar" />)
    await waitFor(() => expect(text('status')).toHaveTextContent('error'))
    expect(text('error')).toHaveTextContent(LOAD_ERROR)
  })

  it('radar reads its list and the watching list', async () => {
    const { count } = await ready('radar', radarTable())
    expect(text('ids')).toHaveTextContent('a,b')
    expect(text('extra')).toHaveTextContent('1')
    expect(count(RADAR_LIST)).toBe(1)
    expect(count(WATCHING)).toBe(1)
  })

  it.each([401, 403])('a %i is unauthorized', async (status) => {
    serve(discoverTable({ [DISCOVER_LIST]: () => json({}, status) }))
    renderWithAdminClient(<Probe kind="discover" />)
    await waitFor(() =>
      expect(text('status')).toHaveTextContent('unauthorized'),
    )
  })

  it('a 401 on the extra read is unauthorized too', async () => {
    serve(radarTable({ [WATCHING]: () => json({}, 401) }))
    renderWithAdminClient(<Probe kind="radar" />)
    await waitFor(() =>
      expect(text('status')).toHaveTextContent('unauthorized'),
    )
  })

  it('retry reads again, showing loading until the list lands', async () => {
    const table = discoverTable({ [DISCOVER_LIST]: () => json({}, 500) })
    serve(table)
    renderWithAdminClient(<Probe kind="discover" />)
    await waitFor(() => expect(text('status')).toHaveTextContent('error'))
    const held = gate()
    table[DISCOVER_LIST] = async () => {
      await held.promise
      return json(picks('c'))
    }
    act(() => hook.retry())
    await waitFor(() => expect(text('status')).toHaveTextContent('loading'))
    expect(text('error')).toHaveTextContent('')
    await act(async () => held.resolve())
    await waitFor(() => expect(text('status')).toHaveTextContent('ready'))
    expect(text('ids')).toHaveTextContent('c')
  })

  it('aborts the in-flight read on unmount', async () => {
    const signals = []
    const held = gate()
    serve(
      discoverTable({
        [DISCOVER_LIST]: async (options) => {
          signals.push(options.signal)
          await held.promise
          return json(picks('a'))
        },
      }),
    )
    const { unmount } = renderWithAdminClient(<Probe kind="discover" />)
    await waitFor(() => expect(signals).toHaveLength(1))
    expect(signals[0].aborted).toBe(false)
    unmount()
    await waitFor(() => expect(signals[0].aborted).toBe(true))
    held.resolve()
  })
})

describe('useAdminRecommendations generate', () => {
  it('passes the body, hands the result to onResult and reads the list again', async () => {
    const table = discoverTable({
      'POST /api/recommendations/generate': () => json({ count: 2 }),
    })
    const { log } = await ready('discover', table)
    let sent
    table['POST /api/recommendations/generate'] = (options) => {
      sent = JSON.parse(options.body)
      return json({ count: 2 })
    }
    table[DISCOVER_LIST] = () => json(picks('x', 'y', 'z'))
    const onResult = vi.fn()
    await act(async () => {
      await hook.generate({ kind: 'discover', popularity: 'deep' }, onResult)
    })
    expect(sent).toEqual({ kind: 'discover', popularity: 'deep' })
    expect(onResult).toHaveBeenCalledWith({ count: 2 })
    expect(text('ids')).toHaveTextContent('x,y,z')
    expect(text('busy')).toHaveTextContent('false')
    expect(log.filter((k) => k === DISCOVER_LIST)).toHaveLength(2)
  })

  it('keeps the generate error when the reload after a failed generate fails (#955)', async () => {
    const table = discoverTable({
      'POST /api/recommendations/generate': () =>
        json({ detail: 'Out of Gemini requests' }, 429),
    })
    const { count } = await ready('discover', table)
    table[DISCOVER_LIST] = () => json({}, 500)
    await act(async () => {
      await hook.generate({ kind: 'discover' }, vi.fn())
    })
    expect(count(DISCOVER_LIST)).toBe(2)
    expect(text('error')).toHaveTextContent('Out of Gemini requests')
    expect(text('status')).toHaveTextContent('ready')
    expect(text('ids')).toHaveTextContent('a,b')
  })

  it('shows the load error when the reload after a good generate fails', async () => {
    const table = discoverTable({
      'POST /api/recommendations/generate': () => json({ count: 1 }),
    })
    await ready('discover', table)
    table[DISCOVER_LIST] = () => json({}, 500)
    await act(async () => {
      await hook.generate({ kind: 'discover' }, vi.fn())
    })
    expect(text('status')).toHaveTextContent('error')
    expect(text('error')).toHaveTextContent(LOAD_ERROR)
  })

  it('holds busy until the reload lands', async () => {
    const table = discoverTable({
      'POST /api/recommendations/generate': () => json({ count: 1 }),
    })
    const server = await ready('discover', table)
    const held = gate()
    table[DISCOVER_LIST] = async () => {
      await held.promise
      return json(picks('n'))
    }
    const { log } = server
    let done
    act(() => {
      done = hook.generate({ kind: 'discover' }, vi.fn())
    })
    await waitFor(() =>
      expect(log).toContain('POST /api/recommendations/generate'),
    )
    await settle()
    expect(text('busy')).toHaveTextContent('true')
    expect(text('ids')).toHaveTextContent('a,b')
    await act(async () => {
      held.resolve()
      await done
    })
    expect(text('busy')).toHaveTextContent('false')
    expect(text('ids')).toHaveTextContent('n')
  })

  it('a thrown generate sets the action error and still reads the list', async () => {
    const table = discoverTable({
      'POST /api/recommendations/generate': () => {
        throw new TypeError('network')
      },
    })
    const { count } = await ready('discover', table)
    await act(async () => {
      await hook.generate({ kind: 'discover' }, vi.fn())
    })
    expect(text('error')).toHaveTextContent(ACTION_ERROR)
    expect(count(DISCOVER_LIST)).toBe(2)
  })

  it('clears the error and message when it starts', async () => {
    const table = discoverTable({
      'POST /api/recommendations/generate': () => json({ count: 1 }),
    })
    await ready('discover', table)
    act(() => {
      hook.setError('old error')
      hook.setMessage('old message')
    })
    expect(text('error')).toHaveTextContent('old error')
    await act(async () => {
      await hook.generate({ kind: 'discover' }, vi.fn())
    })
    expect(text('error')).toHaveTextContent('')
    expect(text('message')).toHaveTextContent('')
  })

  it('a generate settling after unmount reads nothing but invalidates the list', async () => {
    const held = gate()
    const table = discoverTable({
      'POST /api/recommendations/generate': async () => {
        await held.promise
        return json({ count: 1 })
      },
    })
    const { unmount, client, count } = await ready('discover', table)
    expect(client.getQueryState(ADMIN_KEYS.recsDiscover).isInvalidated).toBe(
      false,
    )
    let done
    act(() => {
      done = hook.generate({ kind: 'discover' }, vi.fn())
    })
    unmount()
    await act(async () => {
      held.resolve()
      await done
    })
    expect(count(DISCOVER_LIST)).toBe(1)
    expect(client.getQueryState(ADMIN_KEYS.recsDiscover).isInvalidated).toBe(
      true,
    )
  })
})

describe('useAdminRecommendations answer', () => {
  const answerPath = (id, action) => `POST /api/recommendations/${id}/${action}`

  it('drops the card on success and hands the row to onAnswered, with no re-read on discover', async () => {
    const { count } = await ready(
      'discover',
      discoverTable({ [answerPath('a', 'own')]: () => json({}) }),
    )
    const onAnswered = vi.fn()
    await act(async () => {
      await hook.answer({ id: 'a', title: 'A' }, 'own', onAnswered)
    })
    expect(text('ids')).toHaveTextContent(/^b$/)
    expect(onAnswered).toHaveBeenCalledWith({ id: 'a', title: 'A' }, 'own')
    expect(count(DISCOVER_LIST)).toBe(1)
    expect(text('busy')).toHaveTextContent('false')
  })

  it('a 409 is the answer: its words, the card dropped, no re-read', async () => {
    const { count } = await ready(
      'discover',
      discoverTable({
        [answerPath('a', 'want')]: () =>
          json({ detail: 'Already on your shelf' }, 409),
      }),
    )
    await act(async () => {
      await hook.answer({ id: 'a', title: 'A' }, 'want')
    })
    expect(text('error')).toHaveTextContent('A: Already on your shelf')
    expect(text('ids')).toHaveTextContent(/^b$/)
    expect(count(DISCOVER_LIST)).toBe(1)
  })

  it('a 409 without a detail says already answered', async () => {
    await ready(
      'discover',
      discoverTable({ [answerPath('a', 'want')]: () => json({}, 409) }),
    )
    await act(async () => {
      await hook.answer({ id: 'a', title: 'A' }, 'want')
    })
    expect(text('error')).toHaveTextContent('A: already answered')
  })

  it('another non-OK answer keeps the card and shows the error', async () => {
    const { count } = await ready(
      'discover',
      discoverTable({
        [answerPath('a', 'own')]: () => json({ detail: 'Nope' }, 500),
      }),
    )
    const onAnswered = vi.fn()
    await act(async () => {
      await hook.answer({ id: 'a', title: 'A' }, 'own', onAnswered)
    })
    expect(text('error')).toHaveTextContent('Nope')
    expect(text('ids')).toHaveTextContent('a,b')
    expect(onAnswered).not.toHaveBeenCalled()
    expect(count(DISCOVER_LIST)).toBe(1)
  })

  it('a lost reply sets the action error and reads the list to learn the truth', async () => {
    const table = discoverTable({
      [answerPath('a', 'own')]: () => {
        throw new TypeError('network')
      },
    })
    const { count } = await ready('discover', table)
    table[DISCOVER_LIST] = () => json(picks('b'))
    await act(async () => {
      await hook.answer({ id: 'a', title: 'A' }, 'own')
    })
    expect(text('error')).toHaveTextContent(ACTION_ERROR)
    expect(count(DISCOVER_LIST)).toBe(2)
    expect(text('ids')).toHaveTextContent(/^b$/)
    expect(text('busy')).toHaveTextContent('false')
  })

  it('an answer resolving after unmount still invalidates', async () => {
    const held = gate()
    const { unmount, client, count } = await ready(
      'discover',
      discoverTable({
        [answerPath('a', 'own')]: async () => {
          await held.promise
          throw new TypeError('network')
        },
      }),
    )
    let done
    act(() => {
      done = hook.answer({ id: 'a', title: 'A' }, 'own')
    })
    unmount()
    await act(async () => {
      held.resolve()
      await done
    })
    expect(count(DISCOVER_LIST)).toBe(1)
    expect(client.getQueryState(ADMIN_KEYS.recsDiscover).isInvalidated).toBe(
      true,
    )
  })

  describe('the shared items read', () => {
    const answerOnce = async (kind, action, reply) => {
      const view = await ready(
        kind,
        (kind === 'discover' ? discoverTable : radarTable)({
          [answerPath('a', action)]: reply,
        }),
      )
      return { ...view, items: watchItemsInvalidation(view.client) }
    }
    const answerA = (action) =>
      act(async () => {
        await hook.answer({ id: 'a', title: 'A' }, action)
      })

    it('own invalidates items once', async () => {
      const { items } = await answerOnce('discover', 'own', () => json({}))
      await answerA('own')
      expect(items.times()).toBe(1)
    })

    it('want invalidates items on radar, holding busy until the re-read lands', async () => {
      const { items } = await answerOnce('radar', 'want', () => json({}))
      const release = items.hold()
      let done
      act(() => {
        done = hook.answer({ id: 'a', title: 'A' }, 'want')
      })
      await waitFor(() => expect(items.times()).toBe(1))
      expect(text('busy')).toHaveTextContent('true')
      await act(async () => {
        release()
        await done
      })
      expect(text('busy')).toHaveTextContent('false')
    })

    it('dismiss does not touch items', async () => {
      const { items } = await answerOnce('discover', 'dismiss', () => json({}))
      await answerA('dismiss')
      expect(items.times()).toBe(0)
    })

    it('a 409 does not touch items', async () => {
      const { items } = await answerOnce('discover', 'own', () =>
        json({ detail: 'x' }, 409),
      )
      await answerA('own')
      expect(items.times()).toBe(0)
    })

    it('another non-OK answer does not touch items', async () => {
      const { items } = await answerOnce('radar', 'own', () => json({}, 500))
      await answerA('own')
      expect(items.times()).toBe(0)
    })

    const lost = () => {
      throw new TypeError('network')
    }

    it('a lost reply on own invalidates items', async () => {
      const { items } = await answerOnce('discover', 'own', lost)
      await answerA('own')
      expect(items.times()).toBe(1)
    })

    it('a lost reply on dismiss does not', async () => {
      const { items } = await answerOnce('discover', 'dismiss', lost)
      await answerA('dismiss')
      expect(items.times()).toBe(0)
    })

    it('still invalidates items after unmount', async () => {
      const held = gate()
      const { unmount, items } = await answerOnce(
        'discover',
        'own',
        async () => {
          await held.promise
          return json({})
        },
      )
      let done
      act(() => {
        done = hook.answer({ id: 'a', title: 'A' }, 'own')
      })
      unmount()
      await act(async () => {
        held.resolve()
        await done
      })
      expect(items.times()).toBe(1)
    })
  })

  it('a list read in flight when an answer is pressed cannot revive the card', async () => {
    const table = discoverTable({ [answerPath('a', 'own')]: () => json({}) })
    const { client } = await ready('discover', table)
    const held = gate()
    table[DISCOVER_LIST] = async () => {
      await held.promise
      return json(picks('a', 'b'))
    }
    act(() => {
      void client.invalidateQueries({ queryKey: ADMIN_KEYS.recsDiscover })
    })
    await settle()
    await act(async () => {
      await hook.answer({ id: 'a', title: 'A' }, 'own')
    })
    expect(text('ids')).toHaveTextContent(/^b$/)
    await act(async () => {
      held.resolve()
    })
    await settle()
    expect(text('ids')).toHaveTextContent(/^b$/)
  })

  it('radar drops from every section and reads again after a want, holding busy', async () => {
    const table = radarTable({
      [RADAR_LIST]: () =>
        json({
          sections: {
            suggested: [{ id: 'b', title: 'B' }],
            dated_later: [{ id: 'a', title: 'A' }],
            digital: [{ id: 'd', title: 'D' }],
          },
        }),
      [answerPath('a', 'want')]: () => json({}),
    })
    const { count } = await ready('radar', table)
    expect(text('ids')).toHaveTextContent('b,a,d')
    const held = gate()
    table[RADAR_LIST] = async () => {
      await held.promise
      return json(sections('b', 'c'))
    }
    table[WATCHING] = () => json([{ id: 'w1' }, { id: 'w2' }])
    const onAnswered = vi.fn()
    let done
    act(() => {
      done = hook.answer({ id: 'a', title: 'A' }, 'want', onAnswered)
    })
    await waitFor(() => expect(onAnswered).toHaveBeenCalled())
    await settle()
    expect(text('busy')).toHaveTextContent('true')
    expect(text('ids')).toHaveTextContent(/^b,d$/)
    await act(async () => {
      held.resolve()
      await done
    })
    expect(text('busy')).toHaveTextContent('false')
    expect(text('ids')).toHaveTextContent('b,c')
    expect(text('extra')).toHaveTextContent('2')
    expect(count(RADAR_LIST)).toBe(2)
  })

  it('radar does not read again after a skip', async () => {
    const { count } = await ready(
      'radar',
      radarTable({ [answerPath('a', 'skip')]: () => json({}) }),
    )
    await act(async () => {
      await hook.answer({ id: 'a', title: 'A' }, 'skip')
    })
    expect(text('ids')).toHaveTextContent(/^b$/)
    expect(count(RADAR_LIST)).toBe(1)
  })
})

describe('useAdminRecommendations refreshPersonalised', () => {
  it('updates only the personalised flag, keeping a dropped card dropped', async () => {
    const table = discoverTable({
      'POST /api/recommendations/a/own': () => json({}),
    })
    const { client } = await ready('discover', table)
    await act(async () => {
      await hook.answer({ id: 'a', title: 'A' }, 'own')
    })
    table[DISCOVER_LIST] = () => ({
      ...json({ ...picks('a', 'b'), personalised: false }),
    })
    await act(async () => {
      await hook.refreshPersonalised()
    })
    const cached = client.getQueryData(ADMIN_KEYS.recsDiscover)
    expect(cached.personalised).toBe(false)
    expect(cached.picks.map((row) => row.id)).toEqual(['b'])
  })
})
