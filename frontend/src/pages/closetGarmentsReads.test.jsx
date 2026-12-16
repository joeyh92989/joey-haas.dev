import '@testing-library/jest-dom'
import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import GarmentCheck from '../components/intake/GarmentCheck.jsx'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import { serveCounts } from '../testing/countsProbe.jsx'
import AdminCloset from './AdminCloset.jsx'
import AdminClosetProfile from './AdminClosetProfile.jsx'
import AdminClosetToday from './AdminClosetToday.jsx'
import AdminGarment from './AdminGarment.jsx'

/**
 * Probe (#1081): how many `GET /api/closet/garments` requests each closet
 * route makes alone, and across one walk through them in one router and one
 * query client. The numbers are the behaviour once the pages share one read (30 s
 * staleTime, every writer invalidating); before the story they were Closet 1,
 * Today 0, Profile 0, Garment 0, Check 1, and 2 across the walk.
 */
const EXPECTED = {
  alone: {
    AdminCloset: 1,
    AdminClosetToday: 0,
    AdminClosetProfile: 0,
    AdminGarment: 1,
    GarmentCheck: 1,
  },
  // Closet -> Garment -> Closet -> Today (match sheet's closet picker) -> Profile
  navigation: 1,
  // ...then a first wash threshold saved in Profile: the write invalidates
  // the list and the wash count reads it again, the one honest re-read
  navigationWithProfileSave: 2,
  // The same walk with a delete in Garment: the first read, then one re-read
  navigationWithDelete: 2,
}

const GARMENTS_PATH = '/api/closet/garments'

const garment = (id, extra = {}) => ({
  id,
  name: `Piece ${id}`,
  category: 'top',
  subtype: null,
  brand: null,
  primary_color: null,
  primary_hex: null,
  secondary_color: null,
  secondary_hex: null,
  pattern: null,
  material: null,
  warmth: 2,
  formality: 2,
  graphic: null,
  seasons: [],
  notes: null,
  acquired_on: null,
  status: 'untagged',
  back_on: null,
  tag_source: null,
  tag_attempts: 3,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
  image: `/api/closet/garments/${id}/image?v=1`,
  wears_12mo: 0,
  last_worn: null,
  ...extra,
})

const LIST = [garment('g1'), garment('g2', { status: 'active' })]
const CLOSET = {
  garments: LIST,
  counts: {
    total: 2,
    in_hamper: 0,
    untagged: 1,
    active: 1,
    packed: 0,
    listed: 0,
    gone: 0,
  },
  temperature_flags: [],
}
const PROFILE = {
  sizes: {},
  coloring: {},
  build_fit: null,
  style_words: [],
  dislikes: [],
  weekly_occasions: [
    'office',
    'office',
    'wfh',
    'office',
    'wfh',
    'weekend',
    'weekend',
  ],
  weekly_bike: [false, false, false, false, false, false, false],
  spring_turn: '04-25',
  autumn_turn: '10-01',
  repeat_top_days: 7,
  repeat_outfit_weeks: 3,
  tag_budget: 12,
  plan_budget: 6,
  plan_day: 6,
  rank_images: false,
  occasions: ['office', 'wfh', 'date', 'weekend', 'travel', 'event'],
}
const TODAY = {
  queue_state: 'none',
  queue_note: null,
  plan: {
    day: '2026-11-09',
    occasion: 'office',
    bike: false,
    planned_at: '2026-11-09T06:30:00Z',
    ranked_by: 'model',
    model_note: null,
    weather: null,
    lead: {
      garments: [
        {
          slot: 'top',
          id: 'g1',
          name: 'Piece g1',
          primary_hex: null,
          secondary_hex: null,
          image: null,
          qualifier: null,
          transient: false,
        },
      ],
      reason: 'Calm.',
      ranked_by: 'model',
    },
    alternatives: [],
    footnote: { active: 1, fit: 1, skipped_recent: 0 },
    lock: null,
  },
  planned_just_now: false,
  worn: null,
  defaults: { occasion: 'office', bike: false },
  occasions: ['office', 'wfh', 'date', 'weekend', 'travel', 'event'],
}
const KIND = {
  key: 'garment',
  area: 'closet',
  label: 'Garment',
  ways_in: ['photo', 'type'],
  has_details: false,
  source_state: null,
  fields: [{ key: 'name', label: 'Name', control: 'text', options: [] }],
}
const SITTING = {
  id: 'c1',
  area: 'closet',
  kind: 'garment',
  label: 'Rack',
  photos: [],
  entries: LIST.map((g, n) => ({
    id: `e${n + 1}`,
    state: 'ready',
    kind: 'garment',
    garment_id: g.id,
    photo_id: `p${n + 1}`,
  })),
}

const json = (body, status = 200) => ({
  ok: status < 300,
  status,
  json: async () => body,
})

