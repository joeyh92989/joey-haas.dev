import '@testing-library/jest-dom'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminCloset from './AdminCloset.jsx'
import AdminGarment from './AdminGarment.jsx'
import { ADMIN_KEYS } from '../lib/adminQueries.js'
import { adminCopy } from '../content/adminCopy.js'
import { ACTION_ERROR, LOAD_ERROR, SESSION_ENDED } from '../content/status.js'

const GARMENT = {
  id: 'g1',
  name: null,
  category: null,
  subtype: null,
  brand: null,
  primary_color: null,
  primary_hex: null,
  secondary_color: null,
  secondary_hex: null,
  pattern: null,
  material: null,
  warmth: null,
  formality: null,
  graphic: null,
  seasons: [],
  notes: null,
  acquired_on: null,
  status: 'untagged',
  back_on: null,
  tag_source: null,
  tag_attempts: 0,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
  image: '/api/closet/garments/g1/image?v=1',
  wears_12mo: 0,
  last_worn: null,
}

function json(body, status = 200) {
  return { ok: status < 300, status, json: async () => body }
}

/**
 * The page reads its piece out of the shared closet list, so a test that
 * serves `GET /api/closet/garments/g1` (the piece) is answered by the list
 * `{garments: [piece]}` at the list's path.
 */
const LIST = 'GET /api/closet/garments'

function listed(handlers) {
  const out = { ...handlers }
  for (const [key, handler] of Object.entries(handlers)) {
    // A test that serves the list itself (a deleted piece) keeps its own.
    if (key === 'GET /api/closet/garments/g1' && !handlers[LIST])
      out[LIST] = async (options) => {
        const response = await handler(options)
        return response.ok
          ? json({ garments: [await response.json()] })
          : response
      }
  }
  return out
}

function stubApi(rawHandlers) {
  const handlers = listed(rawHandlers)
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, options = {}) => {
      const path = String(url).replace(/^.*\/api/, '/api')
      const method = options.method ?? 'GET'
      calls.push({
        method,
        path,
        body:
          typeof options.body === 'string'
            ? JSON.parse(options.body)
            : undefined,
      })
      const handler = handlers[`${method} ${path}`]
      return handler ? handler(options) : json({}, 404)
    }),
  )
  return calls
}

