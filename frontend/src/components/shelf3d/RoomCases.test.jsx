import { StrictMode } from 'react'
import { act, render } from '@testing-library/react'
import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'

const frames = vi.hoisted(() => ({
  callbacks: [],
  invalidate: null,
  scene: null,
}))

vi.mock('@react-three/fiber', () => ({
  useFrame: (cb) => {
    frames.callbacks.push(cb)
  },
  useThree: (select) =>
    select({
      invalidate: frames.invalidate,
      scene: frames.scene,
      gl: { info: { render: { calls: 0, triangles: 0 } } },
    }),
}))
vi.mock('./useCoverTexture.js', () => ({ useCoverTexture: () => null }))

import { SelectionProvider, useShelfSelection } from './SelectionContext.jsx'
import {
  KeyLight,
  MovingCase,
  createCaseHandlers,
  sectionForClick,
} from './RoomCases.jsx'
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

describe('a click in the whole room', () => {
  const section = {
    id: 'platform-nintendo-64',
    label: 'Nintendo 64',
    count: 31,
  }
  const stand = rig.byId.get('g3')
  const easel = [...rig.byId.values()].find((e) => e.mode === 'face')

  it("goes to the case's section, not to select", () => {
    const actions = actionsSpy()
    const onSection = vi.fn()
    const h = createCaseHandlers({
      rig,
      actions,
      getSelected: () => null,
      sectionFor: () => section,
      onSection,
    })
    const e = event(onInstance('g3'))
    h.onClick(e)
    expect(onSection).toHaveBeenCalledWith('platform-nintendo-64')
    expect(actions.select).not.toHaveBeenCalled()
    expect(actions.unhover).toHaveBeenCalledWith('g3')
    expect(e.stopPropagation).toHaveBeenCalled()
  })

  it('still selects a case that has no section to go to', () => {
    const actions = actionsSpy()
    const onSection = vi.fn()
    const h = createCaseHandlers({
      rig,
      actions,
      getSelected: () => null,
      sectionFor: () => null,
      onSection,
    })
    h.onClick(event(onInstance('g3')))
    expect(actions.select).toHaveBeenCalledWith('g3')
    expect(onSection).not.toHaveBeenCalled()
  })

  it('routes only a bookcase case, in the room, on a desktop with zoom', () => {
    const sections = [{ ...section, ids: ['g3'] }]
    const base = {
      entry: stand,
      sections,
      target: null,
      staged: false,
      zoom: true,
    }
    expect(sectionForClick(base)).toBe(sections[0])
    expect(sectionForClick({ ...base, target: 'tv' })).toBe(sections[0])
    // Inside a section, or the whole bookcase: the click selects.
    expect(sectionForClick({ ...base, target: section.id })).toBeNull()
    expect(sectionForClick({ ...base, target: 'all' })).toBeNull()
    expect(sectionForClick({ ...base, staged: true })).toBeNull()
    expect(sectionForClick({ ...base, zoom: false })).toBeNull()
    // The easel's case selects directly.
    expect(easel).toBeDefined()
    expect(sectionForClick({ ...base, entry: easel })).toBeNull()
  })

  it('names the section above the pointer, and the game inside a section', () => {
    const el = document.createElement('div')
    const label = {
      show: vi.fn((text) => {
        el.textContent = text
      }),
      hide: vi.fn(),
    }
    const actions = actionsSpy()
    let route = section
    const h = createCaseHandlers({
      rig,
      actions,
      getSelected: () => null,
      sectionFor: () => route,
      label,
    })
    h.onPointerOver(event(onInstance('g3')))
    expect(label.show.mock.calls[0][0]).toBe('Nintendo 64 · 31')
    route = null
    h.onPointerMove(event(onInstance('g3')))
    expect(label.show.mock.calls[1][0]).toBe('Game 3')
    h.onPointerOut(event(onInstance('g3')))
    expect(label.hide).toHaveBeenCalled()
  })

  it('hides the hover label when a click selects a case', () => {
    const label = { show: vi.fn(), hide: vi.fn() }
    const actions = actionsSpy()
    const h = createCaseHandlers({
      rig,
      actions,
      getSelected: () => null,
      sectionFor: () => null,
      label,
    })
    h.onClick(event(onInstance('g3')))
    expect(label.hide).toHaveBeenCalled()
    expect(actions.select).toHaveBeenCalledWith('g3')
  })

  it('shows no label while a case is selected', () => {
    const label = { show: vi.fn(), hide: vi.fn() }
    const h = createCaseHandlers({
      rig,
      actions: actionsSpy(),
      getSelected: () => 'g2',
      label,
    })
    h.onPointerOver(event(onInstance('g3')))
    h.onPointerMove(event(onInstance('g3')))
    expect(label.show).not.toHaveBeenCalled()
  })
})