/** Every endpoint the closet pages read on mount; the garments read is counted. */
function serve() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, options = {}) => {
      const path = String(url)
        .replace(/^https?:\/\/[^/]+/, '')
        .split('?')[0]
      if (path === '/api/closet/profile' && options.method === 'PATCH')
        return json({ ...PROFILE, wears_before_wash: { top: 3 } })
      if (path === '/api/closet/profile') return json(PROFILE)
      if (path === '/api/closet/today') return json(TODAY)
      if (options.method === 'DELETE') return { ok: true, status: 204 }
      const one = path.match(/^\/api\/closet\/garments\/([^/]+)$/)
      if (one) {
        const found = LIST.find((g) => g.id === one[1])
        return found ? json(found) : json({}, 404)
      }
      return json({}, 404)
    }),
  )
  return serveCounts({ [GARMENTS_PATH]: () => CLOSET })
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100))
  })

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  delete HTMLDialogElement.prototype.showModal
  delete HTMLDialogElement.prototype.close
})

function Nav() {
  return (
    <nav>
      <Link to="/admin/closet">to closet</Link>
      <Link to="/admin/closet/g1">to garment</Link>
      <Link to="/admin/closet/today">to today</Link>
      <Link to="/admin/closet/profile">to profile</Link>
    </nav>
  )
}

const ALONE = {
  AdminCloset: () => <AdminCloset />,
  AdminClosetToday: () => <AdminClosetToday />,
  AdminClosetProfile: () => <AdminClosetProfile />,
  AdminGarment: () => <AdminGarment />,
  GarmentCheck: () => (
    <GarmentCheck sitting={SITTING} kind={KIND} onRemoved={() => {}} />
  ),
}

describe('closet garments reads (probe)', () => {
  const measured = {}

  it.each(Object.keys(ALONE))('%s mounted alone', async (name) => {
    const requests = serve()
    const path = name === 'AdminGarment' ? '/admin/closet/g1' : '/'
    renderWithAdminClient(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/closet/:id" element={ALONE[name]()} />
          <Route path="*" element={ALONE[name]()} />
        </Routes>
      </MemoryRouter>,
    )
    await settle()
    measured[name] = requests[GARMENTS_PATH]
    console.info(`PROBE garments reads alone ${name}: ${measured[name]}`)
    expect(measured[name]).toBe(EXPECTED.alone[name])
  })

  it('across Closet, Garment, Closet, Today, Profile in one client', async () => {
    const requests = serve()
    const user = userEvent.setup()
    renderWithAdminClient(
      <MemoryRouter initialEntries={['/admin/closet']}>
        <Nav />
        <Routes>
          <Route path="/admin/closet" element={<AdminCloset />} />
          <Route path="/admin/closet/today" element={<AdminClosetToday />} />
          <Route
            path="/admin/closet/profile"
            element={<AdminClosetProfile />}
          />
          <Route path="/admin/closet/:id" element={<AdminGarment />} />
        </Routes>
      </MemoryRouter>,
    )
    await settle()
    for (const link of ['to garment', 'to closet', 'to today']) {
      await user.click(screen.getByRole('link', { name: link }))
      await settle()
    }
    // Today: the match sheet's closet picker reads the shared cache.
    await user.click(screen.getByRole('button', { name: 'Match this…' }))
    await user.click(screen.getByRole('button', { name: 'From the closet' }))
    await settle()
    expect(requests[GARMENTS_PATH]).toBe(EXPECTED.navigation)
    await user.click(screen.getByRole('link', { name: 'to profile' }))
    await settle()
    // Profile: the first wash threshold saves, and asks how many pieces
    // are in the wash (a read through the shared cache).
    await user.type(screen.getByRole('spinbutton', { name: 'Tops' }), '3')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await settle()
    console.info(
      `PROBE garments reads across navigation: ${requests[GARMENTS_PATH]}`,
    )
    expect(requests[GARMENTS_PATH]).toBe(EXPECTED.navigationWithProfileSave)
  })
  it('a delete inside the walk forces exactly one re-read', async () => {
    const requests = serve()
    const user = userEvent.setup()
    renderWithAdminClient(
      <MemoryRouter initialEntries={['/admin/closet']}>
        <Nav />
        <Routes>
          <Route path="/admin/closet" element={<AdminCloset />} />
          <Route path="/admin/closet/:id" element={<AdminGarment />} />
        </Routes>
      </MemoryRouter>,
    )
    await settle()
    await user.click(screen.getByRole('link', { name: 'to garment' }))
    await settle()
    expect(requests[GARMENTS_PATH]).toBe(1)
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(screen.getByRole('button', { name: 'Delete for good' }))
    await settle()
    console.info(
      `PROBE garments reads across navigation with a delete: ${requests[GARMENTS_PATH]}`,
    )
    expect(requests[GARMENTS_PATH]).toBe(EXPECTED.navigationWithDelete)
  })
})
