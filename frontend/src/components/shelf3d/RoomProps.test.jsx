import { render } from '@testing-library/react'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'

const { builds, scene } = vi.hoisted(() => ({
  builds: [],
  scene: {
    added: [],
    add(...o) {
      this.added.push(...o)
    },
    remove(...o) {
      this.added = this.added.filter((x) => !o.includes(x))
    },
  },
}))

vi.mock('@react-three/fiber', () => ({
  useThree: (select) => select({ scene }),
}))
vi.mock('./CrtScreen.jsx', () => ({ default: () => null }))
vi.mock('./coverLoader.js', () => ({
  loadCover: vi.fn(),
  disposeCover: vi.fn(),
}))
const make = (kind, extra = {}) => {
  const b = {
    kind,
    group: { kind },
    disposed: 0,
    dispose: () => b.disposed++,
    ...extra,
  }
  builds.push(b)
  return b
}
vi.mock('./room/buildProps.js', () => ({
  buildProps: () => make('props', { setTheme: vi.fn() }),
}))
vi.mock('./room/buildN64.js', () => ({
  buildN64: () => make('n64', { setLabel: vi.fn() }),
}))
vi.mock('./room/buildSwitchDock.js', () => ({
  buildSwitchDock: () => make('dock'),
}))

import RoomProps, { cartridgeGame } from './RoomProps.jsx'

describe('cartridgeGame', () => {
  it('is the first N64 game with a cover', () => {
    const items = [
      { id: 1, platform: 'Nintendo Switch', cover_url: 'x' },
      { id: 2, platform: 'Nintendo 64', cover_url: null },
      { id: 3, platform: 'Nintendo 64', cover_url: 'y' },
    ]
    expect(cartridgeGame(items).id).toBe(3)
    expect(cartridgeGame([])).toBeUndefined()
  })
})

describe('RoomProps', () => {
  it('disposes each build exactly once under StrictMode, and keeps the live one', () => {
    builds.length = 0
    const { rerender, unmount } = render(
      <StrictMode>
        <RoomProps theme="dark" items={[]} />
      </StrictMode>,
    )
    const live = builds.filter((b) => b.disposed === 0)
    expect(live.map((b) => b.kind).sort()).toEqual(['dock', 'n64', 'props'])
    expect(builds.filter((b) => b.disposed > 1)).toEqual([])
    expect(scene.added.length).toBe(3)

    // a theme flip retunes the props; it does not rebuild
    const before = builds.length
    rerender(
      <StrictMode>
        <RoomProps theme="light" items={[]} />
      </StrictMode>,
    )
    expect(builds.length).toBe(before)
    const props = live.find((b) => b.kind === 'props')
    expect(props.setTheme).toHaveBeenLastCalledWith(
      expect.objectContaining({ lampI: 0 }),
    )

    unmount()
    expect(builds.every((b) => b.disposed === 1)).toBe(true)
    expect(scene.added).toEqual([])
  })
})
