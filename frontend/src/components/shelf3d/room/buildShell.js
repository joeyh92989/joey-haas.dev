import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { createTracker, makeCanvas, noiseCanvas } from './tracker.js'

/** x of the right wall (the bookcase stands against it); the back wall is z = 0. */
export const RX = 11

/**
 * Where later stories mount the bookcase and the TV stand: empty, named groups
 * at the mockup's positions. The bookcase faces -x from the right wall; its z is
 * the mockup's `SHELF_ZC` for a case about 8 wide.
 */
export const BOOKCASE_AT = { x: RX - 0.16, z: 6.94, ry: -Math.PI / 2 }
export const TV_STAND_AT = { x: 2.9, z: 0.3 }

// The window opening in the back wall.
const WX0 = -9.5
const WX1 = 6.2
const WY0 = 6.3
const WY1 = 14.3
const X0 = -70
const Z1 = 70
const WALL_H = 44
const T = 0.6

/**
 * The room's shell: walls, floor, skirting, outlet, rug, and the window with
 * its blinds and the unseen bars that cast the stripes. Units are decimetres
 * (1 = 10 cm); back wall at z = 0, right wall at x = RX, floor at y = 0.
 *
 * The window's look depends on `theme` (a `THEMES` entry): the sky gradient and
 * the blinds' glow. Rebuild on a theme flip and dispose the old one.
 *
 * Returns `{ group, dispose }`; `dispose()` calls `dispose()` on every geometry,
 * material, texture and instanced mesh the builder created. Named children: `floor`, `walls`, `skirting`,
 * `outlet`, `rug`, `window` (with `blinds` and `stripeBars`), and the empty
 * `bookcase` and `tvStand` mounts.
 *
 * @param {import('./lighting.js').THEMES['dark']} theme
 */
