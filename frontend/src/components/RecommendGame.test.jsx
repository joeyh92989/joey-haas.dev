import '@testing-library/jest-dom'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import RecommendGame from './RecommendGame.jsx'
import { ACTION_ERROR, SUBMIT_REJECTED, WAKING } from '../content/status.js'

const json = (status, body) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  )

let fetchMock
let posts // submissions the fake server stored
let tokenCalls

// The fake copies the server (backend/submissions.py): a token younger than
// MIN_AGE answers a silent 202 and stores nothing.
const MIN_AGE_MS = 3000

function route(handlers) {
  // handlers.post is a list of [status, body] answered in order.
  const answers = [...handlers.post]
  let tokens = 0
  const issued = {}
  fetchMock.mockImplementation((url, options = {}) => {
    if (String(url).endsWith('/api/public/submissions/token')) {
      tokens += 1
      tokenCalls += 1
      issued[`tok-${tokens}`] = Date.now()
      return json(200, { token: `tok-${tokens}` })
    }
    const sent = JSON.parse(options.body)
    if (Date.now() - issued[sent.token] < MIN_AGE_MS) {
      return json(202, { ok: true }) // silent: nothing stored
    }
    posts.push(sent)
    const [status, body] = answers.shift() ?? [202, { ok: true }]
    if (status === 'network') return Promise.reject(new TypeError('offline'))
    return json(status, body)
  })
}

async function open() {
  await userEvent.click(screen.getByText('Recommend a game'))
}

async function fill(title = 'Hades') {
  await userEvent.type(screen.getByLabelText(/^Game/), title)
}

