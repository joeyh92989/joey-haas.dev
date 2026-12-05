import { render } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { calls, hothArgs } = vi.hoisted(() => ({ calls: [], hothArgs: [] }))

vi.mock('@react-three/fiber', () => ({
  useThree: (select) =>
    select({
      scene: {
        add: (...o) => calls.push(['add', o.map((x) => x.name)]),
        remove: (...o) => calls.push(['remove', o.map((x) => x.name)]),
      },
      invalidate: () => calls.push(['invalidate']),
    }),
}))
vi.mock('./room/buildHoth.js', () => ({
  buildHoth: (args) => {
    hothArgs.push(args)
    const b = {
      group: { name: 'hoth' },
      disposed: 0,
      dispose: () => b.disposed++,
    }
    builds.push(b)
    return b
  },
}))
vi.mock('./room/buildRugBuild.js', () => ({
  buildRugBuild: () => {
    const b = {
      group: { name: 'rugBuild' },
      disposed: 0,
      dispose: () => b.disposed++,
    }
    builds.push(b)
    return b
  },
}))

const builds = []
import RoomBricks from './RoomBricks.jsx'

beforeEach(() => {
  calls.length = 0
  hothArgs.length = 0
  builds.length = 0
})
afterEach(() => vi.restoreAllMocks())

describe('RoomBricks', () => {
  it('adds both groups and asks for a frame after mounting', () => {
    render(<RoomBricks />)
    expect(calls[0]).toEqual(['add', ['hoth', 'rugBuild']])
    expect(calls[1]).toEqual(['invalidate'])
  })

  it('builds and disposes symmetrically under StrictMode', () => {
    const { unmount } = render(
      <StrictMode>
        <RoomBricks />
      </StrictMode>,
    )
    unmount()
    expect(builds.length).toBeGreaterThanOrEqual(4)
    expect(builds.every((b) => b.disposed === 1)).toBe(true)
    const adds = calls.filter((c) => c[0] === 'add').length
    const removes = calls.filter((c) => c[0] === 'remove').length
    expect(adds).toBe(removes)
    expect(adds).toBe(builds.length / 2)
  })

  it('rebuilds on a theme flip, freeing the old build', () => {
    const { rerender } = render(<RoomBricks theme="dark" />)
    rerender(<RoomBricks theme="light" />)
    expect(builds).toHaveLength(4)
    expect(builds.slice(0, 2).every((b) => b.disposed === 1)).toBe(true)
    expect(builds.slice(2).every((b) => b.disposed === 0)).toBe(true)
    expect(calls.at(-1)).toEqual(['invalidate'])
  })

  it('sizes the Hoth scene from the bookcase plan of the games it is given', () => {
    const games = Array.from({ length: 40 }, (_, i) => ({
      id: `g${i}`,
      platform: 'Switch',
      status: i === 0 ? 'active' : 'backlog',
    }))
    render(<RoomBricks items={games} />)
    const { bookcase } = hothArgs[0]
    expect(bookcase.width).toBeGreaterThanOrEqual(7)
    expect(bookcase.z).toBeCloseTo(2.7 + (bookcase.width + 0.48) / 2)
    expect(bookcase.topY).toBeGreaterThan(7)
    expect(bookcase.easelX).toBeCloseTo(bookcase.width / 2 - 1.3)
  })
})
