import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  TALLY_BOARD,
  TALLY_ROWS,
  buildTallyBoard,
  finishedOwnedLine,
  paintTallyFace,
} from './buildTallyBoard.js'

/** A 2D context that records what is drawn, so the paint can be read. */
function recorder() {
  const log = []
  const context = new Proxy(
    {},
    {
      get: (target, name) => {
        if (name in target) return target[name]
        return (...args) => log.push([name, ...args])
      },
      set: (target, name, value) => {
        target[name] = value
        return true
      },
    },
  )
  return { context, log, texts: () => log.filter((c) => c[0] === 'fillText') }
}

const figures = {
  owned: 109,
  finished: 58,
  finishedOwned: 58,
  finishedThisYear: 9,
}

describe('paintTallyFace', () => {
  it('writes each label and each figure', () => {
    const { context, texts } = recorder()
    paintTallyFace(context, figures, 'dark')
    const words = texts().map((c) => c[1])
    expect(words).toEqual([
      'OWNED',
      '109',
      'FINISHED',
      '58',
      '58 of 109 owned',
      'THIS YEAR',
      '9',
    ])
    expect(TALLY_ROWS.map(([word]) => word.toUpperCase())).toEqual([
      'OWNED',
      'FINISHED',
      'THIS YEAR',
    ])
  })

  it('draws the sub-line on the owned base, apart from the all-time figure', () => {
    const { context, texts } = recorder()
    paintTallyFace(context, { ...figures, finished: 64 }, 'dark')
    const words = texts().map((c) => c[1])
    expect(words).toContain('64')
    expect(words).toContain('58 of 109 owned')
  })

  it('leaves the sub-line off, and dashes a missing number', () => {
    for (const bad of [{ finishedOwned: null }, { owned: null }]) {
      const { context, texts } = recorder()
      paintTallyFace(context, { ...figures, ...bad }, 'dark')
      expect(texts().some((c) => /of .* owned/.test(c[1]))).toBe(false)
      if ('owned' in bad) expect(texts()[1][1]).toBe('–')
    }
    expect(finishedOwnedLine(null)).toBeNull()
    expect(finishedOwnedLine(figures)).toBe('58 of 109 owned')
  })

  it('draws dashes before the figures arrive', () => {
    const { context, texts } = recorder()
    paintTallyFace(context, null, 'dark')
    expect(texts().filter((c) => c[1] === '–')).toHaveLength(3)
    expect(texts()).toHaveLength(6)
  })
})

describe('buildTallyBoard', () => {
  let rec
  beforeEach(() => {
    rec = recorder()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      rec.context,
    )
  })
  afterEach(() => vi.restoreAllMocks())

  const meshes = (group) => {
    const found = []
    group.traverse((o) => o.isMesh && found.push(o))
    return found
  }

  it('is two meshes and 14 triangles, on the right wall, facing into the room', () => {
    const { group } = buildTallyBoard()
    const all = meshes(group)
    expect(all).toHaveLength(2)
    const tris = all.reduce((n, m) => {
      const g = m.geometry
      return n + (g.index ? g.index.count : g.attributes.position.count) / 3
    }, 0)
    expect(tris).toBe(14)
    const face = all.find((m) => m.name === 'tallyFace')
    expect(face.position.x).toBeLessThan(TALLY_BOARD.x)
    // The face's normal points to -x, where the camera is.
    const normal = new THREE.Vector3(0, 0, 1).applyEuler(face.rotation)
    expect(normal.x).toBeCloseTo(-1)
    expect(group.position.x).toBe(0)
  })

  it('is never a pick target', () => {
    const { group } = buildTallyBoard()
    group.updateMatrixWorld(true)
    const ray = new THREE.Raycaster(
      new THREE.Vector3(0, TALLY_BOARD.y, TALLY_BOARD.z),
      new THREE.Vector3(1, 0, 0),
    )
    expect(ray.intersectObjects(group.children, true)).toEqual([])
  })

  it('repaints only when the numbers or the theme change', () => {
    const board = buildTallyBoard()
    expect(board.paint(figures, 'dark')).toBe(true)
    const drawn = rec.texts().length
    expect(board.paint({ ...figures }, 'dark')).toBe(false)
    expect(rec.texts()).toHaveLength(drawn)
    expect(board.paint({ ...figures, finishedOwned: 57 }, 'dark')).toBe(true)
    expect(board.paint({ ...figures, owned: 110 }, 'dark')).toBe(true)
    expect(board.paint({ ...figures, owned: 110 }, 'light')).toBe(true)
    expect(board.paints()).toBe(4)
    expect(rec.texts().map((c) => c[1])).toContain('110')
  })

  it('paints dashes for null figures, and force repaints past the dedupe', () => {
    const board = buildTallyBoard()
    expect(board.paint(null, 'dark')).toBe(true)
    expect(rec.texts().filter((c) => c[1] === '–')).toHaveLength(3)
    expect(board.paint(null, 'dark')).toBe(false)
    expect(board.paint(null, 'dark', true)).toBe(true)
    expect(board.paints()).toBe(2)
  })

  it('marks the texture for upload on a paint', () => {
    const board = buildTallyBoard()
    const face = meshes(board.group).find((m) => m.name === 'tallyFace')
    const texture = face.material.map
    const before = texture.version
    board.paint(figures, 'dark')
    expect(texture.version).toBeGreaterThan(before)
  })

  it('disposes its geometry, materials and texture', () => {
    const board = buildTallyBoard()
    const spies = []
    board.group.traverse((o) => {
      if (!o.isMesh) return
      spies.push(
        vi.spyOn(o.geometry, 'dispose'),
        vi.spyOn(o.material, 'dispose'),
      )
      if (o.material.map) spies.push(vi.spyOn(o.material.map, 'dispose'))
    })
    board.dispose()
    expect(spies).toHaveLength(5)
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1)
  })
})
