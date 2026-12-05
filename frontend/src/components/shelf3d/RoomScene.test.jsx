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
  RX: 11,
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

import { Room, resizeShadow } from './RoomScene.jsx'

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

describe('resizeShadow', () => {
  const sunScene = (size) => {
    const sun = {
      shadow: {
        mapSize: {
          x: size,
          set(x) {
            this.x = x
          },
        },
        map: { dispose: vi.fn() },
      },
    }
    return { sun, scene: { getObjectByName: () => sun } }
  }

  it('frees the old map and asks for a new one at the tier size', () => {
    const { sun, scene } = sunScene(2048)
    const old = sun.shadow.map
    resizeShadow(scene, 1024)
    expect(sun.shadow.mapSize.x).toBe(1024)
    expect(old.dispose).toHaveBeenCalledOnce()
    expect(sun.shadow.map).toBeNull()
  })

  it('leaves a map of the right size alone, and a scene with no sun', () => {
    const { sun, scene } = sunScene(1024)
    resizeShadow(scene, 1024)
    expect(sun.shadow.map).not.toBeNull()
    expect(() =>
      resizeShadow({ getObjectByName: () => undefined }, 512),
    ).not.toThrow()
  })
})
