import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { pickAtPoint, runAction } from './useCaseTouch.js'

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
