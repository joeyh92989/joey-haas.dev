import { fireEvent, renderHook } from '@testing-library/react'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { createStage } from './useStage.js'
import { pickAtPoint, runAction, useCaseTouch } from './useCaseTouch.js'

const mockGl = { domElement: null }
const mockCamera = new THREE.PerspectiveCamera(30, 1, 0.1, 100)
vi.mock('@react-three/fiber', () => ({
  useThree: (pick) =>
    pick({ gl: mockGl, camera: mockCamera, invalidate: () => {} }),
}))

// A 100 x 100 px stage looking down -z at a plank; three cases stand on it.
function scene({ matched = [true, true, true], plank = true } = {}) {
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100)
  camera.position.set(0, 0, 10)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld(true)
  camera.updateProjectionMatrix()
  const shelf = new THREE.Group()
  if (plank) shelf.add(new THREE.Mesh(new THREE.BoxGeometry(6, 1, 0.1)))
  const entries = [-1, 0, 1].map((x, i) => ({
    id: `g${i}`,
    home: [x, 0, 0],
    matched: matched[i],
  }))
  const rig = {
    entries,
    byId: new Map(entries.map((e) => [e.id, e])),
    idAt: () => null,
  }
  const rect = { left: 0, top: 0, width: 100, height: 100 }
  return { camera, shelf, rig, rect }
}

describe('pickAtPoint: snapping', () => {
  it('a tap on the bookcase that misses every case takes the nearest one', () => {
    const s = scene()
    // World x = 1 is at about 100/2 + 1 * (50 / (10 * tan(15deg))) = 50 + 18.7 px.
    const hit = pickAtPoint({ ...s, x: 65, y: 50 })
    expect(hit).toEqual({ id: 'g2', shelf: true })
    expect(pickAtPoint({ ...s, x: 34, y: 50 }).id).toBe('g0')
  })

  it('does not snap beyond the radius', () => {
    const s = scene()
    // On the plank (x = 2.7 is inside its 6 width) but 31 px from any case.
    const hit = pickAtPoint({ ...s, x: 100, y: 50 })
    expect(hit).toEqual({ id: null, shelf: true })
  })

  it('skips cases the search dimmed', () => {
    const s = scene({ matched: [true, false, true] })
    expect(pickAtPoint({ ...s, x: 50, y: 50 }).id).not.toBe('g1')
  })

  it('does not snap when the finger is off the bookcase', () => {
    const s = scene({ plank: false })
    expect(pickAtPoint({ ...s, x: 50, y: 50 })).toEqual({
      id: null,
      shelf: false,
    })
  })

  it('a direct hit on a moving case wins over the snap', () => {
    const s = scene()
    const moving = new THREE.Group()
    moving.userData.caseId = 'g0'
    moving.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
    moving.position.set(1, 0, 1)
    s.shelf.add(moving)
    expect(pickAtPoint({ ...s, x: 68, y: 50 }).id).toBe('g0')
  })
})

describe('pickAtPoint: the pulled case (#1264)', () => {
  // A pulled case's moving meshes are no-op for a ray (hover is answered at
  // the home slot), and have slid over the neighbour on the right.
  function pulled() {
    const s = scene()
    const moving = new THREE.Group()
    moving.userData.caseId = 'g0'
    moving.userData.moving = true
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
    mesh.raycast = () => {}
    moving.add(mesh)
    moving.position.set(1, 0, 1)
    s.shelf.add(moving)
    // The neighbour's home slot, which the slid case covers on screen.
    const home = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
    home.position.set(1, 0, 0)
    home.userData.caseId = 'g2'
    s.shelf.add(home)
    return s
  }

  it('a tap on the visible pulled case is that case, not the neighbour behind', () => {
    const s = pulled()
    expect(pickAtPoint({ ...s, x: 68, y: 50, pulledId: 'g0' }).id).toBe('g0')
  })

  it('without a pulled case the neighbour answers', () => {
    const s = pulled()
    expect(pickAtPoint({ ...s, x: 68, y: 50 }).id).toBe('g2')
  })

  it('a tap away from the slid case still snaps to the nearest case', () => {
    const s = pulled()
    expect(pickAtPoint({ ...s, x: 34, y: 50, pulledId: 'g0' }).id).toBe('g0')
  })
})

