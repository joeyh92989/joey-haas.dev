import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@react-three/fiber', () => ({
  Canvas: () => null,
  useThree: () => ({}),
  useFrame: () => {},
}))
vi.mock('./RoomStageUi.jsx', () => ({ default: () => null }))
vi.mock('./QualityHud.jsx', () => ({ default: () => null }))
vi.mock('./useRoomCovers.js', () => ({ useRoomCovers: () => ({}) }))
vi.mock('./SelectionContext.jsx', () => ({
  useShelfSelectionActions: () => ({ deselect() {} }),
}))
vi.mock('../../lib/useThemeTokens.js', () => ({
  useThemeTokens: () => ({ theme: 'dark' }),
}))

import RoomScene from './RoomScene.jsx'

const mount = (props) =>
  render(<RoomScene items={[]} numbers={new Map()} matched={null} {...props} />)

describe('the Lamp toggle in the live scene (#854)', () => {
  it.each([false, true])('shows with staged=%s (every viewport)', (staged) => {
    mount({ staged, lampOn: true, onLamp: () => {} })
    const button = screen.getByRole('button', { name: 'Lamp' })
    expect(button).toHaveAttribute('aria-pressed', 'true')
  })

  it('is not inside a nav (the zoom rail)', () => {
    mount({ lampOn: false, onLamp: () => {} })
    const button = screen.getByRole('button', { name: 'Lamp' })
    expect(button.closest('nav')).toBeNull()
    expect(button).toHaveAttribute('aria-pressed', 'false')
  })

  it('click calls onLamp', () => {
    const onLamp = vi.fn()
    mount({ lampOn: true, onLamp })
    fireEvent.click(screen.getByRole('button', { name: 'Lamp' }))
    expect(onLamp).toHaveBeenCalledTimes(1)
  })

  it('is absent without a switch', () => {
    mount({})
    expect(screen.queryByRole('button', { name: 'Lamp' })).toBeNull()
  })
})
