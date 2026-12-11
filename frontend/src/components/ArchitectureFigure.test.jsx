import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import ArchitectureFigure from './ArchitectureFigure.jsx'
import { architecture } from '../content/architecture.js'

function renderFigure() {
  return render(
    <MemoryRouter>
      <ArchitectureFigure />
    </MemoryRouter>,
  )
}

const step = (container, n) =>
  container.querySelectorAll('figcaption li')[n - 1]
const edge = (container, n) =>
  container.querySelector(`.arch__edge[data-step="${n}"]`)
const badge = (container, n) =>
  container.querySelectorAll('.arch__badge')[n - 1]

describe('ArchitectureFigure', () => {
  it('names the drawing and lists every step in words', () => {
    const { container } = renderFigure()
    const svg = screen.getByRole('img')
    expect(svg).toHaveAttribute('aria-label', architecture.label)
    expect(svg.querySelector('a, button, [tabindex]')).toBeNull()
    expect(container.querySelector('figcaption ol')).toBeInTheDocument()
    expect(container.querySelectorAll('figcaption li')).toHaveLength(5)
    expect(container.querySelectorAll('figcaption li')).toHaveLength(
      architecture.steps.length,
    )
  })

  it('draws one numbered edge for each step', () => {
    const { container } = renderFigure()
    expect(container.querySelectorAll('.arch__edge')).toHaveLength(
      architecture.steps.length,
    )
    expect(container.querySelectorAll('.arch__badge')).toHaveLength(
      architecture.steps.length,
    )
  })

  it('links steps 1, 4 and 5 to where the site says more, by name', () => {
    const { container } = renderFigure()
    const link = (n) => within(step(container, n)).getByRole('link')
    expect(link(1)).toHaveAccessibleName('See: Rebuilds itself every night')
    expect(link(1)).toHaveAttribute('href', '/shelf/how#stop-7')
    expect(link(4)).toHaveAccessibleName('See: the site’s figures')
    expect(link(4)).toHaveAttribute('href', '/stats')
    expect(link(5)).toHaveAccessibleName('See: Keeps the private parts private')
    expect(link(5)).toHaveAttribute('href', '/shelf/how#stop-8')
  })

  it('leaves steps 2 and 3 without a link', () => {
    const { container } = renderFigure()
    expect(within(step(container, 2)).queryByRole('link')).toBeNull()
    expect(within(step(container, 3)).queryByRole('link')).toBeNull()
    expect(container.querySelectorAll('figcaption a')).toHaveLength(3)
  })

  it('highlights the matching edge and badge on hover, and clears on leave', () => {
    const { container } = renderFigure()
    expect(container.querySelector('.arch__edge--active')).toBeNull()
    fireEvent.pointerEnter(step(container, 3), { pointerType: 'mouse' })
    expect(edge(container, 3)).toHaveClass('arch__edge--active')
    expect(badge(container, 3)).toHaveClass('arch__badge--active')
    expect(edge(container, 2)).not.toHaveClass('arch__edge--active')
    fireEvent.pointerLeave(step(container, 3), { pointerType: 'mouse' })
    expect(container.querySelector('.arch__edge--active')).toBeNull()
    expect(container.querySelector('.arch__badge--active')).toBeNull()
  })

  it('highlights while a step’s link has focus, and clears on blur', () => {
    const { container } = renderFigure()
    const link = within(step(container, 5)).getByRole('link')
    fireEvent.focus(link)
    expect(edge(container, 5)).toHaveClass('arch__edge--active')
    expect(badge(container, 5)).toHaveClass('arch__badge--active')
    fireEvent.blur(link)
    expect(container.querySelector('.arch__edge--active')).toBeNull()
  })

  it('draws an active edge in the accent, never carrying the grey stroke', () => {
    const { container } = renderFigure()
    fireEvent.pointerEnter(step(container, 2), { pointerType: 'mouse' })
    const cls = edge(container, 2).getAttribute('class')
    expect(cls).toContain('stroke-(--accent)')
    expect(cls).not.toContain('stroke-(--text-3)')
    expect(edge(container, 2)).toHaveAttribute(
      'marker-end',
      'url(#arch-head-active)',
    )
    expect(edge(container, 1)).toHaveAttribute('marker-end', 'url(#arch-head)')
    expect(container.querySelector('#arch-head-active')).toBeInTheDocument()
  })

  it('ignores a touch pointer for hover', () => {
    const { container } = renderFigure()
    fireEvent.pointerEnter(step(container, 3), { pointerType: 'touch' })
    expect(container.querySelector('.arch__edge--active')).toBeNull()
  })

  it('keeps a focus highlight when the mouse leaves, and moves with focus inside the step', () => {
    const { container } = renderFigure()
    const link = within(step(container, 5)).getByRole('link')
    fireEvent.focus(link)
    fireEvent.pointerEnter(step(container, 3), { pointerType: 'mouse' })
    expect(edge(container, 3)).toHaveClass('arch__edge--active')
    fireEvent.pointerLeave(step(container, 3), { pointerType: 'mouse' })
    expect(edge(container, 5)).toHaveClass('arch__edge--active')
    fireEvent.blur(link, { relatedTarget: step(container, 5) })
    expect(edge(container, 5)).toHaveClass('arch__edge--active')
    fireEvent.blur(link, { relatedTarget: document.body })
    expect(container.querySelector('.arch__edge--active')).toBeNull()
  })

  it('underlines the See links', () => {
    const { container } = renderFigure()
    expect(container.querySelector('figcaption a')).toHaveClass('underline')
  })
})
