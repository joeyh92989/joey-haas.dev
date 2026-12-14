import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const { seen } = vi.hoisted(() => ({ seen: { props: null, count: 0 } }))

vi.mock('./SelectionContext.jsx', () => ({
  useShelfSelectionState: () => ({ selectedId: null }),
}))
import HitProxies from './HitProxies.jsx'

// The R3F `primitive` element is not a DOM tag: swap it for a spy through the
// JSX runtime's string type by rendering inside a custom element name.
vi.mock('react/jsx-runtime', async (importOriginal) => {
  const real = await importOriginal()
  const swap = (type) => (type === 'primitive' ? Primitive : type)
  return {
    ...real,
    jsx: (type, ...rest) => real.jsx(swap(type), ...rest),
    jsxs: (type, ...rest) => real.jsxs(swap(type), ...rest),
  }
})
vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  const real = await importOriginal()
  return {
    ...real,
    jsxDEV: (type, ...rest) =>
      real.jsxDEV(type === 'primitive' ? Primitive : type, ...rest),
  }
})
function Primitive(props) {
  seen.props = props
  seen.count += 1
  return null
}

const ev = (id) => ({
  object: { userData: { proxyId: id } },
  stopPropagation() {},
  nativeEvent: { offsetX: 10, offsetY: 20 },
  delta: 0,
})

describe('HitProxies', () => {
  it('keeps the hover when onAction changes, and calls the latest one', () => {
    const label = document.createElement('div')
    const labelRef = { current: label }
    const first = vi.fn()
    const second = vi.fn()
    const onTarget = vi.fn()
    const labels = { lamp: 'Lamp' }
    const { rerender } = render(
      <HitProxies
        active
        labels={labels}
        onTarget={onTarget}
        onAction={first}
        labelRef={labelRef}
      />,
    )
    const handlers = seen.props.onPointerMove
    seen.props.onPointerMove(ev('lamp'))
    expect(label.style.display).toBe('block')
    rerender(
      <HitProxies
        active
        labels={labels}
        onTarget={onTarget}
        onAction={second}
        labelRef={labelRef}
      />,
    )
    // The same handlers, no cleanup: the hover is still up.
    expect(seen.props.onPointerMove).toBe(handlers)
    expect(label.style.display).toBe('block')
    expect(document.body.style.cursor).toBe('pointer')
    seen.props.onClick(ev('lamp'))
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledWith('lamp')
    expect(onTarget).not.toHaveBeenCalled()
  })

  it('builds no lamp proxy without onAction', () => {
    const { rerender } = render(
      <HitProxies
        active
        labels={{}}
        onTarget={() => {}}
        labelRef={{ current: null }}
      />,
    )
    const names = () => seen.props.object.children.map((m) => m.name)
    expect(names()).not.toContain('hit-lamp')
    expect(names()).toContain('hit-tv')
    rerender(
      <HitProxies
        active
        labels={{}}
        onTarget={() => {}}
        onAction={() => {}}
        labelRef={{ current: null }}
      />,
    )
    expect(names()).toContain('hit-lamp')
  })
})
