import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import * as proxies from './hitProxies.js'
import {
  ACTION_PROXIES,
  PROP_BOXES,
  buildHitProxies,
  createLabel,
  createProxyHandlers,
  proxyEntries,
  proxyIdOf,
} from './hitProxies.js'
import { VIEWS, WANT_AT } from './targets.js'

const entries = proxyEntries()

describe('proxyEntries', () => {
  it('has a proxy for the TV, the console, the tally board, the want box and the lamp only', () => {
    expect(entries.map((e) => e.id)).toEqual([
      'tv',
      'n64',
      'board',
      'want',
      'lamp',
    ])
    expect(entries.map((e) => e.id)).toEqual(Object.keys(PROP_BOXES))
  })

  it('has none for the Switch dock, the snow scene, the rug or the bookcase', () => {
    const ids = entries.map((e) => e.id)
    for (const id of ['dock', 'hoth', 'rug']) expect(ids).not.toContain(id)
    expect(ids.some((id) => id.startsWith('platform-'))).toBe(false)
  })
})

describe('the proxies are hit by a ray and never drawn', () => {
  const group = new THREE.Group()
  const built = buildHitProxies(entries, group)
  group.updateMatrixWorld(true)

  it('draws nothing: every proxy is invisible, with no colour or depth write', () => {
    expect(built.meshes.length).toBeGreaterThan(entries.length - 1)
    for (const mesh of built.meshes) {
      expect(mesh.visible).toBe(false)
      expect(mesh.material.colorWrite).toBe(false)
      expect(mesh.material.depthWrite).toBe(false)
    }
  })

  function camera() {
    const v = VIEWS.room
    const D = 36
    const aspect = 1.6
    const a = (v.a * Math.PI) / 180
    const p = (v.pitch * Math.PI) / 180
    const t = new THREE.Vector3(v.tx, v.ty, v.tz)
    const cam = new THREE.PerspectiveCamera(
      (2 * Math.atan(v.halfW / D / aspect) * 180) / Math.PI,
      aspect,
      6,
      140,
    )
    cam.position.set(
      t.x - Math.cos(a) * Math.cos(p) * D,
      t.y + Math.sin(p) * D,
      t.z + Math.sin(a) * Math.cos(p) * D,
    )
    cam.lookAt(t)
    cam.updateMatrixWorld()
    cam.updateProjectionMatrix()
    return cam
  }
  const hit = (x, y, z) => {
    const cam = camera()
    const ndc = new THREE.Vector3(x, y, z).project(cam)
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), cam)
    return ray.intersectObjects(group.children, false)
  }

  it('an invisible mesh is raycast, nearest first', () => {
    const first = hit(4.5, 0.7, 6.0)[0]
    expect(first.object.visible).toBe(false)
    expect(proxyIdOf(first.object)).toBe('n64')
  })

  it('finds the TV, and leaves the dock, the rug and the snow scene unhit', () => {
    expect(proxyIdOf(hit(4.0, 6.0, 2.0)[0].object)).toBe('tv')
    for (const point of [
      [0.7, 5.2, 3.2],
      [0.6, 0.3, 6.5],
    ]) {
      const ids = hit(...point).map((h) => proxyIdOf(h.object))
      for (const id of ['dock', 'hoth', 'rug']) expect(ids).not.toContain(id)
    }
  })

  it('finds the tally board on the right wall', () => {
    expect(proxyIdOf(hit(10.9, 3.4, 12.5)[0].object)).toBe('board')
  })

  it('finds the want box on the floor, from above and from the camera side', () => {
    expect(proxyIdOf(hit(WANT_AT.x, 1.0, WANT_AT.z)[0].object)).toBe('want')
  })

  it('finds the lamp, an action proxy, over the side table', () => {
    expect(proxyIdOf(hit(-6.1, 6.2, 4.0)[0].object)).toBe('lamp')
    expect(ACTION_PROXIES.has('lamp')).toBe(true)
    expect(ACTION_PROXIES.has('tv')).toBe(false)
  })

  it('misses the empty floor', () => {
    expect(hit(8.2, 0.2, 13.5)).toEqual([])
  })

  it('dispose takes the proxies out of the group', () => {
    const g = new THREE.Group()
    const b = buildHitProxies(entries, g)
    expect(g.children.length).toBeGreaterThan(0)
    b.dispose()
    expect(g.children).toHaveLength(0)
  })
})

describe('the hover cue', () => {
  it('has no corner brackets: no bracket mesh is built', () => {
    expect(proxies.buildBrackets).toBeUndefined()
    expect(proxies.bracketPositions).toBeUndefined()
    const group = new THREE.Group()
    const built = buildHitProxies(entries, group)
    expect(group.children.every((m) => m.isMesh)).toBe(true)
    expect(group.getObjectByName('hit-cue')).toBeUndefined()
    built.dispose()
  })
})

