import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { planBookcase } from './buildBookcase.js'
import {
  BRACKET_PASSES,
  BRACKET_SEGMENTS,
  PROP_BOXES,
  bracketPositions,
  buildBrackets,
  buildHitProxies,
  createProxyHandlers,
  proxyEntries,
  proxyIdOf,
  unionBox,
} from './hitProxies.js'
import { bookcaseSections, platformFirst } from './sections.js'
import { shelfBounds } from './stages.js'
import { VIEWS } from './targets.js'

const items = platformFirst([
  ...Array.from({ length: 40 }, (_, i) => ({
    id: `s${i}`,
    platform: 'Nintendo Switch',
  })),
  ...Array.from({ length: 20 }, (_, i) => ({
    id: `n${i}`,
    platform: 'Nintendo 64',
  })),
])
const plan = planBookcase(items)
const sections = bookcaseSections(plan)
const entries = proxyEntries(plan, sections)

describe('proxyEntries', () => {
  it('has a proxy for every prop and every section', () => {
    const ids = entries.map((e) => e.id)
    for (const id of [...Object.keys(PROP_BOXES), 'hoth']) {
      expect(ids).toContain(id)
    }
    for (const s of sections) expect(ids).toContain(s.id)
  })

  it('has one box per shelf a section stands on, in front of the cases', () => {
    const { frontX } = shelfBounds(plan)
    for (const s of sections) {
      const entry = entries.find((e) => e.id === s.id)
      expect(entry.boxes).toHaveLength(s.spans.length)
      for (const b of entry.boxes) expect(b[0]).toBeLessThan(frontX)
    }
  })

  it('has only the props before the bookcase is planned', () => {
    expect(proxyEntries(null, []).map((e) => e.id)).toEqual(
      Object.keys(PROP_BOXES),
    )
  })

  it('stops the snow scene short of the Playing game on the easel', () => {
    const withPlaying = planBookcase([
      ...items,
      { id: 'p', platform: 'Nintendo Switch', status: 'active' },
    ])
    const hoth = proxyEntries(withPlaying, []).find((e) => e.id === 'hoth')
    const z1 = shelfBounds(withPlaying).z1
    expect(hoth.boxes[0][5]).toBeLessThan(z1 - 0.5)
    const none = proxyEntries(plan, []).find((e) => e.id === 'hoth')
    expect(none.boxes[0][5]).toBeCloseTo(shelfBounds(plan).z1)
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

  it('finds the TV, the dock, the rug and the snow scene', () => {
    const b = shelfBounds(plan)
    expect(proxyIdOf(hit(4.0, 6.0, 2.0)[0].object)).toBe('tv')
    expect(proxyIdOf(hit(0.7, 5.2, 3.2)[0].object)).toBe('dock')
    expect(proxyIdOf(hit(0.6, 0.3, 6.5)[0].object)).toBe('rug')
    expect(
      proxyIdOf(
        hit(b.frontX + 1.2, plan.shelfH + 1.2, plan.shelfZ - 1)[0].object,
      ),
    ).toBe('hoth')
  })

  it('finds the tally board on the right wall', () => {
    expect(proxyIdOf(hit(10.9, 3.4, 12.5)[0].object)).toBe('board')
  })

  it('finds the bookcase section a case stands in, in front of the case', () => {
    const entry = plan.entries.find((e) => e.id === 'n3')
    const z = plan.shelfZ + entry.home[0]
    const y = plan.plankTop[entry.row] + 0.8
    const first = hit(shelfBounds(plan).frontX + 0.05, y, z)[0]
    expect(proxyIdOf(first.object)).toBe('platform-nintendo-64')
  })

  it('misses the empty floor', () => {
    expect(hit(7, 0.2, 11.5)).toEqual([])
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
  it('draws corner brackets: three arms at each of the eight corners', () => {
    const box = [0, 0, 0, 2, 1, 3]
    const out = bracketPositions(box)
    expect(out).toHaveLength(BRACKET_SEGMENTS * 6)
    // Every arm starts at a corner of the box.
    for (let i = 0; i < BRACKET_SEGMENTS; i++) {
      const [x, y, z] = out.slice(i * 6, i * 6 + 3)
      expect([0, 2]).toContain(x)
      expect([0, 1]).toContain(y)
      expect([0, 3]).toContain(z)
    }
  })

  it('is one line mesh, hidden until shown, and not a pick target', () => {
    const cue = buildBrackets()
    expect(cue.lines.visible).toBe(false)
    cue.show([0, 0, 0, 1, 1, 1])
    expect(cue.lines.visible).toBe(true)
    expect(cue.lines.geometry.getAttribute('position').count).toBe(
      BRACKET_SEGMENTS * 2 * BRACKET_PASSES.length,
    )
    expect(cue.lines.raycast()).toBeUndefined()
    cue.hide()
    expect(cue.lines.visible).toBe(false)
    cue.dispose()
  })

  it('unionBox holds every box', () => {
    expect(
      unionBox([
        [0, 0, 0, 1, 1, 1],
        [2, -1, 3, 4, 0, 5],
      ]),
    ).toEqual([0, -1, 0, 4, 1, 5])
  })
})

describe('createProxyHandlers', () => {
  function setup() {
    const label = document.createElement('div')
    const cue = { show: vi.fn(), hide: vi.fn() }
    const onTarget = vi.fn()
    const invalidate = vi.fn()
    const boxes = new Map([['n64', [0, 0, 0, 1, 1, 1]]])
    const handlers = createProxyHandlers({
      cue,
      boxes,
      labels: { n64: 'N64' },
      getLabel: () => label,
      invalidate,
      onTarget,
    })
    const ev = (extra = {}) => ({
      object: { userData: { proxyId: 'n64' } },
      stopPropagation: vi.fn(),
      nativeEvent: { offsetX: 10, offsetY: 20 },
      delta: 0,
      ...extra,
    })
    return { label, cue, onTarget, invalidate, handlers, ev }
  }

  it('a hover takes the event, shows the cue and the label, and sets the cursor', () => {
    const { handlers, ev, cue, label } = setup()
    const e = ev()
    handlers.onPointerMove(e)
    expect(e.stopPropagation).toHaveBeenCalled()
    expect(cue.show).toHaveBeenCalledWith([0, 0, 0, 1, 1, 1])
    expect(label.textContent).toBe('N64')
    expect(label.style.display).toBe('block')
    expect(label.style.transform).toBe('translate(24px, 34px)')
    expect(document.body.style.cursor).toBe('pointer')
    handlers.onPointerMove(ev())
    expect(cue.show).toHaveBeenCalledTimes(1)
  })

  it('the pointer leaving puts it all away', async () => {
    const { handlers, ev, cue, label } = setup()
    handlers.onPointerMove(ev())
    handlers.onPointerOut()
    await Promise.resolve()
    expect(cue.hide).toHaveBeenCalled()
    expect(label.style.display).toBe('none')
    expect(document.body.style.cursor).toBe('')
  })

  it('an out followed by a move over a proxy (a face change) keeps the cue', async () => {
    const { handlers, ev, cue, label } = setup()
    handlers.onPointerMove(ev())
    handlers.onPointerOut()
    handlers.onPointerMove(ev())
    await Promise.resolve()
    expect(cue.hide).not.toHaveBeenCalled()
    expect(label.style.display).toBe('block')
  })

  it('rewrites the label when the text changes under the same proxy', () => {
    const label = document.createElement('div')
    const labels = { n64: 'N64, 7 games' }
    const handlers = createProxyHandlers({
      cue: { show: vi.fn(), hide: vi.fn() },
      boxes: new Map([['n64', [0, 0, 0, 1, 1, 1]]]),
      labels,
      getLabel: () => label,
      invalidate: vi.fn(),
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

  it('flips the label to the left and above at the stage right and bottom edges', () => {
    const stage = document.createElement('div')
    const label = document.createElement('div')
    stage.append(label)
    Object.defineProperty(stage, 'clientWidth', { value: 400 })
    Object.defineProperty(stage, 'clientHeight', { value: 300 })
    Object.defineProperty(label, 'offsetWidth', { value: 80 })
    Object.defineProperty(label, 'offsetHeight', { value: 24 })
    const handlers = createProxyHandlers({
      cue: { show: vi.fn(), hide: vi.fn() },
      boxes: new Map([['n64', [0, 0, 0, 1, 1, 1]]]),
      labels: { n64: 'N64' },
      getLabel: () => label,
      invalidate: vi.fn(),
      onTarget: vi.fn(),
    })
    const at = (offsetX, offsetY) =>
      handlers.onPointerMove({
        object: { userData: { proxyId: 'n64' } },
        stopPropagation() {},
        nativeEvent: { offsetX, offsetY },
      })
    at(100, 100)
    expect(label.style.transform).toBe('translate(114px, 114px)')
    at(380, 100)
    expect(label.style.transform).toBe('translate(286px, 114px)')
    at(100, 290)
    expect(label.style.transform).toBe('translate(114px, 252px)')
  })

  it('a click goes to the target and does not bubble to anything behind', () => {
    const { handlers, ev, onTarget } = setup()
    const e = ev()
    handlers.onClick(e)
    expect(e.stopPropagation).toHaveBeenCalled()
    expect(onTarget).toHaveBeenCalledWith('n64')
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
