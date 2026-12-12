import { cn } from 'cn'
import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '../lib/api.js'
import { useElapsed } from '../lib/useElapsed.js'
import { SLOW_LOAD_AFTER_S } from '../lib/waits.js'
import { ACTION_ERROR, SUBMIT_REJECTED, WAKING } from '../content/status.js'
import { Button } from './ui/button.jsx'
import { Input } from './ui/input.jsx'
import { FIELD_LOOK } from './ui/field-classes.js'
import { NEXT_SKIP, NEXT_SKIP_SUMMARY } from './tonightClasses.js'

const SENT = 'Thanks — I read every one.'
const CAPPED = 'That’s enough for today. Try again tomorrow.'
const MESSAGE_MAX = 500
const TOKEN_PATH = '/api/public/submissions/token'
const POST_PATH = '/api/public/submissions'
// The server answers a silent 202 (and stores nothing) for a token younger
// than 3 s, so a POST waits until the token is at least this old.
const TOKEN_MIN_AGE_MS = 3100
const LABEL = 'mb-1 block font-sans text-sm text-foreground'
// `cn` lets the later classes win over FIELD_LOOK's fixed height.
const TEXTAREA = cn(FIELD_LOOK, 'h-auto min-h-24 resize-y')

/** Resolves once a token issued at `at` is old enough for the server. */
function waitForAge(at) {
  const wait = TOKEN_MIN_AGE_MS - (Date.now() - at)
  return wait > 0 ? new Promise((resolve) => setTimeout(resolve, wait)) : null
}

async function fetchToken() {
  const response = await apiFetch(TOKEN_PATH, { cache: 'no-store' })
  if (!response.ok) throw new Error('token')
  const body = await response.json()
  return body.token
}

/**
 * The "Recommend a game" disclosure on /shelf. A visitor suggests a game;
 * nothing shows publicly, it lands in the owner's queue.
 *
 * The token comes from the API on first open (it proves the form sat on the
 * page a few seconds). One `request_id` is kept for the whole draft so a
 * retry after a timeout or a stale token never stores a second row.
 */
export default function RecommendGame() {
  const [title, setTitle] = useState('')
  const [byName, setByName] = useState('')
  const [message, setMessage] = useState('')
  const [website, setWebsite] = useState('')
  const [status, setStatus] = useState('idle') // idle | sending | sent
  const [error, setError] = useState('')
  // One shared token request (and when it resolved) for open and submit.
  const tokenRequest = useRef(null)
  const requestId = useRef(null)
  const statusLine = useRef(null)
  const seconds = useElapsed(status === 'sending')

  function getToken() {
    if (!tokenRequest.current) {
      const request = fetchToken().then((value) => ({
        value,
        at: Date.now(),
      }))
      tokenRequest.current = request
      request.catch(() => {
        if (tokenRequest.current === request) tokenRequest.current = null
      })
    }
    return tokenRequest.current
  }

  useEffect(() => {
    if (status === 'sent') statusLine.current?.focus()
  }, [status])

  function onToggle(event) {
    if (!event.currentTarget.open || tokenRequest.current) return
    getToken().catch(() => {
      // Submit asks again.
    })
  }

  // Wait until the token is old enough, then post.
  async function postWhenOld(token, build) {
    await waitForAge(token.at)
    return post(build(token.value))
  }

  async function post(body) {
    const response = await apiFetch(POST_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return response
  }

  async function onSubmit(event) {
    event.preventDefault()
    if (status === 'sending') return
    if (!title.trim()) {
      setError(SUBMIT_REJECTED)
      return
    }
    setStatus('sending')
    setError('')
    requestId.current ??= crypto.randomUUID()
    try {
      const build = (token) => ({
        kind: 'game',
        title: title.trim(),
        by_name: byName.trim(),
        message: message.trim(),
        website,
        token,
        request_id: requestId.current,
      })
      let response = await postWhenOld(await getToken(), build)
      let staleRetried = false
      if (response.status === 422) {
        const detail = await response.json().catch(() => ({}))
        if (detail?.detail === 'stale') {
          staleRetried = true
          tokenRequest.current = null
          response = await postWhenOld(await getToken(), build)
        }
      }
      if (response.status === 202) {
        setStatus('sent')
        requestId.current = null
        tokenRequest.current = null
        return
      }
      // The server answered: 429 is the cap, 5xx is a failure on its side,
      // and anything else (413, a 422 that is not stale) is the fields.
      // A stale answer on the retry is still a failed send.
      // 403 is the origin check refusing, not the fields.
      if (response.status === 429) setError(CAPPED)
      else if (
        response.status >= 500 ||
        response.status === 403 ||
        staleRetried
      )
        setError(ACTION_ERROR)
      else setError(SUBMIT_REJECTED)
    } catch {
      setError(ACTION_ERROR)
    }
    setStatus('idle')
  }

  return (
    <details className={`recommend-game ${NEXT_SKIP}`} onToggle={onToggle}>
      <summary className={NEXT_SKIP_SUMMARY}>Recommend a game</summary>
      <p
        ref={statusLine}
        className="muted mt-2 empty:hidden"
        role="status"
        tabIndex={-1}
      >
        {status === 'sent'
          ? SENT
          : status === 'sending' && seconds >= SLOW_LOAD_AFTER_S
            ? WAKING
            : ''}
      </p>
      {status !== 'sent' && (
        <form className="mt-2 grid max-w-[28rem] gap-3" onSubmit={onSubmit}>
          <div>
            <label className={LABEL} htmlFor="recommend-title">
              Game
            </label>
            <Input
              id="recommend-title"
              name="title"
              required
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div>
            <label className={LABEL} htmlFor="recommend-name">
              Your name (optional)
            </label>
            <Input
              id="recommend-name"
              name="by_name"
              maxLength={60}
              value={byName}
              onChange={(e) => setByName(e.target.value)}
            />
          </div>
          <div>
            <label className={LABEL} htmlFor="recommend-why">
              Why (optional)
            </label>
            <textarea
              id="recommend-why"
              name="message"
              className={TEXTAREA}
              maxLength={MESSAGE_MAX}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
            <p className="muted mt-1 text-sm">
              {message.length} / {MESSAGE_MAX}
            </p>
          </div>
          <div aria-hidden="true" className="sr-only">
            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              className="btn max-[700px]:min-h-11"
              disabled={status === 'sending'}
            >
              {status === 'sending' ? 'Sending…' : 'Send'}
            </Button>
          </div>
          {error && (
            <p className="muted" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </details>
  )
}
