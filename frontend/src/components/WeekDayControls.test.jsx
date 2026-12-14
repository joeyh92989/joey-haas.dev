import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import { WEEK_READ } from '../testing/weekFixture.js'
import WeekDayControls, { WeekAnswers } from './WeekDayControls.jsx'

const edit = adminCopy.closetWeek.edit
const [, , PINNED, WED, , FRI] = WEEK_READ.days

function setup(entry, props = {}) {
  const handlers = {
    onOccasion: vi.fn(),
    onBike: vi.fn(),
    onBackToUsual: vi.fn(),
    onPin: vi.fn(),
    onRedo: vi.fn(),
  }
  render(
    <WeekDayControls entry={entry} busy={false} {...handlers} {...props} />,
  )
  return handlers
}

describe('WeekDayControls', () => {
  it('gives each chip one aria-pressed colour set (#939)', () => {
    setup(WED)
    for (const name of ['Office', edit.bike]) {
      const cls = screen.getByRole('button', { name }).className.split(/\s+/)
      for (const family of ['border', 'font', 'text']) {
        const set = cls.filter((c) => c.startsWith(`aria-pressed:${family}-`))
        expect(set, `${name} ${family}`).toHaveLength(1)
        // The pressed look (PRESSED) wins over the chip variant's.
        if (family === 'border')
          expect(set).toEqual(['aria-pressed:border-primary'])
      }
    }
  })

  it('presses the occasion chips, Bike and Pin', async () => {
    const h = setup(WED)
    const group = screen.getByRole('group', { name: 'Occasion for Wednesday' })
    expect(group).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Office' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Date' }))
    expect(h.onOccasion).toHaveBeenCalledWith('date')
    // The pressed one does nothing.
    await userEvent.click(screen.getByRole('button', { name: 'Office' }))
    expect(h.onOccasion).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: edit.bike }))
    expect(h.onBike).toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: edit.pin }))
    expect(h.onPin).toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: edit.redoDay }))
    expect(h.onRedo).toHaveBeenCalled()
  })

  it('offers Back to the usual only while an override is set, and says what changed', async () => {
    setup(WED)
    expect(
      screen.queryByRole('button', { name: /Back to the usual/ }),
    ).toBeNull()
  })

  it('names the usual and offers Back to the usual for an override', async () => {
    const h = setup({ ...FRI, state: 'projected' })
    expect(
      screen.getByText(/changed for this day \(usually Office\)/),
    ).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: 'Back to the usual Friday' }),
    )
    expect(h.onBackToUsual).toHaveBeenCalled()
  })

  it('disables Redo on a pinned day with the reason, and everything while busy', () => {
    setup(PINNED)
    const redo = screen.getByRole('button', { name: edit.redoDay })
    expect(redo).toBeDisabled()
    expect(redo).toHaveAccessibleDescription(edit.redoPinned)
    expect(screen.getByRole('button', { name: edit.unpin })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('disables every control while busy', () => {
    setup(WED, { busy: true })
    for (const button of screen.getAllByRole('button')) {
      expect(button).toBeDisabled()
    }
  })
})

describe('WeekAnswers', () => {
  it('says Not this day on another day and names the piece', async () => {
    const onAnswer = vi.fn()
    const tile = WED.plan.lead.garments[2]
    render(
      <WeekAnswers
        tile={tile}
        entry={WED}
        today="2026-11-10"
        busy={false}
        onAnswer={onAnswer}
      />,
    )
    await userEvent.click(
      screen.getByRole('button', { name: `Not this day, ${tile.name}` }),
    )
    expect(onAnswer).toHaveBeenCalledWith(tile, 'not_today')
  })
})
