import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import LampToggle from './LampToggle.jsx'

describe('LampToggle', () => {
  it('is a button named Lamp, pressed when the lamp is on', () => {
    render(<LampToggle on onToggle={() => {}} />)
    const button = screen.getByRole('button', { name: 'Lamp' })
    expect(button).toHaveAttribute('aria-pressed', 'true')
    expect(button).toHaveClass('min-h-11')
  })

  it('is not pressed when the lamp is off', () => {
    render(<LampToggle on={false} onToggle={() => {}} />)
    expect(screen.getByRole('button', { name: 'Lamp' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('calls onToggle on a click', () => {
    const onToggle = vi.fn()
    render(<LampToggle on={false} onToggle={onToggle} />)
    fireEvent.click(screen.getByRole('button', { name: 'Lamp' }))
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('is not in the zoom rail: its pressed look is the filled one, not aria-current', () => {
    render(<LampToggle on onToggle={() => {}} />)
    const button = screen.getByRole('button', { name: 'Lamp' })
    expect(button).not.toHaveAttribute('aria-current')
    expect(button.className).toContain('aria-pressed:bg-foreground')
  })
})
