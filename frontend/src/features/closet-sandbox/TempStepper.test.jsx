import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import TempStepper from './TempStepper.jsx'

describe('TempStepper', () => {
  it('names its buttons with the step and reports the way pressed', async () => {
    const onStep = vi.fn()
    render(
      <TempStepper
        label="Morning"
        value={40}
        step={5}
        can={() => true}
        onStep={onStep}
      />,
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Morning 5 degrees colder' }),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Morning 5 degrees warmer' }),
    )
    expect(onStep.mock.calls).toEqual([[-1], [1]])
    expect(screen.getByRole('group', { name: 'Morning' })).toHaveTextContent(
      '40°F',
    )
  })
})
