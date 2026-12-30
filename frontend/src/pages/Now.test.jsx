import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Now from './Now.jsx'
import { PHONE_LINK } from '../components/sharedClasses.js'

const snapshots = vi.hoisted(() => ({
  items: null,
  next: null,
  meta: null,
  comics: null,
}))
vi.mock('../lib/snapshot.js', () => ({
  readSnapshot: vi.fn(async (name) => snapshots[name]),
}))

const item = (id, fields) => ({
  id,
  type: 'game',
  title: `Game ${id}`,
  status: 'backlog',
  wanted: false,
  finished_at: null,
  rating: null,
  cover_url: null,
  ...fields,
})

afterEach(() => {
  snapshots.items = null
  snapshots.next = null
  snapshots.meta = null
  snapshots.comics = null
})

const read = (n, fields) => ({
  kind: 'issues',
  item_id: 'c1',
  item_slug: null,
  title: 'Lantern Ward',
  numbers: [n],
  volume_slug: null,
  label: null,
  cover_url: null,
  read_on: `2026-12-${String(n).padStart(2, '0')}`,
  ...fields,
})

const pick = (fields) => ({
  item_id: 'c1',
  item_slug: null,
  type: 'comic',
  title: 'Lantern Ward',
  cover_url: null,
  progress: { read: 2, of: 6 },
  ...fields,
})

const playingGame = () => item('1', { title: 'Hades II', status: 'active' })

