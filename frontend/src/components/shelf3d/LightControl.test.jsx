import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import LightControl from './LightControl.jsx'

function Harness({ initial = 'auto', preset = 'golden', onChange = () => {} }) {
  const [choice, setChoice] = useState(initial)
  return (
    <LightControl
      choice={choice}
      preset={choice === 'auto' ? preset : choice}
      onChange={(next) => {
        setChoice(next)
        onChange(next)
      }}
    />
  )
}

describe('LightControl (#856)', () => {
  it('is a radiogroup named Light with five radios', () => {
    render(<Harness />)
    const group = screen.getByRole('radiogroup', { name: 'Light' })
    const radios = screen.getAllByRole('radio')
    expect(group).toBeInTheDocument()
    expect(radios).toHaveLength(5)
    expect(radios.map((r) => r.textContent)).toEqual([
      'Auto',
      'Morning',
      'Golden',
      'Dusk',
      'Night',
    ])
  })

  it('one tab stop, on the checked radio', () => {
    render(<Harness initial="dusk" />)
    const radios = screen.getAllByRole('radio')
    expect(radios.map((r) => r.tabIndex)).toEqual([-1, -1, -1, 0, -1])
    expect(screen.getByRole('radio', { name: 'Dusk' })).toBeChecked()
  })

  it('the caption reads the choice and is not itself a live source', () => {
    const { container } = render(
      <LightControl choice="auto" preset="golden" onChange={() => {}} />,
    )
    const caption = container.querySelector('p')
    expect(caption.textContent).toBe('Light: Auto (Golden)')
    // Only the sr-only region announces; the visible line is not read twice.
    expect(caption).toHaveAttribute('aria-hidden', 'true')
    expect(caption.closest('[aria-live]')).toBeNull()
    expect(container.querySelectorAll('[aria-live]')).toHaveLength(1)
    expect(
      screen.getByRole('radio', { name: 'Auto, Golden now' }),
    ).toBeChecked()
  })

  it('announces once per change, not on mount, and Auto moving to another preset announces', () => {
    const { container, rerender } = render(
      <LightControl choice="auto" preset="golden" onChange={() => {}} />,
    )
    const live = () => container.querySelector('[aria-live="polite"]')
    expect(live()).toBeEmptyDOMElement()
    // A re-render with nothing changed says nothing.
    rerender(<LightControl choice="auto" preset="golden" onChange={() => {}} />)
    expect(live()).toBeEmptyDOMElement()
    // Auto moving to another preset announces.
    rerender(<LightControl choice="auto" preset="dusk" onChange={() => {}} />)
    expect(live().textContent).toBe('Light: Auto (Dusk)')
    rerender(<LightControl choice="dusk" preset="dusk" onChange={() => {}} />)
    expect(live().textContent).toBe('Light: Dusk')
    expect(container.querySelector('p').textContent).toBe('Light: Dusk')
  })

  it('a click chooses', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await userEvent.click(screen.getByRole('radio', { name: 'Night' }))
    expect(onChange).toHaveBeenCalledWith('night')
    expect(screen.getByRole('radio', { name: 'Night' })).toBeChecked()
  })

  it('arrows move and choose, wrapping', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await userEvent.tab()
    expect(screen.getByRole('radio', { name: /^Auto/ })).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: 'Morning' })).toHaveFocus()
    expect(screen.getByRole('radio', { name: 'Morning' })).toBeChecked()
    await userEvent.keyboard('{ArrowDown}')
    expect(onChange).toHaveBeenLastCalledWith('golden')
    await userEvent.keyboard('{ArrowLeft}{ArrowUp}')
    expect(onChange).toHaveBeenLastCalledWith('auto')
    await userEvent.keyboard('{ArrowLeft}')
    expect(onChange).toHaveBeenLastCalledWith('night')
    await userEvent.keyboard('{ArrowRight}')
    expect(onChange).toHaveBeenLastCalledWith('auto')
  })

  it('Home and End jump', async () => {
    render(<Harness initial="golden" />)
    await userEvent.tab()
    await userEvent.keyboard('{End}')
    expect(screen.getByRole('radio', { name: 'Night' })).toHaveFocus()
    expect(screen.getByRole('radio', { name: 'Night' })).toBeChecked()
    await userEvent.keyboard('{Home}')
    expect(screen.getByRole('radio', { name: /^Auto/ })).toBeChecked()
  })

  it('Space chooses the focused radio', async () => {
    const onChange = vi.fn()
    render(<Harness initial="dusk" onChange={onChange} />)
    screen.getByRole('radio', { name: 'Dusk' }).focus()
    await userEvent.keyboard(' ')
    expect(onChange).toHaveBeenCalledWith('dusk')
  })

  it('options are 44px high and wear the Tabs look', () => {
    render(<Harness />)
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio.className).toContain('min-h-11')
      expect(radio.className).toContain('after:h-[3px]')
      expect(radio.className).toContain('aria-checked:after:block')
    }
  })
})
