import '@testing-library/jest-dom'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import FactsRail from './FactsRail.jsx'

const FULL = {
  release: { label: 'Released', value: 'Sep 30, 1998' },
  studio: 'DMA Design',
  copy: { label: 'My copy', value: 'Nintendo 64 · Full game on cartridge' },
  chipGroups: [
    ['platforms', 'Platforms', [['p-n64', 'Nintendo 64', false]]],
    ['play_style', 'Play style', [['ps-shooter', 'Shooter', false]]],
  ],
  community: { score: 71.2, votes: 40 },
  timeToBeat: [['Main story', '≈ 14 h']],
  played: { finished: 'Finished once', line: 'Oct 12, 2026 → Nov 2, 2026' },
}

function rows() {
  return [...document.querySelectorAll('.item-facts > div')].map((row) => [
    row.querySelector('dt').textContent,
    row.querySelector('dd').textContent,
  ])
}

describe('FactsRail', () => {
  it('lists the facts in order, with IGDB named on the community score and time to beat', () => {
    render(
      <MemoryRouter>
        <FactsRail {...FULL} />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Facts' })).toBeInTheDocument()
    expect(rows()).toEqual([
      ['Released', 'Sep 30, 1998'],
      ['Studio', 'DMA Design'],
      ['My copy', 'Nintendo 64 · Full game on cartridge'],
      ['Platforms', 'Nintendo 64'],
      ['Play style', 'Shooter'],
      ['Community', '71 / 100 (IGDB)40 votes'],
      ['Time to beat', 'Main story≈ 14 hIGDB’s estimate'],
      ['Played', 'Finished onceOct 12, 2026 → Nov 2, 2026'],
    ])
  })

  it('names an upcoming release Coming', () => {
    render(<FactsRail release={{ label: 'Coming', value: 'Dec 10, 2026' }} />)
    expect(rows()).toEqual([['Coming', 'Dec 10, 2026']])
  })

  it('leaves out a row with nothing to say', () => {
    render(<FactsRail studio="DMA Design" />)
    expect(rows()).toEqual([['Studio', 'DMA Design']])
  })

  it('draws chips as plain text, not links, and mutes the platforms that are not mine', () => {
    render(
      <FactsRail
        chipGroups={[
          [
            'platforms',
            'Platforms',
            [
              ['a', 'PC', true],
              ['b', 'Switch', false],
            ],
          ],
        ]}
      />,
    )
    expect(screen.queryByRole('link')).toBeNull()
    const chips = within(document.querySelector('.item-chips')).getAllByRole(
      'listitem',
    )
    expect(
      chips.map((chip) => chip.classList.contains('item-chip-muted')),
    ).toEqual([true, false])
  })

  it('links a chip that has a path and leaves the rest as text', () => {
    render(
      <MemoryRouter>
        <FactsRail
          chipGroups={[
            [
              'play_style',
              'Play style',
              [
                ['a', 'Shooter', false, '/shelf/games?tag=play_style/shooter'],
                ['b', 'Open world', false, null],
              ],
            ],
          ]}
        />
      </MemoryRouter>,
    )
    const link = screen.getByRole('link', { name: 'Shooter' })
    expect(link).toHaveAttribute('href', '/shelf/games?tag=play_style/shooter')
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.getByText('Open world').closest('a')).toBeNull()
  })

  it('takes no margin, so the grid alone spaces it from About', () => {
    render(<FactsRail studio="DMA Design" />)
    expect(
      screen.getByRole('heading', { name: 'Facts' }).closest('section'),
    ).toHaveClass('m-0')
  })
})
