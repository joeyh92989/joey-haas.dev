import '@testing-library/jest-dom'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ClosetFitCheck from './ClosetFitCheck.jsx'
import { adminCopy } from '../content/adminCopy.js'
import { ACTION_ERROR, SESSION_ENDED } from '../content/status.js'
import {
  COLOURS,
  NO_PHOTO,
  PHOTO,
  READ,
  REFUSED,
  URL0,
  gap,
  overlap,
} from '../testing/fitCheckFixture.js'

const copy = adminCopy.closetToday

function json(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

/** Stubs fetch: each call takes the next response (a value, or a function of
 *  the call that may return a promise). Calls are recorded with their JSON. */
function stub(...responses) {
  const calls = []
  let n = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, options = {}) => {
      calls.push({
        path: new URL(String(url), 'http://x').pathname,
        method: options.method,
        headers: options.headers,
        signal: options.signal,
        body: options.body ? JSON.parse(options.body) : undefined,
      })
      const next = responses[Math.min(n, responses.length - 1)]
      n += 1
      const result = typeof next === 'function' ? await next() : next
      if (result instanceof Error) throw result
      return result
    }),
  )
  return calls
}

/** A response held until `release` is called. */
function held(result) {
  let release
  const promise = new Promise((resolve) => {
    release = () => resolve(result)
  })
  return { promise: () => promise, release }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

const field = () => screen.getByLabelText(copy.linkLabel)
const checkBtn = () => screen.getByRole('button', { name: copy.check })
const status = () => screen.getByRole('status')

async function check(user, link = URL0) {
  await user.type(field(), link)
  await user.click(checkBtn())
}

async function read(user, answer = READ) {
  stub(json(answer))
  render(<ClosetFitCheck />)
  await check(user)
  await screen.findByRole('heading', { name: copy.question })
}

const row = (name) => screen.getByRole('button', { name })

describe('ClosetFitCheck form', () => {
  it('has a labelled url field that skips native validation', () => {
    stub(json(READ))
    const { container } = render(<ClosetFitCheck />)
    expect(field()).toHaveAttribute('type', 'url')
    expect(field()).toHaveAttribute('inputmode', 'url')
    expect(field()).toHaveAttribute('autocomplete', 'off')
    expect(container.querySelector('form')).toHaveAttribute('novalidate')
    expect(status()).toBeEmptyDOMElement()
  })

  it('posts the trimmed link as JSON', async () => {
    const user = userEvent.setup()
    const calls = stub(json(READ))
    render(<ClosetFitCheck />)
    await user.type(field(), `  ${URL0}  `)
    await user.click(checkBtn())
    await screen.findByText('Oxford shirt')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      path: '/api/closet/fit-check',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { url: URL0 },
    })
    expect(calls[0].signal).toBeInstanceOf(AbortSignal)
  })

  it('sends nothing for an empty or blank link', async () => {
    const user = userEvent.setup()
    const calls = stub(json(READ))
    render(<ClosetFitCheck />)
    await user.click(checkBtn())
    await user.type(field(), '   ')
    await user.keyboard('{Enter}')
    expect(calls).toHaveLength(0)
  })
})

describe('ClosetFitCheck pending', () => {
  it('says so, keeps focus, and ignores a second check', async () => {
    const user = userEvent.setup()
    const slow = held(json(READ))
    const calls = stub(slow.promise)
    render(<ClosetFitCheck />)
    await user.type(field(), URL0)
    await user.click(checkBtn())
    expect(status()).toHaveTextContent(copy.checking)
    expect(status()).toHaveTextContent(copy.checkingHint)
    expect(checkBtn()).toHaveAttribute('aria-disabled', 'true')
    expect(checkBtn()).not.toBeDisabled()
    expect(document.querySelector('[data-skeleton]')).toBeInTheDocument()
    await user.click(checkBtn())
    await user.keyboard('{Enter}')
    expect(calls).toHaveLength(1)
    await act(async () => slow.release())
    await screen.findByRole('heading', { name: copy.question })
    expect(checkBtn()).not.toHaveAttribute('aria-disabled')
  })

  it('aborts the request and sets no state when unmounted', async () => {
    const user = userEvent.setup()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const slow = held(json(READ))
    const calls = stub(slow.promise)
    const { unmount, container } = render(<ClosetFitCheck />)
    await user.type(field(), URL0)
    await user.click(checkBtn())
    unmount()
    expect(calls[0].signal.aborted).toBe(true)
    await act(async () => slow.release())
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('heading', { name: copy.question })).toBeNull()
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })
})

