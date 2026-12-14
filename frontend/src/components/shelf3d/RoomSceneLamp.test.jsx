import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { builds, seen } = vi.hoisted(() => ({
  builds: [],
  seen: { motion: null, proxies: null },
}))

vi.mock('@react-three/fiber', () => ({
  Canvas: ({ children }) => <div>{children}</div>,
  useFrame: () => {},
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
vi.mock('./RoomMotion.jsx', () => ({
  default: (props) => {
    seen.motion = props
    return null
  },
}))
vi.mock('./HitProxies.jsx', () => ({
  default: (props) => {
    seen.proxies = props
    return null
  },
}))
vi.mock('./RoomProps.jsx', () => ({ default: () => null }))
vi.mock('./RoomCamera.jsx', () => ({ default: () => null }))
vi.mock('./usePostFx.js', () => ({ usePostFx: () => {} }))
vi.mock('./RoomStageUi.jsx', () => ({ default: () => null }))
vi.mock('./QualityHud.jsx', () => ({ default: () => null }))
vi.mock('./useRoomCovers.js', () => ({ useRoomCovers: () => ({}) }))
vi.mock('./RoomCases.jsx', () => ({ default: () => null }))
vi.mock('./RoomBricks.jsx', () => ({ default: () => null }))
vi.mock('./SelectionContext.jsx', () => ({
  useShelfSelectionActions: () => ({ deselect() {} }),
}))
vi.mock('../../lib/useThemeTokens.js', () => ({
  useThemeTokens: () => ({ theme: 'dark' }),
}))

import RoomScene from './RoomScene.jsx'

const mount = (props) =>
  render(<RoomScene items={[]} numbers={new Map()} matched={null} {...props} />)

beforeEach(() => {
  seen.motion = null
  seen.proxies = null
})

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

  it('leaves the corner to the page when the lamp is in the zoomed bar', () => {
    mount({ lampOn: true, onLamp: () => {}, lampInBar: true })
    expect(screen.queryByRole('button', { name: 'Lamp' })).toBeNull()
  })

  it('shows the theme default when lampOn is not given (dark: on)', () => {
    mount({ onLamp: () => {} })
    expect(screen.getByRole('button', { name: 'Lamp' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(seen.motion.lampOn).toBeUndefined()
  })
})

describe('the lamp wiring in the live scene', () => {
  it('hands RoomMotion the lamp state', () => {
    mount({ lampOn: false, onLamp: () => {} })
    expect(seen.motion.lampOn).toBe(false)
  })

  it('hands HitProxies an action that switches only on the lamp id', () => {
    const onLamp = vi.fn()
    mount({ lampOn: true, onLamp })
    seen.proxies.onAction('crt')
    expect(onLamp).not.toHaveBeenCalled()
    seen.proxies.onAction('lamp')
    expect(onLamp).toHaveBeenCalledTimes(1)
  })

  it('hands HitProxies no action without a switch', () => {
    mount({})
    expect(seen.proxies.onAction).toBeUndefined()
  })
})
