import { render } from '@testing-library/react'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'

const { builds } = vi.hoisted(() => ({ builds: [] }))

vi.mock('@react-three/fiber', () => ({
  Canvas: ({ children }) => <div>{children}</div>,
  useThree: (select) =>
    select({
      scene: { add() {}, remove() {} },
      invalidate() {},
      gl: { domElement: document.createElement('canvas') },
    }),
}))
vi.mock('three', async (importOriginal) => ({
  ...(await importOriginal()),
  PMREMGenerator: class {
    fromScene() {
      return { texture: {}, dispose() {} }
    }
    dispose() {}
  },
}))
vi.mock('three/examples/jsm/environments/RoomEnvironment.js', () => ({
  RoomEnvironment: class {
    dispose() {}
  },
}))
vi.mock('./room/buildShell.js', () => ({
  buildShell: () => {
    const b = { group: {}, disposed: 0, dispose: () => b.disposed++ }
    builds.push(b)
    return b
  },
}))
vi.mock('./room/lighting.js', () => ({
  themeFor: (name) => ({ name, env: 1, bg: 0, exposure: 1 }),
  buildLighting: () => {
    const b = { group: {}, disposed: 0, dispose: () => b.disposed++ }
    builds.push(b)
    return b
  },
}))
vi.mock('./RoomCases.jsx', () => ({ default: () => null }))
vi.mock('./RoomBricks.jsx', () => ({ default: () => null }))
vi.mock('./SelectionContext.jsx', () => ({
  useShelfSelectionActions: () => ({ deselect() {} }),
}))
vi.mock('../../lib/useThemeTokens.js', () => ({
  useThemeTokens: () => ({ theme: 'dark' }),
}))

import { Room } from './RoomScene.jsx'

describe('Room under StrictMode', () => {
  it('disposes each build exactly once, and keeps the live one', () => {
    builds.length = 0
    const { rerender, unmount } = render(
      <StrictMode>
        <Room theme="dark" />
      </StrictMode>,
    )
    const live = builds.filter((b) => b.disposed === 0)
    // The one mounted shell and rig are alive; every other build is disposed once.
    expect(live).toHaveLength(2)
    expect(builds.filter((b) => b.disposed > 1)).toHaveLength(0)

    rerender(
      <StrictMode>
        <Room theme="light" />
      </StrictMode>,
    )
    expect(builds.filter((b) => b.disposed === 0)).toHaveLength(2)
    expect(builds.every((b) => b.disposed <= 1)).toBe(true)

    unmount()
    expect(builds.every((b) => b.disposed === 1)).toBe(true)
  })
})