describe('ClosetFitCheck read', () => {
  it('shows the header, the chips and the three panels shut', async () => {
    const user = userEvent.setup()
    await read(user)
    expect(
      screen.getByRole('heading', { name: 'Oxford shirt' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Example Co · $68.00 · Top · warmth 2 of 5 · formality 3 of 5',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Judged on a typical 58° day for its warmth'),
    ).toBeInTheDocument()
    const group = screen.getByRole('group', { name: copy.colorLabel })
    expect(within(group).getByRole('button', { name: 'Sky' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(
      within(group).getByRole('button', { name: 'Olive' }),
    ).toHaveAttribute('aria-pressed', 'false')
    for (const name of [
      'Fits 2 occasions',
      'You own 2 like it',
      'Fills a gap',
    ]) {
      expect(row(new RegExp(name))).toHaveAttribute('aria-expanded', 'false')
    }
    expect(screen.queryByText(/Pairs with/)).not.toBeInTheDocument()
    expect(status()).toHaveTextContent(
      'Oxford shirt: fits 2 occasions, you own 2 like it, fills a gap',
    )
  })

  it('shows the answer photo as the thumbnail, never a store image', async () => {
    const user = userEvent.setup()
    await read(user)
    expect(document.querySelector('img[src*="shop.example.com"]')).toBeNull()
    const img = document.querySelector(`img[src="${PHOTO}"]`)
    expect(img).not.toBeNull()
    expect(img).toHaveAttribute('alt', '')
    expect(document.querySelector('.outfit-board-pic')).toBeNull()
  })

  it('draws the piece colour as the thumbnail when there is no photo', async () => {
    const user = userEvent.setup()
    await read(user, { ...READ, photo: null })
    expect(document.querySelector('img[src*="shop.example.com"]')).toBeNull()
    expect(document.querySelector('img[src^="data:"]')).toBeNull()
    const thumb = document.querySelector('.outfit-board-pic')
    expect(thumb.style.backgroundColor).not.toBe('')
  })

  it('falls back to the colour family, then to the neutral ground', async () => {
    const user = userEvent.setup()
    const piece = { ...READ.piece, primary_hex: null, primary_color: 'navy' }
    await read(user, { ...READ, photo: null, piece })
    expect(document.querySelector('.outfit-board-pic').dataset.family).toBe(
      'navy',
    )
  })

  it('opens Fits: pairs, relaxed steps and sample outfits', async () => {
    const user = userEvent.setup()
    await read(user)
    await user.click(row(/Fits 2 occasions/))
    expect(row(/Fits 2 occasions/)).toHaveAttribute('aria-expanded', 'true')
    expect(
      screen.getByText(
        'Pairs with 14 bottoms, 1 pair of shoes, no coats. Relaxed: formality widened.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Pairs with 9 bottoms.')).toBeInTheDocument()
    expect(
      screen.getByText('this shirt, grey chinos, white sneakers'),
    ).toBeInTheDocument()
    expect(screen.getByText('Office')).toBeInTheDocument()
    expect(screen.getByText('Date')).toBeInTheDocument()
  })

  it('opens Overlap: the owned pieces', async () => {
    const user = userEvent.setup()
    await read(user)
    await user.click(row(/You own 2 like it/))
    expect(screen.getByText('owned shirt 1')).toBeInTheDocument()
    expect(screen.getByText('owned shirt 2')).toBeInTheDocument()
    expect(row(/You own 2 like it/)).toHaveTextContent('navy top, formality 3')
  })

  it('opens Gap: rows with band, count, tag, top stage and plans read', async () => {
    const user = userEvent.setup()
    await read(user)
    await user.click(row(/Fills a gap/))
    expect(screen.getByText(copy.gapFillsBody)).toBeInTheDocument()
    expect(
      screen.getByText('Office, mornings 35 to 49°F: short on 3 days'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Date, mornings under 35°F: short on 2 days'),
    ).toBeInTheDocument()
    expect(screen.getByText(copy.gapFillsTag)).toBeInTheDocument()
    expect(screen.getByText(copy.gapNoFillTag)).toBeInTheDocument()
    expect(
      screen.getByText('“fits Office” cut the most: about 4 pieces a plan.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('From 5 plans in the last 90 days'),
    ).toBeInTheDocument()
  })

  it('has no colour chips for one colour', async () => {
    const user = userEvent.setup()
    await read(user, { ...READ, colours: [COLOURS[0]] })
    expect(
      screen.queryByRole('group', { name: copy.colorLabel }),
    ).not.toBeInTheDocument()
  })

  it('shows the server message as the Fits title when fits is empty', async () => {
    const user = userEvent.setup()
    await read(user, { ...READ, fits: [], message: 'Nothing here suits it.' })
    expect(screen.getByText('Nothing here suits it.')).toBeInTheDocument()
    // Nothing to open: a static line, not a button.
    expect(
      screen.queryByRole('button', { name: /Nothing here suits it/ }),
    ).not.toBeInTheDocument()
  })

  it('hides the overlap and gap rows when they are null', async () => {
    const user = userEvent.setup()
    await read(user, { ...READ, overlap: null, gap: null })
    expect(screen.getByText('Fits 2 occasions')).toBeInTheDocument()
    expect(screen.queryByText(/like it/)).not.toBeInTheDocument()
    expect(screen.queryByText(/gap/i)).not.toBeInTheDocument()
  })

  it.each([
    [overlap(0), 'Nothing like it owned', false],
    [overlap(1), 'You own 1 like it', true],
    [overlap(2), 'You own 2 like it', true],
    [overlap(0, { key: null }), 'Color not read', false],
  ])('titles the overlap %#', async (value, title, opens) => {
    const user = userEvent.setup()
    await read(user, { ...READ, overlap: value })
    if (opens) expect(row(new RegExp(title))).toBeInTheDocument()
    else {
      expect(screen.getByText(title)).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: new RegExp(title) }),
      ).not.toBeInTheDocument()
    }
  })

  it('marks the warn bar only for two or more owned', async () => {
    const user = userEvent.setup()
    await read(user, { ...READ, overlap: overlap(2) })
    expect(document.querySelector('[data-row=overlap]').className).toMatch(
      /warn/,
    )
  })

  it.each([
    [gap({ fills: false }), 'A gap it would not fill', true],
    [
      gap({ fills: false, matches: [], plans_read: 1 }),
      'No recurring gap',
      false,
    ],
  ])('titles the gap %#', async (value, title, opens) => {
    const user = userEvent.setup()
    await read(user, { ...READ, gap: value })
    if (opens) {
      await user.click(row(new RegExp(title)))
      expect(screen.getByText(copy.gapNoFillBody)).toBeInTheDocument()
    } else {
      expect(screen.getByText(title)).toBeInTheDocument()
      expect(screen.getByText(copy.gapReadOne)).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: new RegExp(title) }),
      ).not.toBeInTheDocument()
    }
  })

  it('shows no sample rows when outfits is empty', async () => {
    const user = userEvent.setup()
    const fits = [{ ...READ.fits[1], outfits: [] }]
    await read(user, { ...READ, fits })
    await user.click(row(/Suits 1 occasion/))
    expect(screen.getByText('Pairs with 9 bottoms.')).toBeInTheDocument()
    expect(document.querySelectorAll('.outfit-swatches')).toHaveLength(0)
  })
})

