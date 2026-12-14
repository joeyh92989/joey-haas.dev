import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { describe, expect, it } from 'vitest'
import Kitchen from './Kitchen.jsx'
import { axeViolations } from '../lib/axe.test-util.js'
import { recipes } from '../content/kitchen.js'

function Probe() {
  return <p data-testid="search">{useLocation().search}</p>
}

function renderKitchen(url = '/kitchen') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/kitchen" element={<Kitchen />} />
      </Routes>
      <Probe />
    </MemoryRouter>,
  )
}

describe('Kitchen index', () => {
  it('sets the document title and has one h1', () => {
    renderKitchen()
    expect(document.title).toBe('Kitchen · Joey Haas')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('lists every recipe as a card linking to its slash path', () => {
    renderKitchen()
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(3)
    for (const r of recipes) {
      const link = screen.getByRole('link', { name: r.title })
      expect(link).toHaveAttribute('href', `/kitchen/${r.slug}/`)
      expect(link.closest('h2')).not.toBeNull()
    }
    expect(screen.getAllByText(/^Prep \d+ min · Cook \d+ min$/)).toHaveLength(3)
    expect(screen.getByText('Prep 10 min · Cook 30 min')).toBeInTheDocument()
  })

  it('has a labelled Tag row of pressable chips', () => {
    renderKitchen()
    const group = screen.getByRole('group', { name: 'Tag' })
    const chips = within(group).getAllByRole('button')
    expect(chips.length).toBeGreaterThan(1)
    for (const chip of chips)
      expect(chip).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('status')).toHaveTextContent('3 recipes')
  })

  it('filters by a tag, writes ?tag=, and clears on a second press', () => {
    renderKitchen()
    const vegan = screen.getByRole('button', { name: /^Vegan/ })
    fireEvent.click(vegan)
    expect(vegan).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('search')).toHaveTextContent('?tag=vegan')
    expect(screen.getByRole('status')).toHaveTextContent('1 of 3 recipes')
    expect(screen.getAllByRole('link', { name: /./ })).toHaveLength(1)
    fireEvent.click(vegan)
    expect(screen.getByTestId('search')).toBeEmptyDOMElement()
    expect(screen.getByRole('status')).toHaveTextContent('3 recipes')
    expect(screen.getByRole('button', { name: /^Vegan/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('starts filtered from ?tag=', () => {
    renderKitchen('/kitchen?tag=vegan')
    expect(screen.getByRole('status')).toHaveTextContent('1 of 3 recipes')
  })

  it('ignores an unknown ?tag=', () => {
    renderKitchen('/kitchen?tag=nope')
    expect(screen.getByRole('status')).toHaveTextContent('3 recipes')
    for (const chip of within(
      screen.getByRole('group', { name: 'Tag' }),
    ).getAllByRole('button'))
      expect(chip).toHaveAttribute('aria-pressed', 'false')
  })

  it('hides the chips and count in print', () => {
    const { container } = renderKitchen()
    const hidden = container.querySelector('[data-print="hide"]')
    expect(hidden).toContainElement(screen.getByRole('status'))
    expect(hidden).toContainElement(screen.getByRole('group', { name: 'Tag' }))
    expect(container.querySelector('section.kitchen')).not.toBeNull()
  })

  it('has no axe violations', async () => {
    const { container } = renderKitchen()
    expect(await axeViolations(container)).toEqual([])
  })
})
