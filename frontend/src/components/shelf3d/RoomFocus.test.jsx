import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const frames = vi.hoisted(() => ({
  callbacks: [],
  priorities: [],
  invalidate: vi.fn(),
}))

vi.mock('@react-three/fiber', () => ({
  useFrame: (cb, priority = 0) => {
    frames.callbacks.push(cb)
    frames.priorities.push(priority)
  },
  useThree: (select) => select({ invalidate: frames.invalidate }),
}))

import { FocusPull } from './RoomCases.jsx'

beforeEach(() => {
  frames.callbacks.length = 0
  frames.priorities.length = 0
  frames.invalidate.mockClear()
})

const tick = () => frames.callbacks.at(-1)({})

describe('FocusPull', () => {
  it('reports no pull while no case is shown', () => {
    const focus = { current: { amount: 0.7, dist: 9 } }
    render(<FocusPull show={{ current: new Map() }} focus={focus} />)
    tick()
    expect(focus.current.amount).toBe(0)
  })

  it('targets the shown case: its flight and its distance from the camera', () => {
    const focus = { current: { amount: 0, dist: 36 } }
    const show = { current: new Map([['a', { fly: 0.4, dist: 11 }]]) }
    render(<FocusPull show={show} focus={focus} />)
    tick()
    expect(focus.current).toEqual({ amount: 0.4, dist: 11, wall: 0 })
    // The flight eases (`fly` moves frame by frame), and the pull follows it.
    show.current.set('a', { fly: 1, dist: 11 })
    tick()
    expect(focus.current.amount).toBe(1)
  })

  it('follows the case furthest along when two are moving', () => {
    const focus = { current: { amount: 0, dist: 36 } }
    const show = {
      current: new Map([
        ['leaving', { fly: 0.2, dist: 12 }],
        ['arriving', { fly: 0.8, dist: 10 }],
      ]),
    }
    render(<FocusPull show={show} focus={focus} />)
    tick()
    expect(focus.current).toEqual({ amount: 0.8, dist: 10, wall: 0 })
  })

  it('pulls the room back for the cover wall, focused on the wall', () => {
    const focus = { current: { amount: 0, dist: 36 } }
    const show = { current: new Map([['wall', { fly: 0.5, dist: 36 }]]) }
    render(<FocusPull show={show} focus={focus} />)
    tick()
    expect(focus.current).toEqual({ amount: 0.5, dist: 36, wall: 0.5 })
  })

  it('slides the focus from the wall to a case shown in front of it, with no jump', () => {
    const focus = { current: { amount: 0, dist: 36 } }
    const show = {
      current: new Map([
        ['wall', { fly: 1, dist: 36 }],
        ['a', { fly: 0.5, dist: 12 }],
      ]),
    }
    render(<FocusPull show={show} focus={focus} />)
    tick()
    // Halfway between the wall (36) and the case (12), at full dim.
    expect(focus.current).toEqual({ amount: 1, dist: 24, wall: 1 })
    show.current.set('a', { fly: 1, dist: 12 })
    tick()
    expect(focus.current).toEqual({ amount: 1, dist: 12, wall: 1 })
    show.current.delete('a')
    tick()
    expect(focus.current.dist).toBe(36)
  })

  it('cuts straight to the end state when the flight snaps (reduced motion)', () => {
    const focus = { current: { amount: 0, dist: 36 } }
    const show = { current: new Map([['a', { fly: 1, dist: 10 }]]) }
    render(<FocusPull show={show} focus={focus} />)
    tick()
    expect(focus.current.amount).toBe(1)
    show.current.delete('a')
    tick()
    expect(focus.current.amount).toBe(0)
  })

  it('does nothing without a focus ref', () => {
    render(<FocusPull show={{ current: new Map() }} />)
    expect(() => tick()).not.toThrow()
  })

  it('runs between the cases (0) and the render (1), so a case that mounts late is read', () => {
    render(<FocusPull show={{ current: new Map() }} focus={{ current: {} }} />)
    expect(frames.priorities[0]).toBeGreaterThan(0)
    expect(frames.priorities[0]).toBeLessThan(1)
  })

  it('reads a case that updated earlier in the same frame, and asks for the frame', () => {
    const focus = { current: { amount: 0, dist: 36 } }
    const show = { current: new Map() }
    render(<FocusPull show={show} focus={focus} />)
    const order = []
    const caseFrame = () => {
      order.push('case')
      show.current.set('a', { fly: 1, dist: 10 })
    }
    // Priority 0 callbacks run first, then FocusPull's.
    caseFrame()
    tick()
    order.push('focus')
    expect(order).toEqual(['case', 'focus'])
    expect(focus.current.amount).toBe(1)
    expect(frames.invalidate).toHaveBeenCalledOnce()
    tick()
    expect(frames.invalidate).toHaveBeenCalledOnce()
  })
})