// Click Send, then let the 3 s token-age wait (twice, for a stale retry) pass.
const send = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(7000)
  })
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  posts = []
  tokenCalls = 0
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('RecommendGame', () => {
  it('fetches the token on first open only', async () => {
    route({ post: [] })
    render(<RecommendGame />)
    expect(fetchMock).not.toHaveBeenCalled()
    await open()
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const summary = screen.getByText('Recommend a game')
    expect(summary.closest('details')).toHaveAttribute('open')
    await userEvent.click(summary) // close
    expect(summary.closest('details')).not.toHaveAttribute('open')
    await userEvent.click(summary) // reopen
    expect(summary.closest('details')).toHaveAttribute('open')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('has a hidden, unfocusable honeypot named website', async () => {
    route({ post: [] })
    render(<RecommendGame />)
    await open()
    const trap = document.querySelector('input[name="website"]')
    expect(trap).not.toBeNull()
    expect(trap).toHaveAttribute('tabindex', '-1')
    expect(trap).toHaveAttribute('autocomplete', 'off')
    expect(trap.closest('[aria-hidden="true"]')).not.toBeNull()
  })

  it('counts the why field against 500', async () => {
    route({ post: [] })
    render(<RecommendGame />)
    await open()
    await userEvent.type(screen.getByLabelText(/^Why/), 'hello')
    expect(screen.getByText('5 / 500')).toBeInTheDocument()
    expect(screen.getByLabelText(/^Why/)).toHaveAttribute('maxlength', '500')
  })

  it('posts the contract body and shows the thanks on 202', async () => {
    route({ post: [[202, { ok: true }]] })
    render(<RecommendGame />)
    await open()
    await fill()
    await userEvent.type(screen.getByLabelText(/^Your name/), 'Sam')
    await send()
    expect(await screen.findByText('Thanks — I read every one.')).toBeVisible()
    expect(posts).toHaveLength(1)
    expect(posts[0]).toMatchObject({
      kind: 'game',
      title: 'Hades',
      by_name: 'Sam',
      message: '',
      website: '',
      token: 'tok-1',
    })
    expect(posts[0].request_id).toMatch(/^[0-9a-f-]{36}$/)
    const call = fetchMock.mock.calls.find(([, o]) => o?.method === 'POST')
    expect(call[1].credentials).toBe('include')
  })

  it('does not send without a title', async () => {
    route({ post: [] })
    render(<RecommendGame />)
    await open()
    await send()
    expect(posts).toHaveLength(0)
  })

  it('draws Send from Button, not the legacy btn class', async () => {
    render(<RecommendGame />)
    await open()
    expect(screen.getByRole('button', { name: 'Send' })).not.toHaveClass('btn')
  })

  it('says WAKING after 3 s of sending', async () => {
    let release
    fetchMock.mockImplementation((url) => {
      if (String(url).endsWith('/token')) return json(200, { token: 't' })
      return new Promise((resolve) => {
        release = () => resolve(new Response('{"ok":true}', { status: 202 }))
      })
    })
    render(<RecommendGame />)
    await open()
    await fill()
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled()
    expect(screen.queryByText(WAKING)).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100)
    })
    expect(screen.getByText(WAKING)).toBeInTheDocument()
    await act(async () => release())
    expect(await screen.findByText('Thanks — I read every one.')).toBeVisible()
  })

  it('shows the cap copy on 429 and keeps the draft', async () => {
    route({ post: [[429, { detail: 'cap' }]] })
    render(<RecommendGame />)
    await open()
    await fill()
    await send()
    expect(
      await screen.findByText('That’s enough for today. Try again tomorrow.'),
    ).toBeVisible()
    expect(screen.getByLabelText(/^Game/)).toHaveValue('Hades')
  })

  it('retries once with a new token and the same request_id on stale', async () => {
    route({
      post: [
        [422, { detail: 'stale' }],
        [202, { ok: true }],
      ],
    })
    render(<RecommendGame />)
    await open()
    await fill()
    await send()
    expect(await screen.findByText('Thanks — I read every one.')).toBeVisible()
    expect(posts).toHaveLength(2)
    expect(posts[0].token).toBe('tok-1')
    expect(posts[1].token).toBe('tok-2')
    expect(posts[1].request_id).toBe(posts[0].request_id)
  })

  it('retries stale only once', async () => {
    route({
      post: [
        [422, { detail: 'stale' }],
        [422, { detail: 'stale' }],
        [202, { ok: true }],
      ],
    })
    render(<RecommendGame />)
    await open()
    await fill()
    await send()
    expect(await screen.findByRole('alert')).toHaveTextContent(ACTION_ERROR)
    expect(posts).toHaveLength(2)
  })

  it('shows an error line on other 422 and keeps the draft', async () => {
    route({ post: [[422, { detail: 'invalid' }]] })
    render(<RecommendGame />)
    await open()
    await fill()
    await send()
    expect(await screen.findByRole('alert')).toHaveTextContent(SUBMIT_REJECTED)
    expect(screen.getByLabelText(/^Game/)).toHaveValue('Hades')
    expect(posts).toHaveLength(1)
  })

  it('shows the fields copy on 413, not the unreachable copy', async () => {
    route({ post: [[413, {}]] })
    render(<RecommendGame />)
    await open()
    await fill()
    await send()
    expect(await screen.findByRole('alert')).toHaveTextContent(SUBMIT_REJECTED)
  })

  it('shows an error line on 5xx and on network failure, reusing request_id', async () => {
    route({ post: [[500, {}], ['network'], [202, { ok: true }]] })
    render(<RecommendGame />)
    await open()
    await fill()
    await send()
    expect(await screen.findByRole('alert')).toBeVisible()
    await send()
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(await screen.findByRole('alert')).toBeVisible()
    await send()
    expect(await screen.findByText('Thanks — I read every one.')).toBeVisible()
    expect(new Set(posts.map((p) => p.request_id)).size).toBe(1)
  })

  it('waits out the token age before posting (open then submit at once)', async () => {
    route({ post: [] })
    render(<RecommendGame />)
    await open()
    await fill()
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500)
    })
    expect(
      fetchMock.mock.calls.filter(([, o]) => o?.method === 'POST'),
    ).toHaveLength(0)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700)
    })
    expect(await screen.findByText('Thanks — I read every one.')).toBeVisible()
    expect(posts).toHaveLength(1)
  })

  it('waits again before the stale retry', async () => {
    route({
      post: [
        [422, { detail: 'stale' }],
        [202, { ok: true }],
      ],
    })
    render(<RecommendGame />)
    await open()
    await fill()
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3200)
    })
    const sentPosts = () =>
      fetchMock.mock.calls.filter(([, o]) => o?.method === 'POST').length
    expect(sentPosts()).toBe(1) // first post out, stale answered, retry waiting
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500)
    })
    expect(sentPosts()).toBe(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700)
    })
    expect(await screen.findByText('Thanks — I read every one.')).toBeVisible()
    expect(posts).toHaveLength(2)
    expect(posts[1].token).toBe('tok-2')
  })

  it('shares one token fetch when the open fetch is still in flight', async () => {
    let releaseToken
    fetchMock.mockImplementation((url, options = {}) => {
      if (String(url).endsWith('/token')) {
        tokenCalls += 1
        return new Promise((resolve) => {
          releaseToken = () =>
            resolve(new Response('{"token":"t"}', { status: 200 }))
        })
      }
      posts.push(JSON.parse(options.body))
      return json(202, { ok: true })
    })
    render(<RecommendGame />)
    await open()
    await fill()
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(tokenCalls).toBe(1)
    await act(async () => releaseToken())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3200)
    })
    expect(tokenCalls).toBe(1)
    expect(posts).toHaveLength(1)
  })

  it('has a status line before anything is sent, and moves focus to the thanks', async () => {
    route({ post: [[202, { ok: true }]] })
    render(<RecommendGame />)
    await open()
    const status = screen.getByRole('status')
    expect(status).toBeEmptyDOMElement()
    await fill()
    await send()
    expect(screen.getByRole('status')).toBe(status)
    expect(status).toHaveTextContent('Thanks — I read every one.')
    expect(status).toHaveFocus()
  })

  it('keeps the status line rendered while empty, not display:none (#904)', async () => {
    route({ post: [] })
    render(<RecommendGame />)
    await open()
    const status = screen.getByRole('status')
    expect(status).toBeEmptyDOMElement()
    // jsdom applies no Tailwind, so the guard is on the class: empty:hidden
    // would take the line out of the accessibility tree while empty.
    expect(status.className).not.toMatch(/empty:hidden/)
    expect(status.className).toMatch(/empty:mt-0/)
  })

  it('rejects a whitespace-only title with the fields copy', async () => {
    route({ post: [] })
    render(<RecommendGame />)
    await open()
    await userEvent.type(screen.getByLabelText(/^Game/), '   ')
    await send()
    expect(await screen.findByRole('alert')).toHaveTextContent(SUBMIT_REJECTED)
    expect(
      fetchMock.mock.calls.filter(([, o]) => o?.method === 'POST'),
    ).toHaveLength(0)
  })

  it('shows the unreachable copy on 403, not the fields copy', async () => {
    route({ post: [[403, {}]] })
    render(<RecommendGame />)
    await open()
    await fill()
    await send()
    expect(await screen.findByRole('alert')).toHaveTextContent(ACTION_ERROR)
  })
})