describe('MovingCase', () => {
  const state = {
    camera: new THREE.PerspectiveCamera(17, 16 / 9, 6, 140),
    size: { width: 1280, height: 720 },
  }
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

  it('waits for the camera: fly stays 0 while held, then the case comes out', () => {
    frames.invalidate = vi.fn()
    let held = true
    const { show } = mount({
      active: true,
      selected: true,
      holdFly: () => held,
    })
    for (let i = 0; i < 60; i++) frame(1 / 60)
    expect(show.current.size).toBe(0)
    held = false
    for (let i = 0; i < 90; i++) frame(1 / 60)
    expect(show.current.get('g7').fly).toBeGreaterThan(0.99)
  })

  it('a case already out stays out when the camera moves again', () => {
    frames.invalidate = vi.fn()
    let held = false
    const { show } = mount({
      active: true,
      selected: true,
      holdFly: () => held,
    })
    for (let i = 0; i < 90; i++) frame(1 / 60)
    held = true
    for (let i = 0; i < 30; i++) frame(1 / 60)
    expect(show.current.get('g7').fly).toBeGreaterThan(0.99)
  })

  it('cuts under reduced motion once released', () => {
    frames.invalidate = vi.fn()
    const { show } = mount({
      active: true,
      selected: true,
      reduced: true,
      holdFly: () => false,
    })
    frame(1 / 60)
    expect(show.current.get('g7').fly).toBe(1)
  })

  it('hit-tests hover at the home slot until selected (#1264)', () => {
    frames.invalidate = vi.fn()
    const proxy = vi.spyOn(rig, 'createHoverProxy')
    const moving = vi.spyOn(rig, 'createMovingCase')
    const show = { current: new Map() }
    const view = mount({ selected: false, show })
    const { group } = moving.mock.results[0].value
    const hover = proxy.mock.results[0].value
    // A no-op raycast is the mark of "not hit-tested".
    const meshHit = () =>
      group.children[0].raycast === THREE.Mesh.prototype.raycast
    expect(meshHit()).toBe(false)
    expect(hover.mesh.raycast).toBe(THREE.Mesh.prototype.raycast)
    view.rerender(
      <MovingCase
        rig={rig}
        entry={rig.byId.get('g7')}
        item={items[7]}
        active
        selected
        reduced={false}
        covers={null}
        show={show}
        onRest={vi.fn()}
        handlers={null}
      />,
    )
    expect(meshHit()).toBe(true)
    expect(hover.mesh.raycast).not.toBe(THREE.Mesh.prototype.raycast)
    proxy.mockRestore()
    moving.mockRestore()
  })

  it('places the proxy in the world at once, before any render (#1264)', () => {
    frames.invalidate = vi.fn()
    const proxy = vi.spyOn(rig, 'createHoverProxy')
    mount()
    const { mesh } = proxy.mock.results[0].value
    const at = new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld)
    expect(at.x).toBeCloseTo(rig.byId.get('g7').home[0])
    proxy.mockRestore()
  })

  it('moves the proxy to the recess when a search dims the case (#1264)', () => {
    frames.invalidate = vi.fn()
    const proxy = vi.spyOn(rig, 'createHoverProxy')
    mount()
    const { mesh } = proxy.mock.results[0].value
    const z0 = mesh.position.z
    const entry = rig.byId.get('g7')
    entry.matched = false
    frame(1 / 60)
    entry.matched = true
    expect(mesh.position.z).toBeLessThan(z0)
    proxy.mockRestore()
  })

  it('frees the hover proxy on unmount (#1264)', () => {
    frames.invalidate = vi.fn()
    const proxy = vi.spyOn(rig, 'createHoverProxy')
    const { unmount } = mount()
    const { mesh } = proxy.mock.results[0].value
    const freed = vi.fn()
    mesh.geometry.addEventListener('dispose', freed)
    unmount()
    expect(freed).toHaveBeenCalled()
    proxy.mockRestore()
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

describe('KeyLight', () => {
  it('leaves a live light in the scene after StrictMode mounts it twice', () => {
    frames.scene = new THREE.Scene()
    const { unmount } = render(
      <StrictMode>
        <KeyLight show={{ current: new Map() }} />
      </StrictMode>,
    )
    expect(frames.scene.children).toHaveLength(1)
    unmount()
    expect(frames.scene.children).toHaveLength(0)
  })
})
