import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import ActivityPanel from './ActivityPanel.jsx'

const ITEM = {
  play_days: ['2026-10-12', '2026-10-13', '2026-11-02'],
  last_played_on: '2026-11-02',
  started_at: '2026-10-12',
  finished_at: '2026-11-02',
}

function figures() {
  return [...document.querySelectorAll('.item-activity-figures > div')].map(
    (row) => [
      row.querySelector('dt').textContent,
      row.querySelector('dd').textContent,
    ],
  )
}

describe('ActivityPanel', () => {
  it('shows last played, days played and the span, in days', () => {
    render(<ActivityPanel item={ITEM} />)
    expect(
      screen.getByRole('heading', { name: 'Activity' }),
    ).toBeInTheDocument()
    expect(figures()).toEqual([
      ['Last played', 'Nov 2, 2026'],
      ['Days played', '3'],
      ['Start to finish', '22 days'],
    ])
  })

  it('draws a square a day, filled for the days played, and names the ends', () => {
    render(<ActivityPanel item={ITEM} />)
    const squares = document.querySelectorAll('.activity-day')
    expect(squares).toHaveLength(22)
    expect(document.querySelectorAll('.activity-day-on')).toHaveLength(3)
    const axis = document.querySelector('.item-activity-axis')
    expect(axis).toHaveTextContent('Oct 12, 2026')
    expect(axis).toHaveTextContent('Nov 2, 2026')
    expect(
      screen.getByText('One square a day. Filled squares are days I played.'),
    ).toBeInTheDocument()
  })

  it('hides the strip from assistive tech and says it in a sentence', () => {
    render(<ActivityPanel item={ITEM} />)
    expect(document.querySelector('.item-activity-strip')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
    expect(
      screen.getByText(
        'Played on 3 days between Oct 12, 2026 and Nov 2, 2026, shown one square a day.',
      ),
    ).toBeInTheDocument()
  })

  it('prints a one-day span once and says it plainly to a screen reader', () => {
    render(<ActivityPanel item={{ play_days: ['2026-11-02'] }} />)
    const axis = document.querySelector('.item-activity-axis')
    expect(axis.querySelectorAll('span')).toHaveLength(1)
    expect(axis).toHaveTextContent('Nov 2, 2026')
    expect(screen.getByText('Played on Nov 2, 2026.')).toBeInTheDocument()
    expect(screen.queryByText(/between/)).toBeNull()
  })

  it('never mentions hours or minutes', () => {
    render(<ActivityPanel item={ITEM} />)
    expect(document.querySelector('.item-activity').textContent).not.toMatch(
      /\b(hours?|hrs?|minutes?|mins?)\b|\d\s?h\b/i,
    )
  })

  it('moves to a square a week on a long span so it cannot overflow', () => {
    render(<ActivityPanel item={{ play_days: ['2026-01-01', '2026-09-01'] }} />)
    expect(document.querySelectorAll('.activity-day').length).toBeLessThan(121)
    expect(screen.getByText(/One square a week/)).toBeInTheDocument()
  })

  it('shows the last day alone when only last played is known', () => {
    render(
      <ActivityPanel item={{ play_days: [], last_played_on: '2026-10-05' }} />,
    )
    expect(figures()).toEqual([['Last played', 'Oct 5, 2026']])
    expect(document.querySelector('.item-activity-strip')).toBeNull()
  })

  it('is hidden when nothing is known', () => {
    const { container } = render(
      <ActivityPanel item={{ play_days: [], started_at: '2026-10-01' }} />,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('has no axe violations', async () => {
    const { container } = render(<ActivityPanel item={ITEM} />)
    expect(await axeViolations(container)).toEqual([])
  })
})
