import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import { WEEK_READ } from '../testing/weekFixture.js'
import { PlanBanner, RedoWeek } from './WeekActions.jsx'

const edit = adminCopy.closetWeek.edit
const week = { ...WEEK_READ, edit_until: '2026-11-24' }

describe('RedoWeek', () => {
  it('counts the days, names the pinned one, and focuses Keep this plan', async () => {
    const onRedo = vi.fn()
    render(<RedoWeek week={week} busy={false} onRedo={onRedo} />)
    expect(
      screen.getByRole('group', { name: edit.redoGroup }),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: edit.redoWeek }))
    const keep = screen.getByRole('button', { name: edit.keepPlan })
    expect(keep).toHaveFocus()
    expect(
      screen.getByText(
        /3 days will be planned again by the model, 0 of them already ranked by it\. Tuesday is pinned and kept\. The current plan stays on screen/,
      ),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Redo 3 days' }))
    expect(onRedo).toHaveBeenCalledTimes(1)
  })

  it('gives focus back on Escape and on Keep this plan', async () => {
    render(<RedoWeek week={week} busy={false} onRedo={vi.fn()} />)
    const open = () => screen.getByRole('button', { name: edit.redoWeek })
    await userEvent.click(open())
    await userEvent.keyboard('{Escape}')
    expect(open()).toHaveFocus()
    await userEvent.click(open())
    await userEvent.click(screen.getByRole('button', { name: edit.keepPlan }))
    expect(open()).toHaveFocus()
  })

  it('is disabled while busy or when no projected day is left', () => {
    const { rerender } = render(<RedoWeek week={week} busy onRedo={vi.fn()} />)
    expect(screen.getByRole('button', { name: edit.redoWeek })).toBeDisabled()
    const none = {
      ...week,
      days: week.days.map((d) =>
        d.state === 'projected' ? { ...d, state: 'pinned' } : d,
      ),
    }
    rerender(<RedoWeek week={none} busy={false} onRedo={vi.fn()} />)
    expect(screen.getByRole('button', { name: edit.redoWeek })).toBeDisabled()
  })
})

describe('PlanBanner', () => {
  it('says what is missing and out of date, and plans on press', async () => {
    const onPlan = vi.fn()
    render(<PlanBanner week={week} busy={false} onPlan={onPlan} />)
    expect(screen.getByText(/1 day is not planned yet\./)).toBeInTheDocument()
    expect(
      screen.getByText(
        /Wednesday and Saturday have plans that are out of date\./,
      ),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: edit.planWeek }))
    expect(onPlan).toHaveBeenCalled()
  })

  it('renders nothing when every day is planned and current', () => {
    const planned = {
      ...week,
      days: week.days.map((d) => ({
        ...d,
        state: d.state ?? 'projected',
        stale: null,
      })),
    }
    const { container } = render(
      <PlanBanner week={planned} busy={false} onPlan={vi.fn()} />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
