import '@testing-library/jest-dom'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import { WEEK_READ } from '../testing/weekFixture.js'
import WeekDayRow from './WeekDayRow.jsx'

const copy = adminCopy.closetWeek
const TODAY = '2026-11-10'
const [, WORN, PINNED, WAITING, , OVERRIDE] = WEEK_READ.days

function row(entry, props = {}) {
  return render(
    <MemoryRouter>
      <ol>
        <WeekDayRow
          entry={entry}
          today={TODAY}
          open={false}
          panelId="p"
          onToggle={() => {}}
          {...props}
        />
      </ol>
    </MemoryRouter>,
  )
}

const button = () => screen.getByRole('button')

describe('WeekDayRow states', () => {
  it.each([
    [
      'projected',
      { ...WAITING, queue_state: 'none', stale: null },
      'Projected',
    ],
    ['pinned', { ...PINNED, stale: null }, 'Pinned'],
    ['worn', WORN, 'Worn'],
    [
      'not marked worn',
      { ...WAITING, day: '2026-11-09', queue_state: 'none' },
      'Not marked worn',
    ],
    [
      'nothing recorded',
      { ...OVERRIDE, day: '2026-11-08', override: null },
      'Nothing recorded',
    ],
    ['not planned yet', OVERRIDE, 'Not planned yet'],
  ])('%s says its word, with the glyph hidden', (_name, entry, word) => {
    row(entry)
    expect(button()).toHaveTextContent(word)
    const state = within(button()).getByText(word)
    expect(state.querySelector('[aria-hidden="true"]')).toBeInTheDocument()
    expect(state.querySelector('[aria-hidden="true"]').textContent).not.toBe('')
  })

  it('shows the date, the occasion, its source and the weather', () => {
    row(WAITING)
    expect(button()).toHaveTextContent('Wed, Nov 11')
    expect(button()).toHaveTextContent('Office')
    expect(button()).toHaveTextContent(copy.sourceUsual)
    expect(button()).toHaveTextContent(/normals: no forecast this far out/)
    expect(button()).toHaveTextContent('November normals')
  })

  it('says forecast when the weather is a forecast', () => {
    const entry = {
      ...WAITING,
      plan: {
        ...WAITING.plan,
        weather: { ...WAITING.plan.weather, forecast: true },
      },
    }
    row(entry)
    expect(button()).toHaveTextContent(/°, forecast/)
    expect(button()).not.toHaveTextContent('normals')
  })

  it('follows the override for "changed for this day" and the bike', () => {
    row({ ...OVERRIDE, bike: true })
    expect(button()).toHaveTextContent('Weekend, by bike')
    expect(button()).toHaveTextContent(copy.sourceChanged)
    expect(button()).not.toHaveTextContent(copy.sourceUsual)
  })

  it('draws the swatches as decoration and names the pieces', () => {
    const { container } = row(WAITING)
    expect(container.querySelector('.outfit-swatches')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
    const names = WAITING.plan.lead.garments.map((tile) => tile.name)
    expect(button()).toHaveTextContent(names.join(', '))
  })

  it('marks today and tomorrow', () => {
    const { unmount } = row(PINNED)
    expect(screen.getAllByRole('listitem')[0]).toHaveAttribute(
      'aria-current',
      'date',
    )
    expect(button()).toHaveTextContent(copy.todayMark)
    unmount()
    row(WAITING)
    expect(screen.getAllByRole('listitem')[0]).not.toHaveAttribute(
      'aria-current',
    )
    expect(button()).toHaveTextContent(copy.tomorrowMark)
  })
})

describe('WeekDayRow notes', () => {
  it('says a future waiting day tries again tonight', () => {
    row(WAITING)
    expect(
      screen.getByText(/Waiting for the model. It tries again tonight/),
    ).toBeInTheDocument()
  })

  it('points a waiting today to Today', () => {
    row({ ...WAITING, day: TODAY })
    expect(screen.getByText(/Try now is on Today/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: copy.openToday })).toHaveAttribute(
      'href',
      '/admin/closet/today',
    )
  })

  it('says running and failed, the failure with its cause', () => {
    const { unmount } = row({ ...WAITING, queue_state: 'running' })
    expect(screen.getByText(copy.queueRunning)).toBeInTheDocument()
    unmount()
    row({ ...WAITING, queue_state: 'failed', queue_note: 'no usable answer' })
    expect(
      screen.getByText(copy.queueFailedWhy('no usable answer')),
    ).toBeInTheDocument()
  })

  it('labels a stale plan and keeps its pieces', () => {
    row(WAITING)
    expect(screen.getByText(copy.staleInactive)).toBeInTheDocument()
    expect(button()).toHaveTextContent(WAITING.plan.lead.garments[0].name)
  })

  it('lists the body notes, and leaves out the list when there are none', () => {
    const { unmount } = row({
      ...OVERRIDE,
      notes: ['Repeats the top from Monday'],
    })
    expect(screen.getByText('Repeats the top from Monday')).toBeInTheDocument()
    unmount()
    row(WORN)
    expect(screen.queryByRole('list', { name: /./ })).not.toBeInTheDocument()
    expect(screen.queryAllByRole('listitem')).toHaveLength(1)
  })
})

describe('WeekDayRow disclosure', () => {
  it('toggles with its button and names the body it controls', async () => {
    const onToggle = vi.fn()
    const { container } = row(WORN, { onToggle })
    expect(button()).toHaveAttribute('aria-expanded', 'false')
    expect(button()).toHaveAttribute('aria-controls', 'p')
    expect(container.querySelector('#p')).toHaveAttribute('hidden')
    await userEvent.click(button())
    expect(onToggle).toHaveBeenCalledOnce()
  })

  it('renders children and the actions slot only when open', () => {
    const { rerender } = row(WORN, {
      children: <p>the body</p>,
      actions: <button type="button">Plan this day</button>,
    })
    expect(screen.queryByText('the body')).not.toBeInTheDocument()
    rerender(
      <MemoryRouter>
        <ol>
          <WeekDayRow
            entry={WORN}
            today={TODAY}
            open
            panelId="p"
            onToggle={() => {}}
            actions={<button type="button">Plan this day</button>}
          >
            <p>the body</p>
          </WeekDayRow>
        </ol>
      </MemoryRouter>,
    )
    expect(screen.getByText('the body')).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Plan this day' }),
    ).toBeInTheDocument()
  })
})
