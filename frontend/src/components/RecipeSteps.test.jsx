import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../lib/axe.test-util.js'
import RecipeSteps from './RecipeSteps.jsx'

const STEPS = [
  { id: 'heat', text: 'Heat the oven.' },
  { id: 'bake', text: 'Bake until golden.', timerMin: 22 },
]

describe('RecipeSteps', () => {
  it('shows Step N, the timer mark and the text outside Cook mode', () => {
    const { container } = render(
      <RecipeSteps
        steps={STEPS}
        cook={false}
        checked={new Set()}
        onToggle={() => {}}
      />,
    )
    expect(screen.getByText('Step 1')).toBeInTheDocument()
    expect(screen.getByText('Step 2')).toBeInTheDocument()
    expect(screen.getByText('22 min')).toBeInTheDocument()
    expect(screen.getAllByText(/min$/)).toHaveLength(1)
    expect(screen.getByText('Bake until golden.')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(container.querySelector('ol.kitchen-steps')).not.toBeNull()
    expect(container.querySelectorAll('li.kitchen-step')).toHaveLength(2)
  })

  it('names each Cook mode checkbox by its step text and keeps label and mark', () => {
    render(
      <RecipeSteps
        steps={STEPS}
        cook
        checked={new Set()}
        onToggle={() => {}}
      />,
    )
    expect(
      screen.getByRole('checkbox', { name: /Bake until golden\./ }),
    ).not.toBeChecked()
    expect(screen.getByText('Step 1')).toBeInTheDocument()
    expect(screen.getByText('22 min')).toBeInTheDocument()
  })

  it('calls onToggle with the step id on a click', async () => {
    const onToggle = vi.fn()
    render(
      <RecipeSteps
        steps={STEPS}
        cook
        checked={new Set()}
        onToggle={onToggle}
      />,
    )
    await userEvent.click(screen.getByRole('checkbox', { name: /Heat/ }))
    expect(onToggle).toHaveBeenCalledWith('heat')
  })

  it('reflects checked steps and marks them done', () => {
    const { container } = render(
      <RecipeSteps
        steps={STEPS}
        cook
        checked={new Set(['bake'])}
        onToggle={() => {}}
      />,
    )
    expect(screen.getByRole('checkbox', { name: /Bake/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /Heat/ })).not.toBeChecked()
    const done = container.querySelectorAll('li.kitchen-step-done')
    expect(done).toHaveLength(1)
    expect(done[0]).toHaveTextContent('Bake until golden.')
  })

  it('has no axe violations in Cook mode or out', async () => {
    const off = render(
      <RecipeSteps
        steps={STEPS}
        cook={false}
        checked={new Set()}
        onToggle={() => {}}
      />,
    )
    expect(await axeViolations(off.container)).toEqual([])
    off.unmount()
    const on = render(
      <RecipeSteps
        steps={STEPS}
        cook
        checked={new Set(['heat'])}
        onToggle={() => {}}
      />,
    )
    expect(await axeViolations(on.container)).toEqual([])
  })
})
