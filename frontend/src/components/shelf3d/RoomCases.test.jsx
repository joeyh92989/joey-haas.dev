import { act, render } from '@testing-library/react'
import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'

const frames = vi.hoisted(() => ({ callbacks: [], invalidate: null }))

vi.mock('@react-three/fiber', () => ({
  useFrame: (cb) => {
    frames.callbacks.push(cb)
  },
  useThree: (select) =>
    select({
      invalidate: frames.invalidate,
      gl: { info: { render: { calls: 0, triangles: 0 } } },
    }),
}))
vi.mock('./useCoverTexture.js', () => ({ useCoverTexture: () => null }))

import { SelectionProvider, useShelfSelection } from './SelectionContext.jsx'
import { MovingCase, createCaseHandlers } from './RoomCases.jsx'
import { buildCaseRig } from './room/caseShells.js'
import { planBookcase } from './room/buildBookcase.js'
import { restPose } from './room/caseShells.js'

const PLATFORMS = ['Nintendo Switch', 'Nintendo Switch 2', 'Nintendo 64']
const items = Array.from({ length: 30 }, (_, i) => ({
  id: `g${i}`,
  title: `Game ${i}`,
  platform: PLATFORMS[i % 3],
  status: i === 4 ? 'active' : 'backlog',
}))
const rig = buildCaseRig({ plan: planBookcase(items) })

afterEach(() => {
  frames.callbacks.length = 0
})

function actionsSpy() {
  return {
    hover: vi.fn(),
    unhover: vi.fn(),
    select: vi.fn(),
    deselect: vi.fn(),
  }
}
const event = (extra = {}) => ({ stopPropagation: vi.fn(), delta: 0, ...extra })
const onInstance = (id) => {
  const { mesh, instanceId } = rig.instanceOf(id)
  return { object: mesh, instanceId, eventObject: mesh }
}
const onMoving = (id) => {
  const group = new THREE.Group()
  group.userData.caseId = id
  return { object: new THREE.Mesh(), eventObject: group }
}

describe('createCaseHandlers', () => {
  it('hovers an instance and unhovers it', () => {
    const actions = actionsSpy()
    const h = createCaseHandlers({ rig, actions, getSelected: () => null })
    h.onPointerOver(event(onInstance('g1')))
    expect(actions.hover).toHaveBeenCalledWith('g1')
    h.onPointerOut(event(onInstance('g1')))
    expect(actions.unhover).toHaveBeenCalledWith('g1')
  })

  it('hovers nothing while a case is selected', () => {
    const actions = actionsSpy()
    const h = createCaseHandlers({ rig, actions, getSelected: () => 'g2' })
    h.onPointerOver(event(onInstance('g1')))
    expect(actions.hover).not.toHaveBeenCalled()
  })

  it('keeps the hover when the hidden instance of a moving case reports "out"', () => {
    const actions = actionsSpy()
    const h = createCaseHandlers({ rig, actions, getSelected: () => null })
    rig.setHidden('g1', true)
    h.onPointerOut(event(onInstance('g1')))
    expect(actions.unhover).not.toHaveBeenCalled()
    // the moving meshes answer for the pointer
    h.onPointerOver(event(onMoving('g1')))
    expect(actions.hover).toHaveBeenCalledWith('g1')
    h.onPointerOut(event(onMoving('g1')))
    expect(actions.unhover).toHaveBeenCalledWith('g1')
    rig.setHidden('g1', false)
  })

  it('selects on a click, on an instance or a moving case, and ignores a drag', () => {
    const actions = actionsSpy()
    const h = createCaseHandlers({ rig, actions, getSelected: () => null })
    h.onClick(event(onInstance('g3')))
    h.onClick(event(onMoving('g3')))
    expect(actions.select).toHaveBeenCalledTimes(2)
    h.onClick(event({ ...onInstance('g5'), delta: 9 }))
    expect(actions.select).toHaveBeenCalledTimes(2)
    expect(actions.deselect).not.toHaveBeenCalled()
  })

  it('does not deselect on a click on the selected case', () => {
    const actions = actionsSpy()
    const h = createCaseHandlers({ rig, actions, getSelected: () => 'g3' })
    h.onClick(event(onMoving('g3')))
    expect(actions.select).toHaveBeenCalledWith('g3')
    expect(actions.deselect).not.toHaveBeenCalled()
  })

  it('treats a dimmed case as empty space', () => {
    const actions = actionsSpy()
    const h = createCaseHandlers({ rig, actions, getSelected: () => null })
    rig.setMatched(new Set(['g1']))
    h.onPointerOver(event(onInstance('g2')))
    expect(actions.hover).not.toHaveBeenCalled()
    h.onClick(event(onInstance('g2')))
    expect(actions.deselect).toHaveBeenCalled()
    expect(actions.select).not.toHaveBeenCalled()
    h.onClick(event(onInstance('g1')))
    expect(actions.select).toHaveBeenCalledWith('g1')
    rig.setMatched(null)
  })
})

