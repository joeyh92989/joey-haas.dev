import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import RangeControl from './RangeControl.jsx'

describe('RangeControl', () => {
  it('offers the four ranges with the current one pressed', () => {
    render(<RangeControl value="30d" onChange={() => {}} />)
    const group = screen.getByRole('group', { name: 'Range' })
    const buttons = Array.from(group.querySelectorAll('button'))
    expect(buttons.map((button) => button.textContent)).toEqual([
      '7d',
      '30d',
      '90d',
      'All',
    ])
    expect(screen.getByRole('button', { name: '30d' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('reports a new range and ignores the current one', () => {
    const onChange = vi.fn()
    render(<RangeControl value="30d" onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: '30d' }))
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(onChange.mock.calls).toEqual([['all']])
  })

  it('offers the ranges it is given, keys and labels', () => {
    const onChange = vi.fn()
    render(
      <RangeControl
        value="30"
        onChange={onChange}
        ranges={[
          ['30', '30 days'],
          ['90', '90 days'],
        ]}
      />,
    )
    const group = screen.getByRole('group', { name: 'Range' })
    expect(
      Array.from(group.querySelectorAll('button')).map((b) => b.textContent),
    ).toEqual(['30 days', '90 days'])
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(screen.getByRole('button', { name: '90 days' }))
    expect(onChange).toHaveBeenCalledWith('90')
  })
})
