import '@testing-library/jest-dom'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import Projects from './Projects.jsx'

vi.mock('../lib/snapshot.js', () => ({
  readSnapshot: vi.fn(async () => [
    {
      id: '1',
      type: 'game',
      title: 'Hades',
      cover_url: 'https://images.igdb.com/hades.jpg',
      favorite: true,
      rating: 10,
    },
  ]),
}))

vi.mock('../content/projects.js', () => ({
  projects: [
    {
      name: 'My Shelf',
      tagline: 'A tracker for a physical game collection',
      description: 'A tracker.',
      line: 'I built this.',
      highlights: ['Photo import.', 'Play next.'],
      links: [
        { to: '/shelf', label: 'Open My Shelf' },
        {
          href: 'https://github.com/joeyh92989/joey-haas.dev',
          label: 'Source',
        },
      ],
      closet: {
        text: 'What the closet is.',
        to: '/shelf/closet',
        label: 'Try the closet',
      },
      tech: ['React'],
      to: '/shelf',
      url: null,
      strip: 'favourites',
      hero: {
        slug: 'my-shelf',
        alt: 'The Games page.',
        width: 1200,
        height: 560,
        captured: '2026-11-15',
        note: 'the shelf has today’s figures.',
      },
    },
    {
      name: 'This site',
      differently: 'A line Joey wrote.',
      description: 'This site.',
      tech: ['Vite'],
      url: 'https://github.com/joeyh92989/joey-haas.dev',
    },
  ],
}))

function renderProjects() {
  return render(
    <MemoryRouter>
      <Projects />
    </MemoryRouter>,
  )
}

describe('Projects', () => {
  it('draws a hero in both themes only where set, with its size and alt', () => {
    const { container } = renderProjects()
    const cards = container.querySelectorAll('.project-card')
    const images = cards[0].querySelectorAll('img.project-hero__img')
    expect(images).toHaveLength(2)
    expect(images[0]).toHaveAttribute('src', '/projects/my-shelf-dark.webp')
    expect(images[1]).toHaveAttribute('src', '/projects/my-shelf-light.webp')
    for (const image of images) {
      expect(image).toHaveAttribute('alt', 'The Games page.')
      expect(image).toHaveAttribute('width', '1200')
      expect(image).toHaveAttribute('height', '560')
      expect(image).toHaveAttribute('loading', 'lazy')
    }
    expect(cards[1].querySelector('.project-hero')).toBeNull()
  })

  it('dates a hero screenshot, since its figures are that day’s', () => {
    const { container } = renderProjects()
    expect(container.querySelector('.project-hero__caption')).toHaveTextContent(
      'Screenshot from Nov 15, 2026',
    )
  })

  it('ends the caption with the card’s own note, not a shared one', () => {
    const { container } = renderProjects()
    const caption = container.querySelector('.project-hero__caption')
    expect(caption).toHaveTextContent(
      'Screenshot from Nov 15, 2026; the shelf has today’s figures.',
    )
  })

  it('sizes the title links for a phone', () => {
    renderProjects()
    expect(screen.getByRole('link', { name: 'My Shelf' })).toHaveClass(
      'tap-phone',
      '[@media(max-width:700px)]:inline-flex',
    )
  })

  it('shows the differently line only when it is set', () => {
    const { container } = renderProjects()
    const cards = container.querySelectorAll('.project-card')
    expect(cards[0].querySelector('.project-differently')).toBeNull()
    expect(cards[1].querySelector('.project-differently')).toHaveTextContent(
      'A line Joey wrote.',
    )
  })

  it('gives a card with a strip its favourite covers', async () => {
    const { container } = renderProjects()
    const cards = container.querySelectorAll('.project-card')
    await waitFor(() =>
      expect(cards[0].querySelectorAll('.cover-strip img')).toHaveLength(1),
    )
    expect(cards[1].querySelector('.cover-strip')).toBeNull()
  })

  it('renders a tagline, line and highlights only where set', () => {
    const { container } = renderProjects()
    const cards = container.querySelectorAll('.project-card')
    expect(cards[0].querySelector('.project-tagline')).toHaveTextContent(
      'A tracker for a physical game collection',
    )
    expect(cards[0].querySelectorAll('.project-highlights li')).toHaveLength(2)
    expect(cards[1].querySelector('.project-tagline')).toBeNull()
    expect(cards[1].querySelector('.project-highlights')).toBeNull()
    expect(cards[0].querySelector('.project-line')).toHaveTextContent(
      'I built this.',
    )
    expect(cards[1].querySelector('.project-line')).toBeNull()
  })

  it('links in-site with the router and away with an anchor', () => {
    const { container } = renderProjects()
    expect(screen.getByRole('link', { name: /Open My Shelf/ })).toHaveAttribute(
      'href',
      '/shelf',
    )
    // The decorative arrow stays out of the accessible name.
    expect(
      screen.getByRole('link', { name: 'Open My Shelf' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Source/ })).toHaveAttribute(
      'href',
      'https://github.com/joeyh92989/joey-haas.dev',
    )
    const cards = container.querySelectorAll('.project-card')
    expect(cards[1].querySelector('.project-links')).toBeNull()
  })

  it('puts the closet line under the link row, only where set', () => {
    const { container } = renderProjects()
    const cards = container.querySelectorAll('.project-card')
    const closet = cards[0].querySelector('.project-closet')
    expect(cards[0].querySelector('.project-links').nextElementSibling).toBe(
      closet,
    )
    expect(closet.querySelector('p')).toHaveTextContent('What the closet is.')
    expect(closet.querySelector('p').className.split(' ')).toContain(
      'max-w-[min(45rem,68ch)]',
    )
    // The exact name shows the arrow is hidden from it.
    const link = screen.getByRole('link', { name: 'Try the closet' })
    expect(link).toHaveAttribute('href', '/shelf/closet')
    expect(link).toHaveTextContent('→')
    expect(link).toHaveClass(
      '[@media(max-width:700px)]:inline-flex',
      '[@media(max-width:700px)]:min-h-11',
    )
    expect(cards[1].querySelector('.project-closet')).toBeNull()
  })

  it('still links each title', () => {
    renderProjects()
    expect(screen.getByRole('link', { name: 'My Shelf' })).toHaveAttribute(
      'href',
      '/shelf',
    )
    expect(screen.getByRole('link', { name: 'This site' })).toHaveAttribute(
      'href',
      'https://github.com/joeyh92989/joey-haas.dev',
    )
  })

  // #644: prose on a 75rem page is held to the reading measure.
  it('caps card prose at the reading measure', () => {
    render(
      <MemoryRouter>
        <Projects />
      </MemoryRouter>,
    )
    const MEASURE = 'max-w-[min(45rem,68ch)]'
    for (const node of [
      screen.getByText('A tracker.'),
      screen.getByText('Photo import.').closest('ul'),
      screen.getByText('I built this.'),
    ]) {
      expect(node.className.split(' ')).toContain(MEASURE)
    }
  })
})