export function buildShell(theme) {
  const track = createTracker()
  const group = new THREE.Group()
  group.name = 'shell'

  const std = (color, rough = 0.75, extra = {}) =>
    track.material(
      new THREE.MeshStandardMaterial({ color, roughness: rough, ...extra }),
    )
  const rbox = (w, h, d, material, r = 0.05) => {
    const mesh = new THREE.Mesh(
      track.geometry(
        new RoundedBoxGeometry(
          w,
          h,
          d,
          2,
          Math.min(r, w / 2.01, h / 2.01, d / 2.01),
        ),
      ),
      material,
    )
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
  const box = (w, h, d, material) => {
    const mesh = new THREE.Mesh(
      track.geometry(new THREE.BoxGeometry(w, h, d)),
      material,
    )
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
  const cyl = (rt, rb, h, material, seg) => {
    const mesh = new THREE.Mesh(
      track.geometry(new THREE.CylinderGeometry(rt, rb, h, seg)),
      material,
    )
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
  const put = (parent, mesh, x, y, z, name) => {
    mesh.position.set(x, y, z)
    if (name) mesh.name = name
    parent.add(mesh)
    return mesh
  }

  const wallMat = std(0x8d99e2, 0.93)
  const trimMat = std(0xe9e6f4, 0.6)
  const whiteMat = std(0xdddbec, 0.55)

  // floor: carpet with a noise bump and a faint colour variation
  const bumpMap = track.canvasTexture(noiseCanvas(256, 7, 90, 200), {
    srgb: false,
  })
  const colorMap = track.canvasTexture(noiseCanvas(256, 8, 205, 255))
  for (const map of [bumpMap, colorMap]) {
    map.wrapS = map.wrapT = THREE.RepeatWrapping
    map.repeat.set((RX - X0) / 3, Z1 / 3)
  }
  const floorMat = std(0x8a7ea6, 1, { bumpMap, bumpScale: 0.6, map: colorMap })
  const floor = new THREE.Mesh(
    track.geometry(new THREE.PlaneGeometry(RX - X0, Z1)),
    floorMat,
  )
  floor.name = 'floor'
  floor.receiveShadow = true
  floor.rotation.x = -Math.PI / 2
  floor.position.set((X0 + RX) / 2, 0, Z1 / 2)
  group.add(floor)

  // back wall in four pieces around the window, and the right wall
  const walls = new THREE.Group()
  walls.name = 'walls'
  group.add(walls)
  const wall = (x0, x1, y0, y1) =>
    put(
      walls,
      box(x1 - x0, y1 - y0, T, wallMat),
      (x0 + x1) / 2,
      (y0 + y1) / 2,
      -T / 2,
    )
  wall(X0, WX0, 0, WALL_H)
  wall(WX1, RX + T, 0, WALL_H)
  wall(WX0, WX1, 0, WY0)
  wall(WX0, WX1, WY1, WALL_H)
  put(walls, box(T, WALL_H, Z1, wallMat), RX + T / 2, WALL_H / 2, Z1 / 2)

  const skirting = new THREE.Group()
  skirting.name = 'skirting'
  group.add(skirting)
  put(
    skirting,
    rbox(RX - X0, 0.95, 0.14, trimMat, 0.04),
    (X0 + RX) / 2,
    0.475,
    0.07,
  )
  put(skirting, rbox(0.14, 0.95, Z1, trimMat, 0.04), RX - 0.07, 0.475, Z1 / 2)

  // window: frame, sill, backlit sky, glowing slats, and the bars that cast stripes
  const win = new THREE.Group()
  win.name = 'window'
  group.add(win)
  const { canvas: skyCanvas, context: sky } = makeCanvas(8, 64)
  if (sky) {
    const grad = sky.createLinearGradient(0, 0, 0, 64)
    grad.addColorStop(0, `#${new THREE.Color(theme.sky[0]).getHexString()}`)
    grad.addColorStop(1, `#${new THREE.Color(theme.sky[1]).getHexString()}`)
    sky.fillStyle = grad
    sky.fillRect(0, 0, 8, 64)
  }
  const skyMat = track.material(
    new THREE.MeshBasicMaterial({
      map: track.canvasTexture(skyCanvas),
      toneMapped: false,
    }),
  )
  skyMat.color.setScalar(theme.skyI)
  const blindMat = std(0xa4acec, 0.8, {
    emissive: theme.blind,
    emissiveIntensity: theme.blindI,
  })
  const ww = WX1 - WX0
  const wh = WY1 - WY0
  const cx = (WX0 + WX1) / 2
  const cy = (WY0 + WY1) / 2
  put(
    win,
    new THREE.Mesh(track.geometry(new THREE.PlaneGeometry(ww, wh)), skyMat),
    cx,
    cy,
    -T + 0.02,
    'sky',
  )
  const f = 0.32
  put(win, rbox(ww + f * 2, f, 0.5, trimMat), cx, WY1 + f / 2, -0.1)
  put(win, rbox(ww + f * 2 + 0.5, 0.26, 0.95, trimMat), cx, WY0 - 0.13, 0.1)
  for (const s of [-1, 1])
    put(win, rbox(f, wh, 0.5, trimMat), cx + s * (ww / 2 + f / 2), cy, -0.1)
  put(win, rbox(ww, 0.3, 0.42, whiteMat), cx, WY1 - 0.15, -0.14)

  const pitch = 0.36
  const n = Math.floor((wh - 0.5) / pitch)
  const slats = track.instanced(
    new THREE.InstancedMesh(
      track.geometry(new RoundedBoxGeometry(ww - 0.12, 0.035, 0.36, 1, 0.012)),
      blindMat,
      n,
    ),
  )
  slats.name = 'blinds'
  const bars = track.instanced(
    new THREE.InstancedMesh(
      track.geometry(new THREE.BoxGeometry(ww + 1, pitch * 0.48, 0.04)),
      track.material(
        new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
      ),
      n,
    ),
  )
  bars.name = 'stripeBars'
  const m4 = new THREE.Matrix4()
  const tilt = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    1.05,
  )
  const one = new THREE.Vector3(1, 1, 1)
  for (let i = 0; i < n; i++) {
    const y = WY1 - 0.42 - i * pitch
    slats.setMatrixAt(i, m4.compose(new THREE.Vector3(cx, y, -0.2), tilt, one))
    bars.setMatrixAt(i, m4.makeTranslation(cx, y, -0.3))
  }
  bars.castShadow = true
  bars.frustumCulled = slats.frustumCulled = false
  win.add(slats, bars)
  put(win, cyl(0.015, 0.015, 4.6, whiteMat, 6), WX1 - 0.5, WY1 - 2.6, 0.02)
  put(win, cyl(0.06, 0.04, 0.22, whiteMat, 8), WX1 - 0.5, WY1 - 5.0, 0.02)

  // outlet (its plugs and cables come with the props)
  put(group, rbox(0.85, 1.25, 0.06, trimMat, 0.03), 8.4, 1.65, 0.03, 'outlet')

  // rug
  const { canvas: rugCanvas, context: g } = makeCanvas(512, 320)
  if (g) {
    g.fillStyle = '#c9837a'
    g.fillRect(0, 0, 512, 320)
    g.fillStyle = '#f0e2cf'
    g.fillRect(22, 22, 468, 276)
    g.fillStyle = '#5e7fb5'
    g.fillRect(36, 36, 440, 248)
    g.fillStyle = '#f0e2cf'
    g.fillRect(52, 52, 408, 216)
    g.fillStyle = '#d99a6c'
    for (let i = 0; i < 7; i++) {
      g.beginPath()
      g.moveTo(88 + i * 56, 160)
      g.lineTo(116 + i * 56, 110)
      g.lineTo(144 + i * 56, 160)
      g.lineTo(116 + i * 56, 210)
      g.fill()
    }
    g.fillStyle = '#5e7fb5'
    for (let i = 0; i < 7; i++) {
      g.beginPath()
      g.arc(116 + i * 56, 160, 11, 0, 7)
      g.fill()
    }
    g.globalAlpha = 0.12
    g.globalCompositeOperation = 'multiply'
    g.drawImage(noiseCanvas(256, 21, 0, 255), 0, 0, 512, 320)
  }
  const rug = new THREE.Mesh(
    track.geometry(new RoundedBoxGeometry(11.5, 0.09, 7.2, 2, 0.04)),
    std(0xffffff, 1, { map: track.canvasTexture(rugCanvas) }),
  )
  rug.name = 'rug'
  rug.receiveShadow = true
  rug.rotation.y = -0.12
  rug.position.set(2.3, 0.045, 8.0)
  group.add(rug)

  // empty mounts for the bookcase and the TV stand
  const bookcase = new THREE.Group()
  bookcase.name = 'bookcase'
  bookcase.position.set(BOOKCASE_AT.x, 0, BOOKCASE_AT.z)
  bookcase.rotation.y = BOOKCASE_AT.ry
  const tvStand = new THREE.Group()
  tvStand.name = 'tvStand'
  tvStand.position.set(TV_STAND_AT.x, 0, TV_STAND_AT.z)
  group.add(bookcase, tvStand)

  return { group, dispose: () => track.dispose() }
}