describe('ClosetFitCheck colour chips', () => {
  it('presses the chip at once and re-posts the checked url and colour', async () => {
    const user = userEvent.setup()
    const slow = held(json({ ...READ, colour: 'olive' }))
    const calls = stub(json(READ), slow.promise)
    render(<ClosetFitCheck />)
    await check(user)
    await screen.findByRole('heading', { name: copy.question })
    // The field changes after the check; the chip posts the checked link.
    await user.type(field(), '/edited')
    await user.click(screen.getByRole('button', { name: 'Olive' }))
    expect(screen.getByRole('button', { name: 'Olive' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: 'Sky' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(status()).toHaveTextContent('Checking Olive…')
    expect(calls[1].body).toEqual({ url: URL0, colour: 'olive' })
  })

  it('does nothing for a chip click while pending', async () => {
    const user = userEvent.setup()
    const slow = held(json({ ...READ, colour: 'olive' }))
    const calls = stub(json(READ), slow.promise)
    render(<ClosetFitCheck />)
    await check(user)
    await screen.findByRole('heading', { name: copy.question })
    await user.click(screen.getByRole('button', { name: 'Olive' }))
    await user.click(screen.getByRole('button', { name: 'Sky' }))
    expect(calls).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Olive' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await act(async () => slow.release())
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Olive' })).not.toHaveAttribute(
        'aria-disabled',
      ),
    )
  })

  it('restores the previous answer and chip when a re-check fails', async () => {
    const user = userEvent.setup()
    stub(json(READ), json({ detail: 'The shop is busy.' }, 503))
    render(<ClosetFitCheck />)
    await check(user)
    await screen.findByRole('heading', { name: copy.question })
    await user.click(screen.getByRole('button', { name: 'Olive' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The shop is busy.',
    )
    expect(screen.getByRole('button', { name: 'Sky' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(
      screen.getByRole('heading', { name: copy.question }),
    ).toBeInTheDocument()
  })

  it('shows the photo when a no_photo answer still carries one', async () => {
    const user = userEvent.setup()
    stub(json(READ), json({ ...NO_PHOTO, colour: 'olive', photo: PHOTO }))
    render(<ClosetFitCheck />)
    await check(user)
    await screen.findByRole('heading', { name: copy.question })
    await user.click(screen.getByRole('button', { name: 'Olive' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(NO_PHOTO.message)
    const img = document.querySelector('img[alt=""]')
    expect(img).not.toBeNull()
    expect(img).toHaveAttribute('src', PHOTO)
  })

  it('keeps the header and chips on no_photo and shows the message', async () => {
    const user = userEvent.setup()
    const noPhoto = { ...NO_PHOTO, colour: 'olive' }
    stub(json(READ), json(noPhoto))
    render(<ClosetFitCheck />)
    await check(user)
    await screen.findByRole('heading', { name: copy.question })
    await user.click(screen.getByRole('button', { name: 'Olive' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(NO_PHOTO.message)
    expect(
      screen.getByRole('heading', { name: 'Oxford shirt' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Olive' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: 'Sky' })).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: copy.question }),
    ).not.toBeInTheDocument()
    expect(document.querySelector('img[src*="shop.example.com"]')).toBeNull()
    expect(screen.getByText(copy.noPhotoThumb)).toBeInTheDocument()
  })

  it('falls back to the colour title', async () => {
    const user = userEvent.setup()
    const colours = [
      { ...COLOURS[0], color_name: null, title: 'Stone' },
      { ...COLOURS[1], color_name: null, title: 'No color listed' },
    ]
    await read(user, { ...READ, colours })
    expect(screen.getByRole('button', { name: 'Stone' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'No color listed' }),
    ).toBeInTheDocument()
  })
})

describe('ClosetFitCheck failures', () => {
  it('shows a refused message in the alert and marks the field', async () => {
    const user = userEvent.setup()
    stub(json(REFUSED))
    render(<ClosetFitCheck />)
    await check(user)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(REFUSED.message)
    expect(field()).toHaveAttribute('aria-invalid', 'true')
    expect(field()).toHaveAttribute('aria-describedby', alert.id)
    expect(
      screen.queryByRole('heading', { name: copy.question }),
    ).not.toBeInTheDocument()
    await user.type(field(), 'x')
    expect(field()).not.toHaveAttribute('aria-invalid')
    expect(field()).not.toHaveAttribute('aria-describedby')
  })

  it('shows a 429 detail with Try again, which replays the same body', async () => {
    const user = userEvent.setup()
    const calls = stub(
      json(READ),
      json({ detail: 'Too many checks. Try again in a minute.' }, 429),
      json({ ...READ, colour: 'olive' }),
    )
    render(<ClosetFitCheck />)
    await check(user)
    await screen.findByRole('heading', { name: copy.question })
    await user.click(screen.getByRole('button', { name: 'Olive' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Too many checks. Try again in a minute.')
    // The answer already shown stays.
    expect(
      screen.getByRole('heading', { name: copy.question }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: copy.tryAgain }))
    await waitFor(() => expect(calls).toHaveLength(3))
    expect(calls[2].body).toEqual({ url: URL0, colour: 'olive' })
    await waitFor(() =>
      expect(screen.queryByRole('alert')).not.toBeInTheDocument(),
    )
  })

  it.each([
    [503, { detail: 'The reader is down.' }, 'The reader is down.'],
    [422, { detail: [{ msg: 'Enter a link.' }] }, 'Enter a link.'],
    [401, {}, SESSION_ENDED],
    [403, {}, SESSION_ENDED],
  ])('shows the %s answer', async (status, body, text) => {
    const user = userEvent.setup()
    stub(json(body, status))
    render(<ClosetFitCheck />)
    await check(user)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(text)
    expect(
      screen.queryByRole('button', { name: copy.tryAgain }),
    ).not.toBeInTheDocument()
  })

  it('shows the generic error for a network failure', async () => {
    const user = userEvent.setup()
    stub(new TypeError('Failed to fetch'))
    render(<ClosetFitCheck />)
    await check(user)
    expect(await screen.findByRole('alert')).toHaveTextContent(ACTION_ERROR)
    expect(checkBtn()).not.toHaveAttribute('aria-disabled')
  })

  it('keeps errors out of the status region', async () => {
    const user = userEvent.setup()
    stub(json({ detail: 'The reader is down.' }, 503))
    render(<ClosetFitCheck />)
    await check(user)
    await screen.findByRole('alert')
    expect(status()).toBeEmptyDOMElement()
  })
})

describe('ClosetFitCheck review fixes', () => {
  it('keeps the status empty beside the alert after a failed re-check', async () => {
    const user = userEvent.setup()
    stub(json(READ), json({ detail: 'The shop is busy.' }, 503))
    render(<ClosetFitCheck />)
    await check(user)
    await screen.findByRole('heading', { name: copy.question })
    expect(status()).not.toBeEmptyDOMElement()
    await user.click(screen.getByRole('button', { name: 'Olive' }))
    await screen.findByRole('alert')
    expect(status()).toBeEmptyDOMElement()
  })

  it('shows the skeleton and hides the old answer while a new link is checked', async () => {
    const user = userEvent.setup()
    const slow = held(json(READ))
    stub(json(READ), slow.promise)
    render(<ClosetFitCheck />)
    await check(user)
    await screen.findByRole('heading', { name: copy.question })
    await user.clear(field())
    await user.type(field(), `${URL0}-2`)
    await user.click(checkBtn())
    expect(document.querySelector('[data-skeleton]')).toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: copy.question }),
    ).not.toBeInTheDocument()
    await act(async () => slow.release())
  })

  it('clears the old answer when a new link fails', async () => {
    const user = userEvent.setup()
    stub(json(READ), json({ detail: 'The reader is down.' }, 503))
    render(<ClosetFitCheck />)
    await check(user)
    await screen.findByRole('heading', { name: copy.question })
    await user.clear(field())
    await user.type(field(), `${URL0}-2`)
    await user.click(checkBtn())
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The reader is down.',
    )
    expect(
      screen.queryByRole('heading', { name: 'Oxford shirt' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: copy.question }),
    ).not.toBeInTheDocument()
  })

  it('uses a neutral dot on the chip being re-checked', async () => {
    const user = userEvent.setup()
    const slow = held(json({ ...READ, colour: 'olive' }))
    stub(json(READ), slow.promise)
    render(<ClosetFitCheck />)
    await check(user)
    await screen.findByRole('heading', { name: copy.question })
    const dot = (name) =>
      screen.getByRole('button', { name }).querySelector('span')
    expect(dot('Sky').style.backgroundColor).not.toBe('')
    await user.click(screen.getByRole('button', { name: 'Olive' }))
    expect(dot('Olive').style.backgroundColor).toBe('')
    expect(dot('Sky').style.backgroundColor).toBe('')
    await act(async () => slow.release())
  })

  it('says why a null-key overlap cannot compare', async () => {
    const user = userEvent.setup()
    await read(user, { ...READ, overlap: overlap(0, { key: null }) })
    expect(screen.getByText(copy.overlapNoKeyBody)).toBeInTheDocument()
  })

  it('puts exactly one side colour on a row', async () => {
    const user = userEvent.setup()
    await read(user)
    const warn = document.querySelector('[data-row=overlap]').className
    expect(warn).toContain('border-l-(--warn)')
    expect(warn).not.toContain('border-l-transparent')
    const ok = document.querySelector('[data-row=fits]').className
    expect(ok).toContain('border-l-(--ok)')
    expect(ok).not.toContain('border-l-transparent')
    await user.click(screen.getByRole('button', { name: 'Olive' }))
  })

  it('has a neutral bar for a row with no tone', async () => {
    const user = userEvent.setup()
    await read(user, { ...READ, overlap: overlap(1) })
    expect(document.querySelector('[data-row=overlap]').className).toContain(
      'border-l-transparent',
    )
  })

  it('moves focus into the form when Try again runs', async () => {
    const user = userEvent.setup()
    stub(json({ detail: 'Too many checks.' }, 429), json(READ))
    const { container } = render(<ClosetFitCheck />)
    await check(user)
    await user.click(await screen.findByRole('button', { name: copy.tryAgain }))
    expect(
      container.querySelector('form').contains(document.activeElement),
    ).toBe(true)
    await screen.findByRole('heading', { name: copy.question })
  })

  it('caps the link at the server limit', () => {
    stub(json(READ))
    render(<ClosetFitCheck />)
    expect(field()).toHaveAttribute('maxlength', '2000')
  })

  it('titles Fits without outfits plainly and with a neutral bar', async () => {
    const user = userEvent.setup()
    const fits = READ.fits.map((f) => ({ ...f, outfits: [] }))
    await read(user, { ...READ, fits })
    expect(
      screen.getByText('Suits 2 occasions, but nothing to wear it with yet'),
    ).toBeInTheDocument()
    expect(document.querySelector('[data-row=fits]').className).toContain(
      'border-l-transparent',
    )
    expect(status()).toHaveTextContent(
      'Oxford shirt: suits 2 occasions, but nothing to wear it with yet,',
    )
  })

  it('counts only occasions that have an outfit', async () => {
    const user = userEvent.setup()
    const fits = [READ.fits[0], { ...READ.fits[1], outfits: [] }]
    await read(user, { ...READ, fits })
    expect(screen.getByText('Fits 1 occasion')).toBeInTheDocument()
  })

  it('summarises a gap that would not fill by its occasions', async () => {
    const user = userEvent.setup()
    const base = gap()
    const matches = base.matches.map((m) => ({ ...m, fills: false }))
    await read(user, { ...READ, gap: gap({ fills: false, matches }) })
    expect(row(/A gap it would not fill/)).toHaveTextContent('office, date')
  })
})