describe('Now', () => {
  function renderPage() {
    return render(
      <MemoryRouter>
        <Now />
      </MemoryRouter>,
    )
  }

  it('says when the snapshot was fetched and that it covers games only', async () => {
    snapshots.items = [item('1', { title: 'Hades II', status: 'active' })]
    snapshots.meta = { fetched_at: '2026-11-15T00:17:00.000Z' }
    renderPage()

    expect(await screen.findByText('As of Nov 15, 2026.')).toBeInTheDocument()
    expect(screen.getByText(/covers games only/)).toBeInTheDocument()
  })

  it('lists paused games under their own heading, dated by the pause', async () => {
    snapshots.items = [
      item('1', { title: 'Hades II', status: 'active' }),
      item('2', {
        title: 'Elden Ring',
        status: 'paused',
        paused_on: '2026-08-03',
      }),
    ]
    renderPage()

    const heading = await screen.findByRole('heading', { name: 'Paused' })
    expect(heading.nextSibling).toHaveTextContent('Elden Ring · since Aug 2026')
    // Playing is active only.
    expect(
      screen.getByRole('heading', { name: 'Playing' }).parentElement,
    ).not.toHaveTextContent('Elden Ring')
  })

  it('tags a replayed finish again, saying which time', async () => {
    snapshots.items = [
      item('3', {
        title: 'Pikmin 4',
        status: 'finished',
        finished_at: '2026-09-30',
        times_completed: 2,
      }),
    ]
    renderPage()

    const heading = await screen.findByRole('heading', {
      name: 'Recently finished',
    })
    expect(heading.nextSibling).toHaveTextContent(
      'Pikmin 4 again · Sep 30, 2026 · second time',
    )
  })

  it('shows playing, up next and finished from the snapshots', async () => {
    snapshots.items = [
      item('1', { title: 'Hades II', status: 'active' }),
      item('3', {
        title: 'Pikmin 4',
        status: 'finished',
        finished_at: '2026-09-30',
        rating: 9,
      }),
    ]
    snapshots.next = {
      tonight: {
        up_next: { item_id: '8', title: 'Metroid Prime 4', platform: null },
      },
    }
    renderPage()

    expect(
      await screen.findByRole('heading', { name: 'Playing' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Hades II/ })).toHaveAttribute(
      'href',
      '/shelf/1/',
    )
    expect(
      screen.getByRole('link', { name: 'Metroid Prime 4' }),
    ).toHaveAttribute('href', '/shelf/8/')
    expect(screen.getByText(/Sep 30, 2026/)).toBeInTheDocument()
    expect(screen.getByRole('img', { name: '9 out of 10' })).toHaveTextContent(
      '★9',
    )
    expect(
      screen.getByRole('link', { name: 'RSS feed of finished games' }),
    ).toHaveAttribute('href', '/shelf/feed.xml')
  })

  it('draws a lone playing game as a card, several as posters (#652)', async () => {
    snapshots.items = [
      item('1', { title: 'Lies of P: Complete Edition', status: 'active' }),
    ]
    const { unmount } = renderPage()
    await screen.findByRole('heading', { name: 'Playing' })
    expect(document.querySelector('.poster-card')).toBeNull()
    expect(
      screen.getByRole('link', { name: 'Lies of P: Complete Edition' }),
    ).toHaveAttribute('href', '/shelf/1/')
    unmount()

    snapshots.items = [
      item('1', { title: 'Hades II', status: 'active' }),
      item('2', { title: 'Pikmin 4', status: 'active' }),
    ]
    renderPage()
    await screen.findByRole('heading', { name: 'Playing' })
    expect(document.querySelectorAll('.poster-card')).toHaveLength(2)
  })

  it('falls back to the first Tonight pick when nothing is pinned', async () => {
    snapshots.items = [item('1', { title: 'Hades II', status: 'active' })]
    snapshots.next = {
      tonight: {
        up_next: null,
        picks: [
          { item_id: '9', title: 'Dredge', platform: 'Switch' },
          { item_id: '10', title: 'Pikmin 4', platform: null },
        ],
      },
    }
    renderPage()

    const heading = await screen.findByRole('heading', { name: 'Tonight' })
    expect(screen.queryByRole('heading', { name: 'Up next' })).toBeNull()
    expect(heading.nextSibling).toHaveTextContent('Dredge · Switch')
    expect(screen.getByRole('link', { name: 'Dredge' })).toHaveAttribute(
      'href',
      '/shelf/9/',
    )
    expect(screen.queryByText('Pikmin 4')).not.toBeInTheDocument()
  })

  it('keeps a pinned up_next as Up next, ahead of the first pick', async () => {
    snapshots.items = [item('1', { title: 'Hades II', status: 'active' })]
    snapshots.next = {
      tonight: {
        up_next: { item_id: '8', title: 'Metroid Prime 4', platform: null },
        picks: [{ item_id: '9', title: 'Dredge', platform: 'Switch' }],
      },
    }
    renderPage()

    const heading = await screen.findByRole('heading', { name: 'Up next' })
    expect(heading.nextSibling).toHaveTextContent('Metroid Prime 4')
    expect(screen.queryByRole('heading', { name: 'Tonight' })).toBeNull()
    expect(screen.queryByText('Dredge')).toBeNull()
  })

  it('points to My Shelf when the build has no snapshot', async () => {
    renderPage()
    expect(await screen.findByText(/Nothing here yet/)).toBeInTheDocument()
  })

  const heading = (level, name) =>
    screen.queryByRole('heading', { level, name })
  const loaded = () =>
    vi.waitFor(() => expect(screen.queryByText('Loading…')).toBeNull())
  const intro = () => document.querySelector('.now .prose').textContent

  it('draws Games alone, with its lists as subsections', async () => {
    snapshots.items = [playingGame()]
    snapshots.comics = { series: [], reads: [], undated_issues_read: 4 }
    renderPage()
    await loaded()

    expect(heading(2, 'Games')).toBeInTheDocument()
    expect(heading(3, 'Playing')).toBeInTheDocument()
    expect(heading(2, 'Comics')).toBeNull()
    expect(intro()).toContain('and it covers games only.')
    // The undated line never draws the section by itself.
    expect(screen.queryByText(/before I started saving dates/)).toBeNull()
  })

  it('draws both sections, and says it covers both', async () => {
    snapshots.items = [playingGame()]
    snapshots.comics = { series: [], reads: [read(3)] }
    renderPage()
    expect(intro()).toContain('and it covers games and comics.')
    await loaded()

    expect(heading(2, 'Games')).toBeInTheDocument()
    expect(heading(2, 'Comics')).toBeInTheDocument()
    expect(heading(3, 'Recently read')).toBeInTheDocument()
    expect(heading(3, 'Read next')).toBeNull()
    expect(intro()).toContain('and it covers games and comics.')
    expect(
      screen.getByRole('link', { name: 'Lantern Ward #3' }),
    ).toHaveAttribute('href', '/shelf/c1/3/')
    expect(
      screen.getByRole('link', { name: 'Lantern Ward #3' }).parentElement,
    ).toHaveTextContent('Lantern Ward #3 · Dec 3, 2026')
  })

  it('draws Comics alone, with the pick as Read next', async () => {
    snapshots.items = []
    snapshots.next = { tonight: { read_next: [pick()] } }
    renderPage()
    await loaded()

    expect(heading(2, 'Games')).toBeNull()
    expect(heading(2, 'Comics')).toBeInTheDocument()
    expect(heading(3, 'Read next')).toBeInTheDocument()
    expect(heading(3, 'Recently read')).toBeNull()
    expect(intro()).toContain('and it covers comics.')
    expect(screen.queryByText(/Nothing here yet/)).toBeNull()
    expect(screen.getByRole('link', { name: 'Lantern Ward' })).toHaveAttribute(
      'href',
      '/shelf/c1/',
    )
  })

  it('says nothing is here when neither section has anything', async () => {
    snapshots.items = []
    snapshots.next = { tonight: { read_next: [] } }
    snapshots.comics = { series: [], reads: [], undated_issues_read: 2 }
    renderPage()
    await loaded()

    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0)
    expect(screen.getByText(/Nothing here yet/)).toHaveTextContent(
      'Nothing here yet. The full list is on My Shelf.',
    )
    expect(intro()).toContain('and it covers games and comics.')
  })

  it('draws from a comics snapshot written before reads existed', async () => {
    snapshots.items = [playingGame()]
    snapshots.comics = { series: [] }
    renderPage()
    await loaded()

    expect(heading(2, 'Games')).toBeInTheDocument()
    expect(heading(2, 'Comics')).toBeNull()
  })

  it('lists the four newest reads', async () => {
    snapshots.comics = { reads: [1, 2, 3, 4, 5].map((n) => read(n)) }
    renderPage()
    await loaded()

    const list = screen.getByRole('heading', {
      name: 'Recently read',
    }).nextSibling
    expect(list.querySelectorAll('li')).toHaveLength(4)
    expect(list).toHaveTextContent('Lantern Ward #5')
    expect(list).not.toHaveTextContent('Lantern Ward #1 ')
  })

  it.each([
    [
      'the series row',
      [{ item_id: 'c1', read_next: 4, read: 3, owned: 8 }],
      'Issue #4 · 3 of 8 read',
    ],
    ['the pick alone', [], '2 of 6 read'],
    [
      'a row with no next issue',
      [{ item_id: 'c1', read_next: null, read: 8, owned: 8 }],
      '8 of 8 read',
    ],
  ])('words Read next from %s', async (_, series, meta) => {
    snapshots.next = { tonight: { read_next: [pick()] } }
    snapshots.comics = { series }
    renderPage()
    await loaded()

    expect(
      screen.getByRole('link', { name: 'Lantern Ward' }).nextSibling,
    ).toHaveTextContent(new RegExp(`^${meta}$`))
  })

  it.each([
    ['the series row', [{ item_id: 'c1', read: 0, owned: 0 }], undefined],
    ['the pick alone', [], { read: 0, of: 0 }],
  ])('never says 0 of 0 read, from %s', async (_, series, progress) => {
    snapshots.next = { tonight: { read_next: [pick({ progress })] } }
    snapshots.comics = { series }
    renderPage()
    await loaded()

    expect(screen.queryByText(/0 of 0/)).toBeNull()
  })

  it('wraps a long unbroken title anywhere on the page', async () => {
    snapshots.items = [playingGame()]
    const { container } = renderPage()
    await loaded()

    expect(container.querySelector('section.now')).toHaveClass(
      '[overflow-wrap:anywhere]',
    )
  })

  it('leaves the Read next meta out when nothing is known', async () => {
    snapshots.next = { tonight: { read_next: [pick({ progress: null })] } }
    renderPage()
    await loaded()

    expect(
      screen.getByRole('link', { name: 'Lantern Ward' }).nextSibling,
    ).toBeNull()
  })

  it.each([
    [1, '1 issue I read before I started saving dates isn’t listed.'],
    [7, '7 issues I read before I started saving dates aren’t listed.'],
  ])('says %i undated issues are not listed', async (count, line) => {
    snapshots.comics = { reads: [read(3)], undated_issues_read: count }
    renderPage()

    expect(await screen.findByText(line)).toBeInTheDocument()
  })

  it('gives every list link a 44px tap target on phones', async () => {
    snapshots.items = [
      item('1', { title: 'Elden Ring', status: 'paused' }),
      item('2', {
        title: 'Pikmin 4',
        status: 'finished',
        finished_at: '2026-09-30',
      }),
    ]
    snapshots.comics = { reads: [read(3)] }
    renderPage()
    await loaded()

    for (const name of ['Elden Ring', 'Pikmin 4', 'Lantern Ward #3']) {
      const link = screen.getByRole('link', { name })
      expect(link).toHaveClass(...PHONE_LINK.split(' '))
      expect(link.closest('li')).toHaveClass('[@media(max-width:700px)]:py-1')
    }
  })
})
