import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const frames = vi.hoisted(() => ({ callbacks: [] }))

vi.mock('@react-three/fiber', () => ({
  useFrame: (cb) => {
    frames.callbacks.push(cb)
  },
  useThree: (select) =>
    select({ invalidate() {}, gl: { info: { render: {} } } }),
}))

import { FocusPull } from './RoomCases.jsx'

beforeEach(() => {
  frames.callbacks.length = 0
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
    expect(focus.current).toEqual({ amount: 0.4, dist: 11 })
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
    expect(focus.current).toEqual({ amount: 0.8, dist: 10 })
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
})
