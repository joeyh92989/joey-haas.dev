import '@testing-library/jest-dom'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import { readSnapshot } from '../lib/snapshot.js'
import TasteMatch from './TasteMatch.jsx'

vi.mock('../lib/snapshot.js', async (importOriginal) => ({
  ...(await importOriginal()),
  readSnapshot: vi.fn(),
}))

const game = (slug, title, tags, extra = {}) => ({
  id: `00000000-0000-4000-8000-${slug.padStart(12, '0')}`,
  slug,
  type: 'game',
  title,
  year: 2020,
  platform: 'Fixture Console',
  rating: 7,
  wanted: false,
  cover_url: null,
  tags: tags.map((t) => {
    const [group, tag] = t.split('/')
    return { group, tag }
  }),
  ...extra,
})

const ITEMS = [
  // Close picks: they share Play style and Setting.
  game('aa', 'Aurora Quest', [
    'play_style/rpg',
    'setting/fantasy',
    'tone/drama',
  ]),
  game('bb', 'Brass Keep', [
    'play_style/rpg',
    'setting/fantasy',
    'tone/comedy',
  ]),
  game('cc', 'Cinder Vale', ['play_style/rpg', 'setting/fantasy']),
  // Eclectic picks: they share almost nothing.
  game('dd', 'Dune Drift', ['play_style/puzzle', 'setting/sci-fi']),
  game('ee', 'Echo Run', ['play_style/racing', 'setting/sci-fi']),
  game('ff', 'Fog Hunter', ['play_style/shooter', 'setting/horror']),
  // No tags at all.
  game('gg', 'Grey Box', []),
  // Candidates for the three matches.
  game('m1', 'Match One', ['play_style/rpg', 'setting/fantasy'], {
    rating: 9,
  }),
  game('m2', 'Match Two', ['play_style/rpg'], { rating: 8 }),
  game('m3', 'Match Three', ['setting/fantasy'], { rating: 7 }),
  game('m4', 'Match Four', ['play_style/rpg', 'tone/comedy'], { rating: 6 }),
  // Never offered: a want, and a comic.
  game('ww', 'Wanted Game', ['play_style/rpg'], { wanted: true }),
  { ...game('cx', 'A Comic', []), type: 'comic' },
]

function Where() {
  const { pathname, search } = useLocation()
  return <p data-testid="where">{`${pathname}${search}`}</p>
}