describe('selection through the provider', () => {
  function Probe({ out }) {
    Object.assign(out, useShelfSelection())
    return null
  }
  it('Escape deselects, and another pick (Previous/Next) moves the selection', () => {
    const out = {}
    render(
      <SelectionProvider>
        <Probe out={out} />
      </SelectionProvider>,
    )
    const h = createCaseHandlers({
      rig,
      actions: out,
      getSelected: () => out.selectedId,
    })
    act(() => h.onClick(event(onInstance('g3'))))
    expect(out.selectedId).toBe('g3')
    act(() => out.select('g6'))
    expect(out.selectedId).toBe('g6')
    act(() =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
    )
    expect(out.selectedId).toBeNull()
  })

  it('selects a dimmed case from the list, and it comes home dimmed, without a jump', () => {
    rig.setMatched(new Set(['g1']))
    const entry = rig.byId.get('g2')
    const before = entry.position.clone()
    rig.setHidden('g2', true)
    rig.setHidden('g2', false)
    expect(entry.position.distanceTo(before)).toBeLessThan(1e-9)
    const p = new THREE.Vector3()
    restPose(
      entry,
      { pop: 0, matched: entry.matched },
      p,
      new THREE.Quaternion(),
    )
    expect(p.distanceTo(before)).toBeLessThan(1e-9)
    rig.setMatched(null)
  })
})

describe('MovingCase', () => {
  const state = { camera: new THREE.PerspectiveCamera(17, 16 / 9, 6, 140) }
  function mount(props) {
    const show = { current: new Map() }
    const onRest = vi.fn()
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const view = render(
      <MovingCase
        rig={rig}
        entry={rig.byId.get('g7')}
        item={items[7]}
        active
        selected={false}
        reduced={false}
        covers={null}
        show={show}
        onRest={onRest}
        handlers={null}
        {...props}
      />,
    )
    spy.mockRestore()
    return { ...view, onRest, show }
  }
  const frame = (dt) => act(() => frames.callbacks.at(-1)(state, dt))

  it('asks for frames while the spring moves and stops at rest', () => {
    frames.invalidate = vi.fn()
    mount()
    frames.invalidate.mockClear()
    let guard = 0
    let last = 0
    while (guard++ < 400) {
      frames.invalidate.mockClear()
      frame(1 / 60)
      last = frames.invalidate.mock.calls.length
      if (last === 0) break
    }
    expect(guard).toBeGreaterThan(5)
    expect(guard).toBeLessThan(400)
    expect(last).toBe(0)
    // at rest, further frames ask for nothing
    frame(1 / 60)
    expect(frames.invalidate).not.toHaveBeenCalled()
  })

  it('snaps under reduced motion: one frame to rest', () => {
    frames.invalidate = vi.fn()
    mount({ reduced: true })
    frames.invalidate.mockClear()
    frame(1 / 60)
    expect(frames.invalidate).not.toHaveBeenCalled()
  })

  it('reports rest once when it is back home and not hovered', () => {
    frames.invalidate = vi.fn()
    const { onRest } = mount({ active: false, reduced: true })
    frame(1 / 60)
    frame(1 / 60)
    frame(1 / 60)
    expect(onRest).toHaveBeenCalledTimes(1)
  })

  it('hides the instance while mounted, and restores and frees it on unmount', () => {
    frames.invalidate = vi.fn()
    const { unmount } = mount()
    expect(rig.byId.get('g7').hidden).toBe(true)
    unmount()
    expect(rig.byId.get('g7').hidden).toBe(false)
  })
})

describe('disposal', () => {
  it('frees the rig and a moving case', () => {
    const own = buildCaseRig({ plan: planBookcase(items) })
    const geometry = own.spineMesh.geometry
    const freed = vi.fn()
    geometry.addEventListener('dispose', freed)
    const moving = own.createMovingCase(own.byId.get('g1'))
    expect(moving.group.children).toHaveLength(3)
    moving.dispose()
    expect(moving.group.children).toHaveLength(0)
    own.dispose()
    expect(freed).toHaveBeenCalled()
  })
})