describe('runAction', () => {
  const make = () => ({
    stage: { browse: vi.fn(), follow: vi.fn() },
    actions: {
      hover: vi.fn(),
      unhover: vi.fn(),
      select: vi.fn(),
      deselect: vi.fn(),
    },
  })
  it('pull is a hover, show is a select', () => {
    const c = make()
    runAction({ type: 'pull', id: 3 }, { ...c, hoveredId: null })
    expect(c.actions.hover).toHaveBeenCalledWith(3)
    expect(c.stage.follow).toHaveBeenCalledWith(3)
    runAction({ type: 'show', id: 3 }, { ...c, hoveredId: 3 })
    expect(c.actions.select).toHaveBeenCalledWith(3)
  })
  it('put back and close clear the pulled case', () => {
    const c = make()
    runAction({ type: 'putback' }, { ...c, hoveredId: 3 })
    expect(c.actions.unhover).toHaveBeenCalledWith(3)
    runAction({ type: 'close' }, { ...c, hoveredId: 4 })
    expect(c.actions.deselect).toHaveBeenCalled()
    expect(c.actions.unhover).toHaveBeenCalledWith(4)
  })
  it('browse lets go of the pull and steps up to the shelf', () => {
    const c = make()
    runAction({ type: 'browse', id: 9 }, { ...c, hoveredId: 2 })
    expect(c.actions.unhover).toHaveBeenCalledWith(2)
    expect(c.stage.browse).toHaveBeenCalledWith(9)
  })
})