describe('createProxyHandlers', () => {
  function setup() {
    const label = document.createElement('div')
    const onTarget = vi.fn()
    const onAction = vi.fn()
    const handlers = createProxyHandlers({
      labels: { n64: 'N64', lamp: 'Lamp' },
      getLabel: () => label,
      onTarget,
      onAction,
    })
    const ev = (extra = {}) => ({
      object: { userData: { proxyId: 'n64' } },
      stopPropagation: vi.fn(),
      nativeEvent: { offsetX: 10, offsetY: 20 },
      delta: 0,
      ...extra,
    })
    return { label, onTarget, onAction, handlers, ev }
  }

  it('a hover takes the event, shows the label above the pointer, and sets the cursor', () => {
    const { handlers, ev, label } = setup()
    const e = ev()
    handlers.onPointerMove(e)
    expect(e.stopPropagation).toHaveBeenCalled()
    expect(label.textContent).toBe('N64')
    expect(label.style.display).toBe('block')
    // No stage and no size: centred on the pointer, 14 px above it.
    expect(label.style.transform).toBe('translate(10px, 6px)')
    expect(document.body.style.cursor).toBe('pointer')
  })

  it('the pointer leaving puts it all away', async () => {
    const { handlers, ev, label } = setup()
    handlers.onPointerMove(ev())
    handlers.onPointerOut()
    await Promise.resolve()
    expect(label.style.display).toBe('none')
    expect(document.body.style.cursor).toBe('')
  })

  it('an out followed by a move over a proxy (a face change) keeps the label', async () => {
    const { handlers, ev, label } = setup()
    handlers.onPointerMove(ev())
    handlers.onPointerOut()
    handlers.onPointerMove(ev())
    await Promise.resolve()
    expect(label.style.display).toBe('block')
  })

  it('rewrites the label when the text changes under the same proxy', () => {
    const label = document.createElement('div')
    const labels = { n64: 'N64, 7 games' }
    const handlers = createProxyHandlers({
      labels,
      getLabel: () => label,
      onTarget: vi.fn(),
    })
    const e = {
      object: { userData: { proxyId: 'n64' } },
      stopPropagation() {},
      nativeEvent: { offsetX: 10, offsetY: 10 },
    }
    handlers.onPointerMove(e)
    expect(label.textContent).toBe('N64, 7 games')
    labels.n64 = 'N64, 8 games'
    handlers.onPointerMove(e)
    expect(label.textContent).toBe('N64, 8 games')
  })

  it('centres the label above the pointer, clamped to the stage, and flips below at the top', () => {
    const stage = document.createElement('div')
    const label = document.createElement('div')
    stage.append(label)
    Object.defineProperty(stage, 'clientWidth', { value: 400 })
    Object.defineProperty(stage, 'clientHeight', { value: 300 })
    Object.defineProperty(label, 'offsetWidth', { value: 80 })
    Object.defineProperty(label, 'offsetHeight', { value: 24 })
    const handlers = createProxyHandlers({
      labels: { n64: 'N64' },
      getLabel: () => label,
      onTarget: vi.fn(),
    })
    const at = (offsetX, offsetY) =>
      handlers.onPointerMove({
        object: { userData: { proxyId: 'n64' } },
        stopPropagation() {},
        nativeEvent: { offsetX, offsetY },
      })
    at(100, 100)
    expect(label.style.transform).toBe('translate(60px, 62px)')
    at(395, 100)
    expect(label.style.transform).toBe('translate(320px, 62px)')
    at(5, 100)
    expect(label.style.transform).toBe('translate(0px, 62px)')
    at(100, 20)
    expect(label.style.transform).toBe('translate(60px, 34px)')
  })

  it('a click goes to the target and does not bubble to anything behind', () => {
    const { handlers, ev, onTarget } = setup()
    const e = ev()
    handlers.onClick(e)
    expect(e.stopPropagation).toHaveBeenCalled()
    expect(onTarget).toHaveBeenCalledWith('n64')
  })

  it('a lamp click calls onAction, not onTarget, and keeps the hover', () => {
    const { handlers, ev, onTarget, onAction, label } = setup()
    const lamp = () => ({ object: { userData: { proxyId: 'lamp' } } })
    handlers.onPointerMove(ev(lamp()))
    const e = ev(lamp())
    handlers.onClick(e)
    expect(e.stopPropagation).toHaveBeenCalled()
    expect(onAction).toHaveBeenCalledWith('lamp')
    expect(onTarget).not.toHaveBeenCalled()
    expect(document.body.style.cursor).toBe('pointer')
    expect(label.style.display).toBe('block')
  })

  it('a click on a target still clears the hover and calls onTarget, not onAction', () => {
    const { handlers, ev, onTarget, onAction, label } = setup()
    handlers.onPointerMove(ev())
    handlers.onClick(ev())
    expect(onTarget).toHaveBeenCalledWith('n64')
    expect(onAction).not.toHaveBeenCalled()
    expect(label.style.display).toBe('none')
  })

  it('a drag over the lamp does not switch it', () => {
    const { handlers, ev, onAction } = setup()
    handlers.onClick(
      ev({ object: { userData: { proxyId: 'lamp' } }, delta: 9 }),
    )
    expect(onAction).not.toHaveBeenCalled()
  })

  it('a drag is not a click', () => {
    const { handlers, ev, onTarget } = setup()
    handlers.onClick(ev({ delta: 9 }))
    expect(onTarget).not.toHaveBeenCalled()
  })

  it('ignores an object that is not a proxy', () => {
    const { handlers, onTarget } = setup()
    const e = { object: {}, stopPropagation: vi.fn(), delta: 0 }
    handlers.onClick(e)
    handlers.onPointerMove(e)
    expect(e.stopPropagation).not.toHaveBeenCalled()
    expect(onTarget).not.toHaveBeenCalled()
  })
})

describe('createLabel', () => {
  it('does nothing without an element', () => {
    const label = createLabel(() => null)
    expect(() => {
      label.show('x', { nativeEvent: { offsetX: 1, offsetY: 1 } })
      label.hide()
    }).not.toThrow()
  })
})