function renderAt(path = '/shelf/taste', items = ITEMS) {
  vi.mocked(readSnapshot).mockResolvedValue(items)
  const user = userEvent.setup()
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="shelf/taste"
          element={
            <>
              <TasteMatch />
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
  return { user, ...view }
}

const where = () => screen.getByTestId('where').textContent
const ready = () => screen.findByRole('heading', { name: /^Your picks/ })
const picksList = () =>
  screen.getByRole('heading', { name: /^Your picks/ }).parentElement

afterEach(() => vi.mocked(readSnapshot).mockReset())

describe('TasteMatch page', () => {
  it('names the page, reads only the items snapshot and calls no API', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    renderAt()
    await ready()
    expect(document.title).toBe('Taste Match · My Shelf')
    expect(
      screen.getByRole('heading', { level: 1, name: 'Taste Match' }),
    ).toBeInTheDocument()
    expect(readSnapshot).toHaveBeenCalledWith('items')
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })

  it('waits for the snapshot, and says so when there is none', async () => {
    vi.mocked(readSnapshot).mockReturnValue(new Promise(() => {}))
    const { unmount } = render(
      <MemoryRouter initialEntries={['/shelf/taste']}>
        <TasteMatch />
      </MemoryRouter>,
    )
    expect(screen.getByText('Loading the shelf…')).toBeInTheDocument()
    unmount()
    renderAt('/shelf/taste', null)
    expect(await screen.findByText(/shelf is not available/)).toBeVisible()
    expect(screen.queryByRole('heading', { name: /^Your picks/ })).toBeNull()
  })

  it('announces a missing snapshot as an alert (#927)', async () => {
    renderAt('/shelf/taste', null)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /shelf is not available/,
    )
  })

  describe('empty', () => {
    it('invites three to five picks and shows nothing to compare', async () => {
      renderAt()
      await ready()
      expect(
        screen.getByText('Pick 3 to 5 games to see a score.'),
      ).toBeVisible()
      expect(screen.getByText('0 of 5')).toBeVisible()
      expect(screen.getByText('Nothing to compare yet.')).toBeVisible()
      expect(screen.queryByRole('table')).toBeNull()
      expect(
        screen.queryByRole('button', { name: 'Copy link to these picks' }),
      ).toBeNull()
    })

    it('finds a game by title or tag and leaves out wants and comics', async () => {
      const { user } = renderAt()
      await ready()
      const field = screen.getByLabelText('Add a game from my shelf')
      await user.type(field, 'wanted')
      expect(
        screen.getByText('No game on the shelf matches that.'),
      ).toBeVisible()
      await user.clear(field)
      await user.type(field, 'puzzle')
      const results = screen.getByRole('list', { name: 'Games to add' })
      expect(
        within(results)
          .getAllByRole('button')
          .map((b) => b.getAttribute('aria-label')),
      ).toEqual(['Add Dune Drift'])
      await user.clear(field)
      await user.type(field, 'comic')
      expect(screen.queryByRole('button', { name: 'Add A Comic' })).toBeNull()
    })

    it('browses every owned game', async () => {
      const { user } = renderAt()
      await ready()
      await user.click(
        screen.getByRole('button', { name: 'Browse all 11 games' }),
      )
      const results = screen.getByRole('list', { name: 'Games to add' })
      expect(within(results).getAllByRole('button')).toHaveLength(11)
      expect(
        screen.getByRole('button', { name: 'Hide the full list' }),
      ).toHaveAttribute('aria-expanded', 'true')
    })

    it('caps a typed search and says how many there are', async () => {
      const { user } = renderAt()
      await ready()
      await user.type(screen.getByLabelText('Add a game from my shelf'), 'o')
      expect(screen.getByText(/^Showing 6 of /)).toBeVisible()
    })

    it('adds and removes picks, keeping them in the URL', async () => {
      const { user } = renderAt()
      await ready()
      await user.type(
        screen.getByLabelText('Add a game from my shelf'),
        'aurora',
      )
      await user.click(screen.getByRole('button', { name: 'Add Aurora Quest' }))
      expect(where()).toBe('/shelf/taste?picks=aa')
      expect(
        screen.getByText('1 picked. Pick 2 more to see a score.'),
      ).toBeVisible()
      // The row used is gone; the keyboard is back in the field.
      expect(screen.getByLabelText('Add a game from my shelf')).toHaveFocus()
      await user.click(
        screen.getByRole('button', { name: 'Remove Aurora Quest' }),
      )
      expect(where()).toBe('/shelf/taste')
    })
  })

  describe('one or two picks', () => {
    it('shows what is compared, with no score yet', async () => {
      renderAt('/shelf/taste?picks=aa,bb')
      await ready()
      expect(
        screen.getByText('2 picked. Pick 1 more to see a score.'),
      ).toBeVisible()
      expect(screen.getByText('Add 1 more game to get a score.')).toBeVisible()
      expect(screen.queryByText(/% overlap/)).toBeNull()
      const table = screen.getByRole('table', {
        name: 'Which of your picks carries each tag',
      })
      expect(
        within(table).getByRole('columnheader', { name: 'Aurora Quest' }),
      ).toBeInTheDocument()
      expect(screen.queryByText('Three more from my shelf')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Clear picks' })).toBeNull()
    })

    it('asks for two more with a single pick', async () => {
      renderAt('/shelf/taste?picks=aa')
      await ready()
      expect(screen.getByText('Add 2 more games to get a score.')).toBeVisible()
      // One pick has no row every pick shares, so nothing is highlighted.
      expect(screen.getByRole('table').querySelector('[data-all]')).toBeNull()
    })
  })

  describe('result', () => {
    const path = '/shelf/taste?picks=aa,bb,cc'

    it('leads with the band and the score in a live region', async () => {
      renderAt(path)
      await ready()
      const headline = screen.getByText(/^Close picks: \d+% overlap$/)
      expect(headline.closest('[role="status"]')).not.toBeNull()
      expect(
        screen.getByText('Your picks have a lot of tags in common.'),
      ).toBeVisible()
    })

    it('draws the grid as a table with each pick as a named column', async () => {
      renderAt(path)
      await ready()
      const table = screen.getByRole('table')
      const heads = within(table).getAllByRole('columnheader')
      expect(heads).toHaveLength(5)
      expect(heads[1]).toHaveAccessibleName('Aurora Quest')
      expect(heads[2]).toHaveAccessibleName('Brass Keep')
      expect(heads[3]).toHaveAccessibleName('Cinder Vale')
      expect(heads[4]).toHaveAccessibleName('Picks with the tag')
      const group = within(table).getByRole('rowheader', {
        name: /^Play style/,
      })
      expect(group).toHaveTextContent('counts 1.0')
      expect(
        within(table).getByRole('rowheader', { name: /^Setting/ }),
      ).toHaveTextContent('counts 0.7')
      expect(
        within(table).getByRole('rowheader', { name: /^Tone/ }),
      ).toHaveTextContent('counts 0.5')
      const rpg = within(table).getByRole('row', { name: /^RPG/ })
      expect(rpg).toHaveTextContent('All 3')
      expect(rpg).toHaveAttribute('data-all', 'true')
      const comedy = within(table).getByRole('row', { name: /^Comedy/ })
      expect(comedy).toHaveTextContent('1 of 3')
      expect(comedy).not.toHaveAttribute('data-all')
      // A square is also read as a word.
      expect(within(comedy).getAllByText('Yes')).toHaveLength(1)
      expect(within(comedy).getAllByText('No')).toHaveLength(2)
      expect(
        screen.getByText(/A highlighted row is a tag every pick has\./),
      ).toBeVisible()
    })

    it('lists three more games, linked, each with the tags it shares', async () => {
      renderAt(path)
      await ready()
      expect(
        screen.getByRole('heading', { name: 'Three more from my shelf' }),
      ).toBeVisible()
      const found = screen
        .getAllByRole('listitem')
        .filter((li) => li.className.includes('grid-cols-[3rem'))
      expect(found).toHaveLength(3)
      const first = within(found[0])
      expect(first.getByRole('link', { name: 'Match One' })).toHaveAttribute(
        'href',
        '/shelf/m1/',
      )
      expect(first.getByText('Shares')).toBeVisible()
      expect(first.getByText('RPG')).toBeVisible()
      expect(first.getByText('Fantasy')).toBeVisible()
      expect(first.getByRole('img', { name: '9 out of 10' })).toBeVisible()
      // Picks, wants and comics never come back as matches.
      for (const name of ['Wanted Game', 'A Comic', 'Aurora Quest']) {
        expect(
          screen.queryByRole('link', { name: new RegExp(name) }),
        ).toBeNull()
      }
    })

    it('puts the picks back to five at most and hides the field then', async () => {
      const five = '/shelf/taste?picks=aa,bb,cc,dd,ee'
      renderAt(five)
      await ready()
      expect(
        screen.getByText('5 picked. That’s the most: remove one to swap.'),
      ).toBeVisible()
      expect(
        screen.getByLabelText('Add a game from my shelf'),
      ).not.toBeVisible()
      expect(screen.getByText('5 of 5')).toBeVisible()
    })

    it('clears the picks', async () => {
      const { user } = renderAt(path)
      await ready()
      await user.click(screen.getByRole('button', { name: 'Clear picks' }))
      expect(where()).toBe('/shelf/taste')
      expect(screen.getByText('Nothing to compare yet.')).toBeVisible()
    })

    it('keeps the keyboard in the list when a pick is removed', async () => {
      const { user } = renderAt(path)
      await ready()
      await user.click(
        screen.getByRole('button', { name: 'Remove Brass Keep' }),
      )
      expect(where()).toBe('/shelf/taste?picks=aa,cc')
      expect(
        screen.getByRole('button', { name: 'Remove Cinder Vale' }),
      ).toHaveFocus()
    })

    it('copies the link to the picks', async () => {
      const { user } = renderAt(path)
      await ready()
      await user.click(
        screen.getByRole('button', { name: 'Copy link to these picks' }),
      )
      expect(await screen.findByText('Link copied.')).toBeVisible()
      expect(await navigator.clipboard.readText()).toMatch(
        /\/shelf\/taste\?picks=aa,bb,cc$/,
      )
    })

    it('shows the link in a field when copying fails, and opens no dialog', async () => {
      const { user } = renderAt(path)
      await ready()
      const dialogs = [vi.spyOn(window, 'alert'), vi.spyOn(window, 'confirm')]
      vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(
        new Error('denied'),
      )
      await user.click(
        screen.getByRole('button', { name: 'Copy link to these picks' }),
      )
      const field = await screen.findByLabelText('Copy this link')
      expect(field.value).toMatch(/\/shelf\/taste\?picks=aa,bb,cc$/)
      expect(field).toHaveAttribute('readonly')
      expect(screen.queryByText('Link copied.')).toBeNull()
      for (const spy of dialogs) expect(spy).not.toHaveBeenCalled()
    })

    it('shows the link in a field when there is no Clipboard API', async () => {
      const { user } = renderAt(path)
      await ready()
      Object.defineProperty(navigator, 'clipboard', {
        value: undefined,
        configurable: true,
      })
      await user.click(
        screen.getByRole('button', { name: 'Copy link to these picks' }),
      )
      expect(await screen.findByLabelText('Copy this link')).toBeVisible()
    })
  })

  describe('low score', () => {
    it('says eclectic, and words a zero as sharing nothing', async () => {
      renderAt('/shelf/taste?picks=dd,ee,ff')
      await ready()
      expect(screen.getByText(/^Eclectic picks: \d% overlap$/)).toBeVisible()
      expect(
        screen.getByText(
          'Your picks share few tags, so they cover a lot of the shelf.',
        ),
      ).toBeVisible()
    })

    it('does not overclaim for picks with nothing in common', async () => {
      renderAt('/shelf/taste?picks=ff,ee,gg')
      await ready()
      expect(screen.getByText('Eclectic picks: 0% overlap')).toBeVisible()
      expect(
        screen.getByText(
          'Your picks share no tags, so they cover a lot of the shelf.',
        ),
      ).toBeVisible()
    })
  })

  describe('a result with few matches', () => {
    it('says "More from my shelf" when fewer than three games match', async () => {
      const few = ITEMS.map((i) =>
        i.slug.startsWith('m') ? { ...i, rating: null } : i,
      ).map((i) => (i.slug === 'm1' ? { ...i, rating: 9 } : i))
      renderAt('/shelf/taste?picks=aa,bb,cc', few)
      await ready()
      expect(
        screen.getByRole('heading', { name: 'More from my shelf' }),
      ).toBeVisible()
      expect(screen.queryByText('Three more from my shelf')).toBeNull()
      expect(screen.getByRole('link', { name: 'Match One' })).toBeVisible()
    })
  })

  it('keeps one status region mounted as picks come and go', async () => {
    const { user } = renderAt()
    await ready()
    const region = screen
      .getByText('Nothing to compare yet.')
      .closest('[role="status"]')
    await user.click(
      screen.getByRole('button', { name: 'Browse all 11 games' }),
    )
    for (const title of ['Aurora Quest', 'Brass Keep', 'Cinder Vale']) {
      await user.click(screen.getByRole('button', { name: `Add ${title}` }))
    }
    expect(region).toBeInTheDocument()
    expect(region).toHaveTextContent(/overlap/)
    const copyStatus = screen
      .getByRole('button', {
        name: 'Copy link to these picks',
      })
      .parentElement.querySelector('[role="status"]')
    await user.click(
      screen.getByRole('button', { name: 'Copy link to these picks' }),
    )
    expect(await screen.findByText('Link copied.')).toBe(copyStatus)
  })

  it('reads a link that names a game by its id', async () => {
    renderAt('/shelf/taste?picks=00000000-0000-4000-8000-0000000000aa,bb')
    await ready()
    expect(screen.getByText('2 of 5')).toBeVisible()
    expect(screen.queryByText(/aren’t on the shelf/)).toBeNull()
  })

  describe('a shared link', () => {
    it('says the picks come from the link and offers a fresh start', async () => {
      const { user } = renderAt('/shelf/taste?picks=aa,bb,cc')
      await ready()
      expect(
        screen.getByText('Showing the picks from this link.'),
      ).toBeVisible()
      await user.click(
        screen.getByRole('button', { name: 'Start with my own picks' }),
      )
      expect(where()).toBe('/shelf/taste')
      expect(screen.queryByText(/from this link/)).toBeNull()
    })

    it('drops games that are not on the shelf and says how many', async () => {
      renderAt('/shelf/taste?picks=aa,gone,bb,ww,cc')
      await ready()
      expect(
        screen.getByText(
          'Showing the picks from this link. 2 games in the link aren’t on the shelf now.',
        ),
      ).toBeVisible()
      expect(screen.getByText('3 of 5')).toBeVisible()
    })

    it('says one dropped game in the singular', async () => {
      renderAt('/shelf/taste?picks=aa,bb,cc,gone')
      await ready()
      expect(
        screen.getByText(/One game in the link isn’t on the shelf now\./),
      ).toBeVisible()
    })

    it('keeps the first five of a longer link and says so', async () => {
      renderAt('/shelf/taste?picks=aa,bb,cc,dd,ee,ff,gg')
      await ready()
      expect(screen.getByText('5 of 5')).toBeVisible()
      expect(screen.getByText(/Only the first 5 are shown\./)).toBeVisible()
      expect(
        screen.queryByRole('button', { name: 'Remove Fog Hunter' }),
      ).toBeNull()
    })

    it('puts the result first when the link brings a full set', async () => {
      renderAt('/shelf/taste?picks=aa,bb,cc')
      await ready()
      const result = screen.getByRole('heading', { name: 'What they share' })
      const picks = screen.getByRole('heading', { name: /^Your picks/ })
      expect(
        result.compareDocumentPosition(picks) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })

    it('still says a link that names only unknown games found none', async () => {
      renderAt('/shelf/taste?picks=nope,zip')
      await ready()
      expect(
        screen.getByText('2 games in the link aren’t on the shelf now.'),
      ).toBeVisible()
      expect(screen.queryByText(/from this link/)).toBeNull()
      expect(screen.getByText('Nothing to compare yet.')).toBeVisible()
    })

    it('goes quiet once the visitor changes a pick', async () => {
      const { user } = renderAt('/shelf/taste?picks=aa,gone,bb,cc')
      await ready()
      await user.click(
        screen.getByRole('button', { name: 'Remove Brass Keep' }),
      )
      expect(screen.queryByText(/from this link/)).toBeNull()
      // The dropped game is gone from the address too.
      expect(where()).toBe('/shelf/taste?picks=aa,cc')
    })
  })

  describe('an untagged game', () => {
    it('can be picked, shows No tags and adds nothing to the grid', async () => {
      renderAt('/shelf/taste?picks=aa,bb,gg')
      await ready()
      expect(within(picksList()).getByText('No tags')).toBeVisible()
      const table = screen.getByRole('table')
      expect(
        within(table).getByRole('columnheader', { name: 'Grey Box' }),
      ).toBeInTheDocument()
      // The tag RPG belongs to two of the three picks; the untagged one has none.
      expect(
        within(table).getByRole('row', { name: /^RPG/ }),
      ).toHaveTextContent('2 of 3')
    })

    it('has nothing to compare when every pick is untagged', async () => {
      const bare = [
        game('u1', 'Bare One', []),
        game('u2', 'Bare Two', []),
        game('u3', 'Bare Three', []),
      ]
      renderAt('/shelf/taste?picks=u1,u2,u3', bare)
      await ready()
      expect(screen.getByText('Eclectic picks: 0% overlap')).toBeVisible()
      expect(screen.queryByRole('table')).toBeNull()
      expect(screen.getByText(/None of your picks has a tag yet/)).toBeVisible()
      expect(
        screen.getByText(
          'No rated game on my shelf shares a tag with these picks.',
        ),
      ).toBeVisible()
    })
  })

  it('explains the score in a disclosure', async () => {
    const { user } = renderAt()
    await ready()
    const summary = screen.getByText('How the score works')
    expect(summary.closest('details')).not.toHaveAttribute('open')
    await user.click(summary)
    expect(
      screen.getByText(/Random picks usually land under 25%/),
    ).toBeVisible()
  })

  it('uses games without a slug by their id', async () => {
    const bare = ITEMS.map((i) => ({ ...i, slug: undefined }))
    renderAt(`/shelf/taste?picks=${bare[0].id}`, bare)
    await ready()
    expect(screen.getByText('1 of 5')).toBeVisible()
  })

  it.each([
    ['empty', '/shelf/taste'],
    ['two picks', '/shelf/taste?picks=aa,bb'],
    ['a result', '/shelf/taste?picks=aa,bb,cc'],
    ['a shared link with a missing game', '/shelf/taste?picks=aa,gone,bb,cc'],
  ])('has no axe violations (%s)', async (_name, path) => {
    const { container } = renderAt(path)
    await ready()
    expect(await axeViolations(container)).toEqual([])
  })
})