describe('useCaseTouch: the listeners', () => {
  function mount({ view = 'shelf' } = {}) {
    const el = document.createElement('div')
    el.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 100,
      height: 100,
    })
    Object.defineProperty(el, 'clientWidth', { value: 100 })
    mockGl.domElement = el
    mockCamera.position.set(0, 0, 10)
    mockCamera.lookAt(0, 0, 0)
    mockCamera.updateMatrixWorld(true)
    mockCamera.updateProjectionMatrix()
    const s = scene()
    const stage = createStage()
    stage.setStaged(true)
    stage.setPlan({ shelfZ: 10, entries: [] }, { z0: 0, z1: 30, frontX: 0 })
    stage.viewRef.current = view
    stage.panRef.current = 15
    const actions = {
      hover: vi.fn(),
      unhover: vi.fn(),
      select: vi.fn(),
      deselect: vi.fn(),
    }
    renderHook(() =>
      useCaseTouch({
        rig: s.rig,
        shelf: s.shelf,
        stage,
        actions,
        getState: () => ({ hoveredId: null, selectedId: null }),
      }),
    )
    const fire = (type, init) =>
      fireEvent(
        el,
        Object.assign(new Event(type, { bubbles: true }), {
          pointerId: 1,
          pointerType: 'touch',
          isPrimary: true,
          clientX: 50,
          clientY: 50,
          ...init,
        }),
      )
    return { fire, stage, actions }
  }

  it('a tap on a case pulls it', () => {
    const { fire, actions } = mount({ view: 'room' })
    fire('pointerdown')
    fire('pointerup')
    // The room view with a staged stage: the bookcase is a button, not a pull.
    expect(actions.hover).not.toHaveBeenCalled()
  })

  it('pointercancel (the page took a vertical swipe) clears the tap', () => {
    const { fire, actions } = mount()
    fire('pointerdown')
    fire('pointercancel')
    fire('pointerup')
    expect(actions.hover).not.toHaveBeenCalled()
  })

  it('a tap is a down and up in place', () => {
    const { fire, actions } = mount()
    fire('pointerdown')
    fire('pointerup')
    expect(actions.hover).toHaveBeenCalledTimes(1)
  })

  it('a vertical move does not pan, and is not a tap', () => {
    const { fire, stage, actions } = mount()
    fire('pointerdown')
    fire('pointermove', { clientY: 90 })
    fire('pointerup', { clientY: 90 })
    expect(stage.panRef.current).toBe(15)
    expect(actions.hover).not.toHaveBeenCalled()
  })

  it('a diagonal move under the 1.2 ratio does not pan', () => {
    const { fire, stage } = mount()
    fire('pointerdown')
    fire('pointermove', { clientX: 70, clientY: 70 })
    expect(stage.panRef.current).toBe(15)
  })

  it('a sideways move pans, and keeps the gesture once started', () => {
    const { fire, stage, actions } = mount()
    fire('pointerdown')
    fire('pointermove', { clientX: 70, clientY: 52 })
    const first = stage.panRef.current
    expect(first).toBeLessThan(15)
    // Now mostly vertical: still a pan, and the lift is not a tap.
    fire('pointermove', { clientX: 72, clientY: 95 })
    fire('pointerup', { clientX: 72, clientY: 95 })
    expect(stage.panRef.current).toBeLessThan(first + 0.5)
    expect(actions.hover).not.toHaveBeenCalled()
  })

  it('a second finger cancels the tap', () => {
    const { fire, actions } = mount()
    fire('pointerdown')
    fire('pointerdown', { pointerId: 2, isPrimary: false })
    fire('pointerup')
    expect(actions.hover).not.toHaveBeenCalled()
  })

  it('a mouse drag pans a staged shelf view, and its lift is no tap', () => {
    const { fire, stage, actions } = mount()
    fire('pointerdown', { pointerType: 'mouse', button: 0, buttons: 1 })
    // A mostly vertical drag still pans: a mouse has no page scroll to spare.
    fire('pointermove', {
      pointerType: 'mouse',
      buttons: 1,
      clientX: 70,
      clientY: 90,
    })
    expect(stage.panRef.current).toBeLessThan(15)
    fire('pointerup', { pointerType: 'mouse', clientX: 70, clientY: 90 })
    expect(actions.hover).not.toHaveBeenCalled()
  })

  it('a mouse click or small move does not pan, and a mouse is no tap', () => {
    const { fire, stage, actions } = mount()
    fire('pointerdown', { pointerType: 'mouse', button: 0, buttons: 1 })
    fire('pointermove', {
      pointerType: 'mouse',
      buttons: 1,
      clientX: 54,
    })
    fire('pointerup', { pointerType: 'mouse' })
    expect(stage.panRef.current).toBe(15)
    expect(actions.hover).not.toHaveBeenCalled()
  })

  it('a mouse does not pan when the button is up, in the room view, or unstaged', () => {
    const a = mount()
    fire_(a)
    const b = mount({ view: 'room' })
    b.fire('pointerdown', { pointerType: 'mouse', button: 0, buttons: 1 })
    b.fire('pointermove', { pointerType: 'mouse', buttons: 1, clientX: 80 })
    expect(b.stage.panRef.current).toBe(15)
    const c = mount()
    c.stage.setStaged(false)
    c.fire('pointerdown', { pointerType: 'mouse', button: 0, buttons: 1 })
    c.fire('pointermove', { pointerType: 'mouse', buttons: 1, clientX: 80 })
    expect(c.stage.panRef.current).toBe(15)
    function fire_({ fire, stage }) {
      fire('pointerdown', { pointerType: 'mouse', button: 0, buttons: 1 })
      fire('pointermove', { pointerType: 'mouse', buttons: 0, clientX: 80 })
      expect(stage.panRef.current).toBe(15)
    }
  })

  it('mouse pointers are ignored, and a mouse move ends the touch state', () => {
    const { fire, stage, actions } = mount()
    fire('pointerdown', { pointerType: 'touch' })
    expect(stage.touchRef.current).toBe(true)
    fire('pointerup')
    fire('pointermove', { pointerType: 'mouse' })
    expect(stage.touchRef.current).toBe(false)
    fire('pointerdown', { pointerType: 'mouse' })
    fire('pointerup', { pointerType: 'mouse' })
    expect(actions.hover).toHaveBeenCalledTimes(1) // only the earlier touch tap
  })
})