function renderAt(path) {
  return renderWithAdminClient(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/closet/:id" element={<AdminGarment />} />
        <Route path="/admin/closet" element={<p>The closet</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('AdminGarment', () => {
  it('saves the fields by hand as one PATCH', async () => {
    const calls = stubApi({
      'GET /api/closet/garments/g1': () => json(GARMENT),
      'PATCH /api/closet/garments/g1': (options) =>
        json({
          ...GARMENT,
          ...JSON.parse(options.body),
          tag_source: 'manual',
        }),
    })
    renderAt('/admin/closet/g1')
    await userEvent.type(await screen.findByLabelText('Name'), 'Grey chinos')
    await userEvent.click(screen.getByLabelText('Bottom'))
    await userEvent.click(screen.getByRole('button', { name: 'More warmth' }))
    await userEvent.click(screen.getByRole('button', { name: 'Apr' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText(/^Saved ·/)).toBeInTheDocument()
    const patch = calls.find((c) => c.method === 'PATCH')
    expect(patch.body).toMatchObject({
      name: 'Grey chinos',
      category: 'bottom',
      warmth: 3,
      formality: null,
      seasons: [4],
      brand: null,
    })
    // Untouched: the route makes an untagged piece active.
    expect(patch.body).not.toHaveProperty('status')
  })

  it('shows Graphic print as Not set and keeps null on a save that did not touch it', async () => {
    const calls = stubApi({
      'GET /api/closet/garments/g1': () => json(GARMENT),
      'PATCH /api/closet/garments/g1': (options) =>
        json({ ...GARMENT, ...JSON.parse(options.body) }),
    })
    renderAt('/admin/closet/g1')
    const select = await screen.findByLabelText('Graphic print')
    expect(select).toHaveValue('')
    expect(screen.getByRole('option', { name: 'Not set' })).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Name'), 'Grey tee')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(/^Saved ·/)
    expect(calls.find((c) => c.method === 'PATCH').body.graphic).toBeNull()
  })

  it('sends Yes and No from the Graphic print select', async () => {
    const calls = stubApi({
      'GET /api/closet/garments/g1': () => json({ ...GARMENT, graphic: true }),
      'PATCH /api/closet/garments/g1': (options) =>
        json({ ...GARMENT, ...JSON.parse(options.body) }),
    })
    renderAt('/admin/closet/g1')
    const select = await screen.findByLabelText('Graphic print')
    expect(select).toHaveValue('yes')
    await userEvent.selectOptions(select, 'No')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(/^Saved ·/)
    expect(calls.find((c) => c.method === 'PATCH').body.graphic).toBe(false)
    await userEvent.selectOptions(
      screen.getByLabelText('Graphic print'),
      'Not set',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await vi.waitFor(() =>
      expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(2),
    )
    expect(calls.filter((c) => c.method === 'PATCH')[1].body.graphic).toBeNull()
  })

  it('gives a packed garment a Back in month a browser without the picker can take', async () => {
    stubApi({
      'GET /api/closet/garments/g1': () =>
        json({ ...GARMENT, status: 'packed', back_on: '2027-05-01' }),
    })
    renderAt('/admin/closet/g1')
    const back = await screen.findByLabelText('Back in')
    expect(back).toHaveAttribute('pattern', '\\d{4}-\\d{2}')
    expect(back).toHaveAttribute('placeholder', '2027-05')
    expect(back).toHaveValue('2027-05')
  })

  it('deletes after a second press and returns to the closet', async () => {
    const calls = stubApi({
      'GET /api/closet/garments/g1': () => json(GARMENT),
      'DELETE /api/closet/garments/g1': () => ({ ok: true, status: 204 }),
    })
    renderAt('/admin/closet/g1')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete for good' }),
    )
    expect(await screen.findByText('The closet')).toBeInTheDocument()
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1)
  })

  it('says so for an unknown id', async () => {
    stubApi({ 'GET /api/closet/garments': () => json({ garments: [] }) })
    renderAt('/admin/closet/nope')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No garment has this id.',
    )
  })

  it('adds a photo from a picked file and shows the new one', async () => {
    const calls = stubApi({
      'GET /api/closet/garments/g1': () => json({ ...GARMENT, image: null }),
      'POST /api/closet/garments/g1/photo': () =>
        json({ ...GARMENT, image: '/api/closet/garments/g1/image?v=2' }),
    })
    renderAt('/admin/closet/g1')
    const input = await screen.findByLabelText('Photo file')
    expect(screen.getByText('Add photo')).toBeInTheDocument()
    await userEvent.upload(
      input,
      new File(['x'], 'shirt.jpg', { type: 'image/jpeg' }),
    )
    expect(await screen.findByText('Photo saved.')).toBeInTheDocument()
    expect(calls.some((c) => c.path === '/api/closet/garments/g1/photo')).toBe(
      true,
    )
    expect(screen.getByRole('img')).toHaveAttribute(
      'src',
      expect.stringContaining('v=2'),
    )
    expect(screen.getByText('Replace photo')).toBeInTheDocument()
  })

  it('says why a photo was refused', async () => {
    stubApi({
      'GET /api/closet/garments/g1': () => json(GARMENT),
      'POST /api/closet/garments/g1/photo': () =>
        json({ detail: 'That file could not be read as a photo' }, 422),
    })
    renderAt('/admin/closet/g1')
    await userEvent.upload(
      await screen.findByLabelText('Photo file'),
      new File(['x'], 'a.jpg', { type: 'image/jpeg' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'could not be read as a photo',
    )
  })

  it('shows a 409 detail on a photo, not the refresh wording', async () => {
    stubApi({
      'GET /api/closet/garments/g1': () => json(GARMENT),
      'POST /api/closet/garments/g1/photo': () =>
        json({ detail: 'That garment changed meanwhile; try again' }, 409),
    })
    renderAt('/admin/closet/g1')
    await userEvent.upload(
      await screen.findByLabelText('Photo file'),
      new File(['x'], 'a.jpg', { type: 'image/jpeg' }),
    )
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('That garment changed meanwhile')
    expect(alert).not.toHaveTextContent('A refresh is already running')
  })

  it('shows the photo fallback when a 409 body has no string detail', async () => {
    stubApi({
      'GET /api/closet/garments/g1': () => json(GARMENT),
      'POST /api/closet/garments/g1/photo': () => json({ detail: null }, 409),
    })
    renderAt('/admin/closet/g1')
    await userEvent.upload(
      await screen.findByLabelText('Photo file'),
      new File(['x'], 'a.jpg', { type: 'image/jpeg' }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Couldn’t save the photo.',
    )
  })

  const PREVIEW = {
    state: 'read',
    message: null,
    url: 'https://store.test/products/crew',
    title: 'Test Crew',
    brand: 'Acme',
    currency: 'USD',
    attached: null,
    has_photo: false,
    candidates: [
      {
        external_id: '11',
        title: 'Red',
        color_name: 'Red',
        image_url: null,
        price: '42.50',
        sizes: [
          { size: 'S', variant_id: '11', available: false },
          { size: 'M', variant_id: '12', available: true },
        ],
      },
      {
        external_id: '13',
        title: 'Blue',
        color_name: 'Blue',
        image_url: null,
        price: '40.00',
        sizes: [{ size: 'S', variant_id: '13', available: true }],
      },
    ],
  }

  it('attaches a product after the owner picks a color and a size', async () => {
    const calls = stubApi({
      'GET /api/closet/garments/g1': () => json({ ...GARMENT, brand: 'Old' }),
      'POST /api/closet/garments/g1/product': () => json(PREVIEW),
      'PATCH /api/closet/garments/g1/product': () =>
        json({
          garment: { ...GARMENT, brand: 'Acme', color_name: 'Red', size: 'M' },
          photo: 'kept',
          photo_error: null,
          kept: [],
          product: { url: PREVIEW.url, title: 'Test Crew', source: 'link' },
        }),
    })
    renderAt('/admin/closet/g1')
    await userEvent.type(
      await screen.findByLabelText('Product link'),
      PREVIEW.url,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Look it up' }))
    const attach = await screen.findByRole('button', {
      name: 'Attach product',
    })
    expect(attach).toBeDisabled()
    await userEvent.click(screen.getByLabelText(/^Red/))
    await userEvent.selectOptions(
      screen.getByLabelText('Size in this color'),
      'M',
    )
    await userEvent.click(
      screen.getByLabelText('Replace the brand “Old” with “Acme”'),
    )
    await userEvent.click(attach)
    expect(await screen.findByText(/Product attached/)).toBeInTheDocument()
    const sent = calls.find((c) => c.method === 'PATCH')
    expect(sent.body).toEqual({
      url: PREVIEW.url,
      external_id: '11',
      size: 'M',
      replace_brand: true,
      replace_color: false,
      replace_size: false,
      replace_product: false,
    })
    // The form starts again from what the API now holds.
    expect(screen.getByLabelText('Store color')).toHaveValue('Red')
    expect(screen.getByLabelText('Size')).toHaveValue('M')
  })

  it('asks before replacing an attached product', async () => {
    stubApi({
      'GET /api/closet/garments/g1': () => json(GARMENT),
      'POST /api/closet/garments/g1/product': () =>
        json({
          ...PREVIEW,
          attached: {
            url: 'https://old.test/p',
            title: 'Old Crew',
            source: 'link',
          },
        }),
    })
    renderAt('/admin/closet/g1')
    await userEvent.type(
      await screen.findByLabelText('Product link'),
      PREVIEW.url,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Look it up' }))
    await userEvent.click(await screen.findByLabelText(/^Blue/))
    const attach = screen.getByRole('button', { name: 'Attach product' })
    expect(attach).toBeDisabled()
    await userEvent.click(
      screen.getByLabelText(/already has a product \(Old Crew\)/),
    )
    expect(attach).toBeEnabled()
  })

  it('shows the reason a link was refused and leaves the photo option', async () => {
    stubApi({
      'GET /api/closet/garments/g1': () => json(GARMENT),
      'POST /api/closet/garments/g1/product': () =>
        json({
          ...PREVIEW,
          state: 'refused',
          message:
            'refuses.test asks programs not to read that page (robots.txt)',
          candidates: [],
        }),
    })
    renderAt('/admin/closet/g1')
    await userEvent.type(
      await screen.findByLabelText('Product link'),
      PREVIEW.url,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Look it up' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('robots.txt')
    expect(screen.getByRole('alert')).toHaveTextContent('add a photo')
    expect(screen.queryByRole('button', { name: 'Attach product' })).toBeNull()
  })

  it('keeps a hand-entered color and size unless the owner ticks to replace', async () => {
    const calls = stubApi({
      'GET /api/closet/garments/g1': () =>
        json({
          ...GARMENT,
          color_name: 'Slate',
          color_source: 'manual',
          size: 'L',
        }),
      'POST /api/closet/garments/g1/product': () => json(PREVIEW),
      'PATCH /api/closet/garments/g1/product': () =>
        json({
          garment: { ...GARMENT, color_name: 'Red', size: 'M' },
          photo: 'kept',
          photo_error: null,
          kept: [],
          product: { url: PREVIEW.url, title: 'Test Crew', source: 'link' },
        }),
    })
    renderAt('/admin/closet/g1')
    await userEvent.type(
      await screen.findByLabelText('Product link'),
      PREVIEW.url,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Look it up' }))
    await userEvent.click(await screen.findByLabelText(/^Red/))
    await userEvent.selectOptions(
      screen.getByLabelText('Size in this color'),
      'M',
    )
    await userEvent.click(
      screen.getByLabelText('Replace the color “Slate” with “Red”'),
    )
    await userEvent.click(
      screen.getByLabelText('Replace the size “L” with “M”'),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Attach product' }),
    )
    await screen.findByText(/Product attached/)
    expect(calls.find((c) => c.method === 'PATCH').body).toMatchObject({
      replace_color: true,
      replace_size: true,
    })
  })

  describe('Cutout (#852)', () => {
    const PIECE = { ...GARMENT, status: 'active', name: 'Navy oxford' }
    const withState = (cutout_state) => ({ ...PIECE, cutout_state })

    it('none: the switch is disabled and says the nightly job makes one', async () => {
      stubApi({ 'GET /api/closet/garments/g1': () => json(withState('none')) })
      renderAt('/admin/closet/g1')
      const toggle = await screen.findByRole('button', { name: 'Cutout' })
      expect(toggle).toBeDisabled()
      expect(toggle).toHaveAttribute('aria-pressed', 'false')
      expect(
        screen.getByText('No cutout yet. The nightly job makes one.'),
      ).toBeInTheDocument()
    })

    it('ready: the switch is on, and one press PUTs enabled false', async () => {
      let state = 'ready'
      const calls = stubApi({
        'GET /api/closet/garments/g1': () => json(withState(state)),
        'PUT /api/closet/garments/g1/cutout': (options) => {
          state = JSON.parse(options.body).enabled ? 'ready' : 'off'
          return json({ cutout_state: state })
        },
      })
      renderAt('/admin/closet/g1')
      const toggle = await screen.findByRole('button', { name: 'Cutout' })
      expect(toggle).toHaveAttribute('aria-pressed', 'true')
      expect(
        screen.getByText(/with the background removed/),
      ).toBeInTheDocument()
      await userEvent.click(toggle)
      await waitFor(() =>
        expect(toggle).toHaveAttribute('aria-pressed', 'false'),
      )
      expect(
        screen.getByText('Tiles and boards show the photo.'),
      ).toBeInTheDocument()
      expect(calls.find((c) => c.method === 'PUT').body).toEqual({
        enabled: false,
      })
    })

    it('off: the switch is off, and a press turns it on', async () => {
      let state = 'off'
      const calls = stubApi({
        'GET /api/closet/garments/g1': () => json(withState(state)),
        'PUT /api/closet/garments/g1/cutout': (options) => {
          state = JSON.parse(options.body).enabled ? 'ready' : 'off'
          return json({ cutout_state: state })
        },
      })
      renderAt('/admin/closet/g1')
      const toggle = await screen.findByRole('button', { name: 'Cutout' })
      expect(toggle).toHaveAttribute('aria-pressed', 'false')
      expect(toggle).toBeEnabled()
      await userEvent.click(toggle)
      await waitFor(() =>
        expect(toggle).toHaveAttribute('aria-pressed', 'true'),
      )
      expect(calls.find((c) => c.method === 'PUT').body).toEqual({
        enabled: true,
      })
    })

    it('rejected: says so, stays off, and can be turned on', async () => {
      let state = 'rejected'
      stubApi({
        'GET /api/closet/garments/g1': () => json(withState(state)),
        'PUT /api/closet/garments/g1/cutout': () => {
          state = 'ready'
          return json({ cutout_state: state })
        },
      })
      renderAt('/admin/closet/g1')
      const toggle = await screen.findByRole('button', { name: 'Cutout' })
      expect(
        screen.getByText(/The cutout did not pass the quality check/),
      ).toBeInTheDocument()
      expect(toggle).toBeEnabled()
      expect(toggle).toHaveAttribute('aria-pressed', 'false')
      await userEvent.click(toggle)
      await waitFor(() =>
        expect(toggle).toHaveAttribute('aria-pressed', 'true'),
      )
    })

    describe('preview (#1253)', () => {
      const withImage = (cutout_state) => ({
        ...withState(cutout_state),
        image: '/api/closet/garments/g1/image?v=2',
      })
      const show = async (state) => {
        stubApi({
          'GET /api/closet/garments/g1': () => json(withImage(state)),
        })
        renderAt('/admin/closet/g1')
        await screen.findByRole('button', { name: 'Cutout' })
      }
      const previewImg = () => screen.queryByAltText('Preview of the cutout')

      it('off: shows a preview of the stored cutout', async () => {
        await show('off')
        const img = previewImg()
        expect(img).toBeInTheDocument()
        expect(img.getAttribute('src')).toContain('variant=preview')
        expect(img.getAttribute('src')).toContain('v=2')
        expect(img.className).toContain('bg-(--cutout-chip)')
        expect(
          screen.getByText('Tiles and boards show the photo.'),
        ).toBeInTheDocument()
      })

      it('rejected: the line names the preview once it loaded', async () => {
        await show('rejected')
        expect(
          screen.getByText(
            'The cutout did not pass the quality check. Turn it on to use it anyway.',
          ),
        ).toBeInTheDocument()
        fireEvent.load(previewImg())
        expect(
          await screen.findByText(
            'The cutout did not pass the quality check. The preview shows it; turn it on to use it anyway.',
          ),
        ).toBeInTheDocument()
      })

      it('rejected: a preview that fails to load disappears and the line stays', async () => {
        await show('rejected')
        fireEvent.error(previewImg())
        await waitFor(() => expect(previewImg()).not.toBeInTheDocument())
        expect(
          screen.getByText(
            'The cutout did not pass the quality check. No preview was kept.',
          ),
        ).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Cutout' })).toBeDisabled()
      })

      it.each(['none', 'ready'])('%s: no preview', async (state) => {
        await show(state)
        expect(previewImg()).not.toBeInTheDocument()
      })
    })

    it('updates the shared closet list so the closet agrees at once', async () => {
      let state = 'ready'
      stubApi({
        'GET /api/closet/garments/g1': () => json(withState(state)),
        'PUT /api/closet/garments/g1/cutout': () => {
          state = 'off'
          return json({ cutout_state: 'off' })
        },
      })
      const { client } = renderAt('/admin/closet/g1')
      await userEvent.click(
        await screen.findByRole('button', { name: 'Cutout' }),
      )
      await waitFor(() =>
        expect(
          client.getQueryData(ADMIN_KEYS.closetGarments).garments[0]
            .cutout_state,
        ).toBe('off'),
      )
    })

    it('shows the original photo on the page, and the cutout state in the list', async () => {
      stubApi({
        'GET /api/closet/garments/g1': () =>
          json({
            ...withState('ready'),
            image: '/api/closet/garments/g1/image?variant=cutout&v=2',
          }),
      })
      renderAt('/admin/closet/g1')
      const toggle = await screen.findByRole('button', { name: 'Cutout' })
      const photo = document.querySelector('.garment-form-photo')
      expect(photo.getAttribute('src')).toContain('/g1/image?v=2')
      expect(photo.getAttribute('src')).not.toContain('variant')
      expect(toggle).toHaveAccessibleDescription(/background removed/)
    })

    it('a failed re-read after a good PUT does not say the server was unreachable', async () => {
      let state = 'ready'
      let reads = 0
      stubApi({
        'GET /api/closet/garments/g1': () => {
          reads += 1
          return json(withState(state))
        },
        'PUT /api/closet/garments/g1/cutout': () => {
          state = 'off'
          return json({ cutout_state: 'off' })
        },
      })
      const { client } = renderAt('/admin/closet/g1')
      const toggle = await screen.findByRole('button', { name: 'Cutout' })
      const real = client.invalidateQueries.bind(client)
      client.invalidateQueries = (filters) =>
        filters.queryKey === ADMIN_KEYS.closetGarments
          ? Promise.reject(new Error('down'))
          : real(filters)
      await userEvent.click(toggle)
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'did not reload',
      )
      expect(screen.queryByText(/did not reach the server/)).toBeNull()
      expect(reads).toBe(1)
    })

    it('turning it off drops variant=cutout from the shared list image', async () => {
      let state = 'ready'
      stubApi({
        'GET /api/closet/garments/g1': () =>
          json({
            ...withState(state),
            image: `/api/closet/garments/g1/image?${state === 'ready' ? 'variant=cutout&' : ''}v=${state === 'ready' ? 2 : 3}`,
          }),
        'PUT /api/closet/garments/g1/cutout': () => {
          state = 'off'
          return json({ cutout_state: 'off' })
        },
      })
      const { client } = renderAt('/admin/closet/g1')
      await userEvent.click(
        await screen.findByRole('button', { name: 'Cutout' }),
      )
      await waitFor(() =>
        expect(
          client.getQueryData(ADMIN_KEYS.closetGarments).garments[0].image,
        ).toBe('/api/closet/garments/g1/image?v=3'),
      )
    })

    it('shows the server refusal and leaves the switch where it was', async () => {
      stubApi({
        'GET /api/closet/garments/g1': () => json(withState('off')),
        'PUT /api/closet/garments/g1/cutout': () =>
          json({ detail: 'That garment has no cutout to turn on' }, 409),
      })
      renderAt('/admin/closet/g1')
      const toggle = await screen.findByRole('button', { name: 'Cutout' })
      await userEvent.click(toggle)
      expect(await screen.findByRole('alert')).toBeInTheDocument()
      expect(toggle).toHaveAttribute('aria-pressed', 'false')
    })
  })

  describe('Needs wash (#831)', () => {
    const ACTIVE = { ...GARMENT, status: 'active', name: 'Navy oxford' }

    it('POSTs to put the piece in the hamper, and DELETE takes it out', async () => {
      const calls = stubApi({
        'GET /api/closet/garments/g1': () => json(ACTIVE),
        'POST /api/closet/garments/g1/hamper': () =>
          json({
            ...ACTIVE,
            in_hamper_since: '2026-12-09T15:00:00Z',
            in_hamper: true,
            last_washed_on: null,
          }),
        'DELETE /api/closet/garments/g1/hamper': () =>
          json({
            ...ACTIVE,
            in_hamper_since: null,
            in_hamper: false,
            last_washed_on: null,
          }),
      })
      renderAt('/admin/closet/g1')
      const toggle = await screen.findByRole('button', { name: 'Needs wash' })
      expect(toggle).toHaveAttribute('aria-pressed', 'false')
      expect(screen.getByText('Not in the hamper.')).toBeInTheDocument()
      await userEvent.click(toggle)
      expect(
        await screen.findByText('In the hamper since Dec 9.'),
      ).toBeVisible()
      expect(toggle).toHaveAttribute('aria-pressed', 'true')
      await userEvent.click(toggle)
      expect(await screen.findByText('Not in the hamper.')).toBeVisible()
      expect(
        calls.filter((c) => c.path.endsWith('/hamper')).map((c) => c.method),
      ).toEqual(['POST', 'DELETE'])
    })

    it('hints how many wears the category takes before a wash (#832)', async () => {
      stubApi({
        'GET /api/closet/garments/g1': () =>
          json({ ...ACTIVE, category: 'top' }),
        'GET /api/closet/profile': () =>
          json({ wears_before_wash: { top: 3, shoes: 1 } }),
      })
      renderAt('/admin/closet/g1')
      expect(
        await screen.findByText('Goes in the wash after 3 wears.'),
      ).toBeVisible()
    })

    it('asks before marking a derived piece washed, then DELETEs', async () => {
      const calls = stubApi({
        'GET /api/closet/garments/g1': () =>
          json({
            ...ACTIVE,
            category: 'top',
            in_hamper: true,
            in_hamper_since: null,
            wears_since_wash: 4,
          }),
        'DELETE /api/closet/garments/g1/hamper': () =>
          json({
            ...ACTIVE,
            category: 'top',
            in_hamper: false,
            in_hamper_since: null,
            last_washed_on: '2026-12-11',
            wears_since_wash: 0,
          }),
      })
      renderAt('/admin/closet/g1')
      const toggle = await screen.findByRole('button', { name: 'Needs wash' })
      expect(toggle).toHaveAttribute('aria-pressed', 'true')
      await userEvent.click(toggle)
      expect(
        screen.getByText(
          'Mark it washed today? It has 4 wears since its last wash.',
        ),
      ).toBeVisible()
      expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
      await userEvent.click(
        screen.getByRole('button', { name: 'Keep it in the wash' }),
      )
      expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
      await userEvent.click(
        await screen.findByRole('button', { name: 'Needs wash' }),
      )
      await userEvent.click(
        screen.getByRole('button', { name: 'Mark washed today' }),
      )
      expect(await screen.findByText('Last washed Dec 11.')).toBeVisible()
      expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1)
    })

    it('keeps the plain toggle for a piece with an explicit stamp', async () => {
      const calls = stubApi({
        'GET /api/closet/garments/g1': () =>
          json({
            ...ACTIVE,
            in_hamper: true,
            in_hamper_since: '2026-12-09T15:00:00Z',
          }),
        'DELETE /api/closet/garments/g1/hamper': () =>
          json({ ...ACTIVE, in_hamper: false, in_hamper_since: null }),
      })
      renderAt('/admin/closet/g1')
      await userEvent.click(
        await screen.findByRole('button', { name: 'Needs wash' }),
      )
      expect(await screen.findByText('Not in the hamper.')).toBeVisible()
      expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1)
      expect(screen.queryByText(/Mark it washed today/)).toBeNull()
    })

    it('shows a derived piece pressed, and gives no hint without a threshold', async () => {
      stubApi({
        'GET /api/closet/garments/g1': () =>
          json({ ...ACTIVE, category: 'top', in_hamper: true }),
        'GET /api/closet/profile': () => json({ wears_before_wash: {} }),
      })
      renderAt('/admin/closet/g1')
      const toggle = await screen.findByRole('button', { name: 'Needs wash' })
      expect(toggle).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByText('In the hamper.')).toBeVisible()
      expect(screen.queryByText(/Goes in the wash after/)).toBeNull()
    })

    it('says when the piece was last washed', async () => {
      stubApi({
        'GET /api/closet/garments/g1': () =>
          json({ ...ACTIVE, last_washed_on: '2026-12-04' }),
      })
      renderAt('/admin/closet/g1')
      expect(await screen.findByText('Last washed Dec 4.')).toBeVisible()
    })

    it('is not offered for a listed piece, which has no laundry', async () => {
      stubApi({
        'GET /api/closet/garments/g1': () =>
          json({ ...ACTIVE, status: 'listed' }),
      })
      renderAt('/admin/closet/g1')
      await screen.findByLabelText('Name')
      expect(screen.queryByRole('button', { name: 'Needs wash' })).toBeNull()
    })

    it("shows a 409 in the route's words, not the catalogue lock", async () => {
      stubApi({
        'GET /api/closet/garments/g1': () => json(ACTIVE),
        'POST /api/closet/garments/g1/hamper': () =>
          json({ detail: 'Only a piece in the closet has laundry' }, 409),
      })
      renderAt('/admin/closet/g1')
      await userEvent.click(
        await screen.findByRole('button', { name: 'Needs wash' }),
      )
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Only a piece in the closet has laundry',
      )
    })
  })
  describe('Draft listing (#1341)', () => {
    const PIECE = {
      ...GARMENT,
      name: 'Wool coat',
      category: 'outer',
      size: null,
      status: 'listed',
      paid: null,
      product_price: null,
    }
    beforeEach(() => {
      HTMLDialogElement.prototype.showModal = function () {
        this.open = true
      }
      HTMLDialogElement.prototype.close = function () {
        this.open = false
      }
    })
    afterEach(() => {
      delete HTMLDialogElement.prototype.showModal
      delete HTMLDialogElement.prototype.close
    })

    const serve = (piece, profile = () => json({ sizes: { outer: 'L' } })) =>
      stubApi({
        'GET /api/closet/garments/g1': () => json(piece),
        'GET /api/closet/profile': profile,
      })

    async function openDraft() {
      const user = userEvent.setup()
      await user.click(
        await screen.findByRole('button', { name: 'Draft listing' }),
      )
      return {
        user,
        sheet: screen.getByRole('dialog', { name: 'Draft listing' }),
      }
    }

    it('is offered only while the garment is listed', async () => {
      serve({ ...PIECE, status: 'active' })
      renderAt('/admin/closet/g1')
      await screen.findByLabelText('Name')
      expect(screen.queryByRole('button', { name: 'Draft listing' })).toBeNull()
    })

    it('takes the profile’s size for the category', async () => {
      serve(PIECE)
      renderAt('/admin/closet/g1')
      const { sheet } = await openDraft()
      expect(
        await within(sheet).findByText('Wool coat Size L'),
      ).toBeInTheDocument()
    })

    it('says it is loading the sizes while the profile is on its way', async () => {
      serve(PIECE, () => new Promise(() => {}))
      renderAt('/admin/closet/g1')
      const { sheet } = await openDraft()
      expect(within(sheet).getByText('Loading your sizes…')).toBeInTheDocument()
    })

    it.each([
      ['answers with an error', () => json({}, 500)],
      [
        'does not answer',
        () => {
          throw new Error('offline')
        },
      ],
    ])(
      'says the sizes couldn’t be read when the profile %s',
      async (_, profile) => {
        serve(PIECE, profile)
        renderAt('/admin/closet/g1')
        const { sheet } = await openDraft()
        expect(
          await within(sheet).findByText('Your sizes couldn’t be read'),
        ).toBeInTheDocument()
        expect(within(sheet).getByText('Wool coat')).toBeInTheDocument()
      },
    )

    it('says No size when the profile has none for the category', async () => {
      serve(PIECE, () => json({ sizes: { top: 'M' } }))
      renderAt('/admin/closet/g1')
      const { sheet } = await openDraft()
      expect(await within(sheet).findByText('No size')).toBeInTheDocument()
    })

    it('reads the saved garment, not what is typed in the form', async () => {
      serve(PIECE)
      renderAt('/admin/closet/g1')
      await userEvent.type(await screen.findByLabelText('Name'), ' unsaved')
      const { sheet } = await openDraft()
      expect(
        await within(sheet).findByText('Wool coat Size L'),
      ).toBeInTheDocument()
    })

    it('closes and focuses Price paid from Add what you paid', async () => {
      serve(PIECE)
      renderAt('/admin/closet/g1')
      const { user, sheet } = await openDraft()
      await user.click(
        await within(sheet).findByRole('button', { name: 'Add what you paid' }),
      )
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.getByLabelText(/^Price paid/)).toHaveFocus()
    })

    it('focuses Price paid once loaded when the address ends in #price-paid', async () => {
      serve(PIECE)
      renderAt('/admin/closet/g1#price-paid')
      const field = await screen.findByLabelText(/^Price paid/)
      await waitFor(() => expect(field).toHaveFocus())
      expect(field).toHaveAttribute('id', 'price-paid')
    })
  })

  describe('the shared garments read (#1081)', () => {
    const LISTED = { ...GARMENT, name: 'Navy oxford', status: 'active' }

    it('reads the closet list once, never the single piece, and reads it again after a save', async () => {
      const calls = stubApi({
        'GET /api/closet/garments/g1': () => json(LISTED),
        'PATCH /api/closet/garments/g1': (options) =>
          json({ ...LISTED, ...JSON.parse(options.body) }),
      })
      const { client } = renderAt('/admin/closet/g1')
      await userEvent.type(await screen.findByLabelText('Name'), ' two')
      client.setQueryData(ADMIN_KEYS.closetCounts, { flagged: 0, untagged: 0 })
      const reads = () =>
        calls.filter((c) => c.method === 'GET' && c.path.endsWith('/garments'))
      expect(reads()).toHaveLength(1)
      await userEvent.click(screen.getByRole('button', { name: 'Save' }))
      await screen.findByText(/^Saved ·/)
      // Awaited: the list was read again before the page was done saving.
      expect(reads()).toHaveLength(2)
      expect(client.getQueryState(ADMIN_KEYS.closetCounts).isInvalidated).toBe(
        true,
      )
      expect(
        calls.some(
          (c) => c.method === 'GET' && c.path === '/api/closet/garments/g1',
        ),
      ).toBe(false)
    })

    it('says the load failed on a 500, not that the id is unknown', async () => {
      stubApi({ 'GET /api/closet/garments': () => json({}, 500) })
      renderAt('/admin/closet/g1')
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(LOAD_ERROR)
      expect(alert).not.toHaveTextContent('No garment has this id')
    })

    it('says the session ended on a 401 and does not read again', async () => {
      const calls = stubApi({
        'GET /api/closet/garments': () => json({ detail: 'no' }, 401),
      })
      renderAt('/admin/closet/g1')
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Your session ended',
      )
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(
        calls.filter((c) => c.path === '/api/closet/garments'),
      ).toHaveLength(1)
    })

    it('a delete is gone from the Closet on return', async () => {
      let rows = [LISTED, { ...LISTED, id: 'g2', name: 'Grey chinos' }]
      const calls = stubApi({
        'GET /api/closet/garments': () =>
          json({
            garments: rows,
            counts: {
              total: rows.length,
              in_hamper: 0,
              untagged: 0,
              active: rows.length,
              packed: 0,
              listed: 0,
              gone: 0,
            },
            temperature_flags: [],
          }),
        'DELETE /api/closet/garments/g1': () => {
          rows = rows.filter((g) => g.id !== 'g1')
          return { ok: true, status: 204 }
        },
      })
      renderWithAdminClient(
        <MemoryRouter initialEntries={['/admin/closet']}>
          <Routes>
            <Route path="/admin/closet/:id" element={<AdminGarment />} />
            <Route path="/admin/closet" element={<AdminCloset />} />
          </Routes>
        </MemoryRouter>,
      )
      await userEvent.click(
        await screen.findByRole('link', { name: /Navy oxford/ }),
      )
      await userEvent.click(
        await screen.findByRole('button', { name: 'Delete' }),
      )
      await userEvent.click(
        screen.getByRole('button', { name: 'Delete for good' }),
      )
      expect(
        await screen.findByRole('link', { name: /Grey chinos/ }),
      ).toBeInTheDocument()
      expect(screen.queryByText('Navy oxford')).not.toBeInTheDocument()
      expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1)
    })

    it('keeps the toggle working: it flips at once and the list is read again', async () => {
      const calls = stubApi({
        'GET /api/closet/garments/g1': () => json(LISTED),
        'POST /api/closet/garments/g1/hamper': () =>
          json({
            ...LISTED,
            in_hamper_since: '2026-12-09T15:00:00Z',
            in_hamper: true,
          }),
      })
      renderAt('/admin/closet/g1')
      const toggle = await screen.findByRole('button', { name: 'Needs wash' })
      await userEvent.click(toggle)
      await waitFor(() =>
        expect(toggle).toHaveAttribute('aria-pressed', 'true'),
      )
      expect(
        calls.filter((c) => c.method === 'GET' && c.path.endsWith('/garments')),
      ).toHaveLength(2)
    })
  })

  describe('the sale of a gone piece (#1345)', () => {
    const SALE_GET = 'GET /api/closet/garments/g1/sale'
    const SALE_PATCH = 'PATCH /api/closet/garments/g1/sale'

    function serve({ status = 'gone', price = '45.00', undo } = {}) {
      const state = { status, price, sale: true }
      const piece = () => ({
        ...GARMENT,
        name: 'Wool coat',
        category: 'outer',
        status: state.status,
        paid: '40.00',
      })
      const row = () => ({ decided_on: '2026-12-28', sold_price: state.price })
      const calls = stubApi({
        'GET /api/closet/garments': () => json({ garments: [piece()] }),
        'PATCH /api/closet/garments/g1': (options) => {
          const body = JSON.parse(options.body)
          state.status = body.status ?? state.status
          return json({ ...piece(), ...body, status: state.status })
        },
        [SALE_GET]: () =>
          state.sale && state.status === 'gone'
            ? json(row())
            : json({ detail: 'No sale' }, 404),
        [SALE_PATCH]: (options) => {
          if (!state.sale) return json({ detail: 'No sale' }, 404)
          state.price = JSON.parse(options.body).sold_price
          return json(row())
        },
        'POST /api/closet/garments/g1/sold': (options) => {
          state.status = 'gone'
          state.sale = true
          state.price = options.body
            ? JSON.parse(options.body).sold_price
            : null
          return json({
            undo: 'u9',
            id: 'g1',
            status: 'gone',
            sold_price: state.price,
          })
        },
        'POST /api/closet/undo': () => {
          if (undo) return undo()
          state.status = 'listed'
          state.sale = false
          return json({ ids: ['g1'], skipped: 0 })
        },
      })
      renderAt('/admin/closet/g1')
      return { calls, state, user: userEvent.setup() }
    }

    const soldFor = () => screen.findByRole('spinbutton', { name: 'Sold for' })
    const card = () => screen.queryByRole('region', { name: 'Sale' })
    const status = () => screen.getByRole('combobox', { name: 'Status' })
    const save = () => screen.getByRole('button', { name: 'Save' })

    it('reads no sale for a piece that is not gone', async () => {
      const { calls } = serve({ status: 'listed' })
      await screen.findByRole('button', { name: 'Mark sold' })
      expect(calls.some((c) => c.path.endsWith('/sale'))).toBe(false)
      expect(card()).not.toBeInTheDocument()
    })

    it('keeps a typed price through the form save and sends none of it', async () => {
      const { calls, user } = serve()
      await user.clear(await soldFor())
      await user.type(await soldFor(), '52')
      await user.click(save())
      await screen.findByText(/^Saved ·/)
      expect(await soldFor()).toHaveValue(52)
      const patches = calls.filter((c) => c.method === 'PATCH')
      expect(patches).toHaveLength(1)
      expect(patches[0].path).toBe('/api/closet/garments/g1')
      expect(patches[0].body).not.toHaveProperty('sold_price')
    })

    it('reads the sale again after a form save', async () => {
      const { state, user } = serve()
      expect(await soldFor()).toHaveValue(45)
      state.price = '60.00'
      await user.click(save())
      await waitFor(async () => expect(await soldFor()).toHaveValue(60))
    })

    it('drops the card when a save brings the piece back', async () => {
      const { user } = serve()
      await soldFor()
      await user.selectOptions(status(), 'active')
      await user.click(save())
      await screen.findByText(/^Saved ·/)
      expect(card()).not.toBeInTheDocument()
    })

    it('shows the toast and the card together; a price save closes the toast', async () => {
      const { user } = serve({ status: 'listed' })
      await user.click(await screen.findByRole('button', { name: 'Mark sold' }))
      await user.keyboard('45{Enter}')
      expect(await soldFor()).toHaveValue(45)
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus()
      await user.clear(await soldFor())
      await user.type(await soldFor(), '50{Enter}')
      await waitFor(() =>
        expect(
          screen.queryByRole('button', { name: 'Undo' }),
        ).not.toBeInTheDocument(),
      )
      expect(await soldFor()).toHaveFocus()
    })

    it('shows no stale price after Undo and another sale', async () => {
      const { user } = serve({ status: 'listed' })
      const sell = async (keys) => {
        await user.click(
          await screen.findByRole('button', { name: 'Mark sold' }),
        )
        await user.keyboard(keys)
      }
      await sell('45{Enter}')
      expect(await soldFor()).toHaveValue(45)
      await user.click(screen.getByRole('button', { name: 'Undo' }))
      await waitFor(() => expect(card()).not.toBeInTheDocument())
      await sell('{Enter}')
      expect(await soldFor()).toHaveValue(null)
    })

    it('reads the piece again when a save finds no sale', async () => {
      const { calls, state, user } = serve()
      await user.clear(await soldFor())
      await user.type(await soldFor(), '50')
      state.sale = false
      state.status = 'active'
      await user.keyboard('{Enter}')
      await waitFor(() => expect(status()).toHaveValue('active'))
      expect(card()).not.toBeInTheDocument()
      await waitFor(() => expect(status()).toHaveFocus())
      expect(
        calls.filter((c) => c.method === 'GET' && c.path.endsWith('/garments')),
      ).toHaveLength(2)
    })

    it('goes to Status when the sale alone has gone', async () => {
      const { state, user } = serve()
      await user.clear(await soldFor())
      await user.type(await soldFor(), '50')
      state.sale = false
      await user.keyboard('{Enter}')
      await waitFor(() => expect(card()).not.toBeInTheDocument())
      await waitFor(() => expect(status()).toHaveFocus())
    })

    it.each([
      ['fails', () => json({}, 500)],
      [
        'still answers',
        () => json({ decided_on: '2026-12-29', sold_price: '45.00' }),
      ],
    ])(
      'says a price was not saved when the sale reread %s after a 404',
      async (_, reread) => {
        let missed = false
        stubApi({
          'GET /api/closet/garments': () =>
            json({ garments: [{ ...GARMENT, status: 'gone' }] }),
          [SALE_GET]: () =>
            missed
              ? reread()
              : json({ decided_on: '2026-12-28', sold_price: '45.00' }),
          [SALE_PATCH]: () => {
            missed = true
            return json({ detail: 'No sale' }, 404)
          },
        })
        renderAt('/admin/closet/g1')
        const user = userEvent.setup()
        await user.clear(await soldFor())
        await user.type(await soldFor(), '50{Enter}')
        expect(await screen.findByText(ACTION_ERROR)).toHaveAttribute(
          'role',
          'alert',
        )
        expect(await soldFor()).toHaveValue(50)
        expect(await soldFor()).toHaveFocus()
      },
    )

    it('goes to Status when Try again finds no sale', async () => {
      let reads = 0
      stubApi({
        'GET /api/closet/garments': () =>
          json({ garments: [{ ...GARMENT, status: 'gone' }] }),
        [SALE_GET]: () => json({}, ++reads === 1 ? 500 : 404),
      })
      renderAt('/admin/closet/g1')
      const user = userEvent.setup()
      await user.click(await screen.findByRole('button', { name: 'Try again' }))
      await waitFor(() => expect(card()).not.toBeInTheDocument())
      await waitFor(() => expect(status()).toHaveFocus())
    })

    it('clears an old undo error when a price is saved', async () => {
      const { user } = serve({
        status: 'listed',
        undo: () => Promise.reject(new TypeError('offline')),
      })
      await user.click(await screen.findByRole('button', { name: 'Mark sold' }))
      await user.keyboard('45{Enter}')
      await user.click(await screen.findByRole('button', { name: 'Undo' }))
      expect(await screen.findByText(ACTION_ERROR)).toBeInTheDocument()
      await user.clear(await soldFor())
      await user.type(await soldFor(), '50{Enter}')
      await screen.findByText('Price saved.')
      expect(screen.queryByText(ACTION_ERROR)).not.toBeInTheDocument()
    })

    it('says the session ended when the sale read meets a 401', async () => {
      stubApi({
        'GET /api/closet/garments': () =>
          json({ garments: [{ ...GARMENT, status: 'gone' }] }),
        [SALE_GET]: () => json({}, 401),
      })
      renderAt('/admin/closet/g1')
      expect(await screen.findByText(SESSION_ENDED)).toBeInTheDocument()
      expect(card()).not.toBeInTheDocument()
    })
  })

  describe('Mark sold (#1343)', () => {
    const LISTED = {
      ...GARMENT,
      name: 'Wool coat',
      category: 'outer',
      status: 'listed',
      paid: '40.00',
    }
    const SOLD = 'POST /api/closet/garments/g1/sold'
    const answer = (extra) =>
      json({
        undo: 'u9',
        id: 'g1',
        status: 'gone',
        sold_price: null,
        ...extra,
      })

    // The list follows what the sale and its undo did.
    function serve({ sold, undo, state = { status: 'listed' } } = {}) {
      return stubApi({
        'GET /api/closet/garments': () =>
          json({ garments: state.deleted ? [] : [{ ...LISTED, ...state }] }),
        'GET /api/closet/garments/g1': () =>
          state.deleted ? json({}, 404) : json({ ...LISTED, ...state }),
        [SOLD]: (options) => {
          if (sold) return sold(state, options)
          state.status = 'gone'
          const price = options.body
            ? JSON.parse(options.body).sold_price
            : null
          return answer({ sold_price: price })
        },
        'POST /api/closet/undo': () => {
          if (undo) return undo(state)
          state.status = 'listed'
          return json({ ids: ['g1'], skipped: 0 })
        },
        'PATCH /api/closet/garments/g1': (options) => {
          const body = JSON.parse(options.body)
          state.status = body.status ?? state.status
          return json({ ...LISTED, ...body, status: state.status })
        },
      })
    }

    const markSold = () => screen.findByRole('button', { name: 'Mark sold' })
    const field = () =>
      screen.getByRole('spinbutton', { name: 'Sold for (optional)' })
    const status = () => screen.getByRole('combobox', { name: 'Status' })
    const words = () => screen.getByText(/^(Sold:|Marked sold)/)

    async function open(options) {
      const user = userEvent.setup()
      const calls = serve(options)
      renderAt('/admin/closet/g1')
      await user.click(await markSold())
      return { user, calls }
    }

    it('opens an empty field in the line; Escape returns to Mark sold', async () => {
      const { user } = await open()
      expect(field()).toHaveValue(null)
      expect(field()).toHaveFocus()
      expect(
        screen.queryByRole('button', { name: 'Draft listing' }),
      ).not.toBeInTheDocument()
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('spinbutton', { name: /Sold for/ })).toBeNull()
      expect(await markSold()).toHaveFocus()
    })

    it('sells: the line gives way to the toast, Undo focused, form gone', async () => {
      const { user, calls } = await open()
      await user.keyboard('45{Enter}')
      await waitFor(() =>
        expect(words()).toHaveTextContent('Sold: Wool coat, $45.00'),
      )
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus()
      expect(
        screen.getByRole('button', { name: 'Undo' }),
      ).toHaveAccessibleDescription('Sold: Wool coat, $45.00')
      expect(screen.queryByText('Listed for sale')).not.toBeInTheDocument()
      expect(status()).toHaveValue('gone')
      expect(calls.find((c) => c.method === 'POST').body).toEqual({
        sold_price: '45.00',
      })
    })

    it('leaves the garment gone when the form is then saved', async () => {
      const { user, calls } = await open()
      await user.keyboard('{Enter}')
      await screen.findByRole('button', { name: 'Undo' })
      expect(calls.find((c) => c.method === 'POST').body).toBeUndefined()
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await screen.findByText(/^Saved ·/)
      expect(calls.find((c) => c.method === 'PATCH').body).not.toHaveProperty(
        'status',
      )
      expect(status()).toHaveValue('gone')
    })

    it('saves from a stale page without cancelling a sale made elsewhere', async () => {
      const user = userEvent.setup()
      const state = { status: 'listed' }
      const calls = serve({ state })
      renderAt('/admin/closet/g1')
      await markSold()
      state.status = 'gone'
      await user.type(screen.getByLabelText('Name'), ' (wool)')
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await screen.findByText(/^Saved ·/)
      const { body } = calls.find((c) => c.method === 'PATCH')
      expect(body).not.toHaveProperty('status')
      expect(body).not.toHaveProperty('back_on')
      expect(status()).toHaveValue('gone')
      expect(screen.queryByText('Listed for sale')).not.toBeInTheDocument()
    })

    it.each([
      ['a server error', () => json({}, 500), null],
      ['401', () => json({}, 401), SESSION_ENDED],
    ])(
      'keeps the toast and returns to Undo when undo meets %s',
      async (_, reply, said) => {
        const { user } = await open({
          undo: () => {
            // A browser drops focus from a disabled button; jsdom keeps it.
            document.activeElement.blur()
            return reply()
          },
        })
        await user.keyboard('{Enter}')
        await user.click(await screen.findByRole('button', { name: 'Undo' }))
        const alert = await screen.findByRole('alert')
        if (said) expect(alert).toHaveTextContent(said)
        await waitFor(() =>
          expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus(),
        )
      },
    )

    it('goes to Status when the toast is dismissed', async () => {
      const { user } = await open()
      await user.keyboard('{Enter}')
      await screen.findByRole('button', { name: 'Undo' })
      await user.click(screen.getByRole('button', { name: 'Dismiss' }))
      expect(status()).toHaveFocus()
    })

    it('drops the toast when a save changes the status', async () => {
      const { user } = await open()
      await user.keyboard('{Enter}')
      await screen.findByRole('button', { name: 'Undo' })
      await user.selectOptions(status(), 'active')
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await screen.findByText(/^Saved ·/)
      expect(
        screen.queryByRole('button', { name: 'Undo' }),
      ).not.toBeInTheDocument()
      await user.selectOptions(status(), 'gone')
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(status()).toHaveValue('gone'))
      expect(
        screen.queryByRole('button', { name: 'Undo' }),
      ).not.toBeInTheDocument()
    })

    it('sells after an earlier save without a stale status', async () => {
      const user = userEvent.setup()
      serve()
      renderAt('/admin/closet/g1')
      await markSold()
      // A save leaves the page holding its own copy of the piece.
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await screen.findByText(/^Saved ·/)
      await user.click(await markSold())
      await user.keyboard('{Enter}')
      await screen.findByRole('button', { name: 'Undo' })
      expect(status()).toHaveValue('gone')
      expect(screen.queryByText(/^Saved ·/)).not.toBeInTheDocument()
    })

    it('undo lists it again and returns to Mark sold', async () => {
      const { user } = await open()
      await user.keyboard('{Enter}')
      await user.click(await screen.findByRole('button', { name: 'Undo' }))
      await waitFor(async () => expect(await markSold()).toHaveFocus())
      expect(status()).toHaveValue('listed')
      expect(screen.queryByText(/^Sold:/)).not.toBeInTheDocument()
    })

    it('says so when the price was sent and not saved', async () => {
      const { user } = await open({
        sold: (state) => {
          state.status = 'gone'
          return json({ undo: 'u9', id: 'g1', status: 'gone' })
        },
      })
      await user.keyboard('45{Enter}')
      await waitFor(() =>
        expect(words()).toHaveTextContent(adminCopy.closetSold.priceLost),
      )
      expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
    })

    it('keeps the price and shows a failed save beside the field', async () => {
      const { user } = await open({
        sold: () => Promise.reject(new TypeError('offline')),
      })
      await user.keyboard('45{Enter}')
      const alert = await screen.findByText(ACTION_ERROR)
      expect(screen.getByRole('form', { name: /^Mark sold/ })).toContainElement(
        alert,
      )
      expect(field()).toHaveValue(45)
    })

    it('shows an ended session beside the field', async () => {
      const { user } = await open({ sold: () => json({}, 401) })
      await user.keyboard('{Enter}')
      expect(screen.getByRole('form', { name: /^Mark sold/ })).toContainElement(
        await screen.findByText(SESSION_ENDED),
      )
    })

    it('reads the piece again on a 409 and keeps the words', async () => {
      const { user } = await open({
        sold: (state) => {
          state.status = 'active'
          return json({ detail: 'This piece is not listed' }, 409)
        },
      })
      await user.keyboard('{Enter}')
      expect(
        await screen.findByText('This piece is not listed'),
      ).toHaveAttribute('role', 'alert')
      await waitFor(() => expect(status()).toHaveValue('active'))
      expect(screen.queryByText('Listed for sale')).not.toBeInTheDocument()
      await waitFor(() => expect(status()).toHaveFocus())
    })

    it.each([
      [
        'skips it',
        () => json({ ids: [], skipped: 1 }),
        () => adminCopy.closetSold.notUndone,
      ],
      [
        'answers 409',
        () => json({ detail: 'Nothing to undo' }, 409),
        () => 'Nothing to undo',
      ],
    ])(
      'says so and reads the piece again when undo %s',
      async (_, reply, said) => {
        const { user } = await open({
          undo: (state) => {
            state.status = 'packed'
            return reply()
          },
        })
        await user.keyboard('{Enter}')
        await user.click(await screen.findByRole('button', { name: 'Undo' }))
        expect(await screen.findByText(said())).toHaveAttribute('role', 'alert')
        await waitFor(() => expect(status()).toHaveValue('packed'))
        expect(
          screen.queryByRole('button', { name: 'Undo' }),
        ).not.toBeInTheDocument()
        await waitFor(() => expect(status()).toHaveFocus())
      },
    )

    it('does not show a piece deleted elsewhere as listed on undo', async () => {
      const { user } = await open({
        undo: (state) => {
          state.deleted = true
          return json({ ids: [], skipped: 0 })
        },
      })
      await user.keyboard('{Enter}')
      await user.click(await screen.findByRole('button', { name: 'Undo' }))
      expect(
        await screen.findByText(adminCopy.closetSold.notUndone),
      ).toHaveAttribute('role', 'alert')
      expect(
        await screen.findByText('No garment has this id.'),
      ).toBeInTheDocument()
      expect(screen.queryByText('Listed for sale')).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Undo' }),
      ).not.toBeInTheDocument()
    })
  })
})
