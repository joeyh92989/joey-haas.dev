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
let posts

function route(handlers) {
  // handlers.post is a list of [status, body] answered in order.
  const answers = [...handlers.post]
  let tokens = 0
  fetchMock.mockImplementation((url, options = {}) => {
    if (String(url).endsWith('/api/public/submissions/token')) {
      tokens += 1
      return json(200, { token: `tok-${tokens}` })
    }
    posts.push(JSON.parse(options.body))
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

const send = () => userEvent.click(screen.getByRole('button', { name: 'Send' }))

beforeEach(() => {
  posts = []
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

  it('says WAKING after 3 s of sending', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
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
    await send()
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
})
