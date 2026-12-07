import * as THREE from 'three'
import { createTracker, makeCanvas } from './tracker.js'

/**
 * The tally board's place and size (the mockup's `BOARD`): on the right wall
 * (x = 11), a little right of the bookcase, 2.6 wide (along z) and 1.9 tall.
 */
export const TALLY_BOARD = { x: 10.97, y: 3.4, z: 12.5, w: 2.6, h: 1.9 }

/** The canvas the face is painted on, in the board's own proportions. */
const W = 1024
const H = Math.round((W * TALLY_BOARD.h) / TALLY_BOARD.w)

/** The frame's wood, and the chalkboard inside it, per theme. Objects keep their colours; the afternoon face is a shade lifted. */
const LOOK = {
  dark: { wood: '#b9824a', face: '#1d2a26', line: 'rgba(255,255,255,.06)' },
  light: { wood: '#b9824a', face: '#26382f', line: 'rgba(255,255,255,.07)' },
}

/** The rows, top to bottom: the label and the figure's key. */
export const TALLY_ROWS = [
  ['Owned', 'owned'],
  ['Finished', 'finished'],
  ['This year', 'finishedThisYear'],
]

/**
 * The smaller chalk line under FINISHED: "58 of 109 owned", the owned games
 * that are finished over the owned count. Null when either number is missing,
 * so the line is left off.
 */
export function finishedOwnedLine(figures) {
  if (!figures) return null
  const { finishedOwned, owned } = figures
  if (finishedOwned == null || owned == null) return null
  return `${finishedOwned} of ${owned} owned`
}

/**
 * Paints the face: a wood frame, a chalkboard, and three rows of label (left,
 * mono caps) and figure (right, big), with a smaller "58 of 109 owned" line
 * under FINISHED. `figures` null draws dashes (and no sub-line); a missing
 * number draws a dash.
 */
export function paintTallyFace(context, figures, theme = 'dark') {
  const look = LOOK[theme] ?? LOOK.dark
  const s = W / 580
  const g = context
  g.fillStyle = look.wood
  g.fillRect(0, 0, W, H)
  g.fillStyle = look.face
  g.fillRect(22 * s, 22 * s, 536 * s, (H / s - 44) * s)
  g.strokeStyle = look.line
  g.lineWidth = 2 * s
  for (let y = 34; y < H / s - 22; y += 12) {
    g.beginPath()
    g.moveTo(22 * s, y * s)
    g.lineTo(558 * s, y * s)
    g.stroke()
  }
  g.fillStyle = '#f4f1e8'
  g.textBaseline = 'alphabetic'
  TALLY_ROWS.forEach(([word, key], i) => {
    const y = (126 + i * 112) * s
    g.font = `500 ${44 * s}px "JetBrains Mono", ui-monospace, monospace`
    g.textAlign = 'left'
    g.fillText(word.toUpperCase(), 56 * s, y)
    g.font = `700 ${84 * s}px Inter, system-ui, sans-serif`
    g.textAlign = 'right'
    g.fillText(
      figures?.[key] != null ? String(figures[key]) : '–',
      526 * s,
      y + 8 * s,
    )
    if (key === 'finished') {
      const sub = finishedOwnedLine(figures)
      if (sub) {
        g.font = `500 ${28 * s}px "JetBrains Mono", ui-monospace, monospace`
        g.textAlign = 'left'
        g.fillText(sub, 56 * s, y + 40 * s)
      }
    }
  })
}

/**
 * The tally board: the shelf's three figures (owned, finished, finished this
 * year) on a wooden-framed chalkboard on the right wall. Two meshes, two draw
 * calls and 14 triangles: the frame's box, and a plane in front of it that
 * carries the painted face (`paintTallyFace`). It casts a shadow and is not a
 * pick target (the hit proxy over it is).
 *
 * `paint(figures, theme)` draws the face and returns true; called again with
 * the same numbers and theme it does nothing and returns false, so the room
 * repaints only when the numbers or the theme change (`force` repaints anyway:
 * the fonts arriving after a first paint in a fallback face).
 *
 * @returns {{ group: THREE.Group, paint: (figures: object|null, theme?: string, force?: boolean) => boolean, paints: () => number, dispose: () => void }}
 */
export function buildTallyBoard() {
  const track = createTracker()
  const { x, y, z, w, h } = TALLY_BOARD
  const group = new THREE.Group()
  group.name = 'tallyBoard'

  const wood = track.material(
    new THREE.MeshStandardMaterial({ color: 0xb9824a, roughness: 0.7 }),
  )
  const frame = new THREE.Mesh(
    track.geometry(new THREE.BoxGeometry(0.08, h, w)),
    wood,
  )
  frame.name = 'tallyFrame'
  frame.position.set(x - 0.04, y, z)
  frame.castShadow = true
  frame.raycast = () => {}

  const { canvas, context } = makeCanvas(W, H)
  const texture = track.canvasTexture(canvas, { anisotropy: 8 })
  const faceMaterial = track.material(
    new THREE.MeshStandardMaterial({ map: texture, roughness: 0.9 }),
  )
  const face = new THREE.Mesh(
    track.geometry(new THREE.PlaneGeometry(w, h)),
    faceMaterial,
  )
  face.name = 'tallyFace'
  // The plane's normal is +z; turned a quarter about y it faces -x, into the room.
  face.rotation.y = -Math.PI / 2
  face.position.set(x - 0.081, y, z)
  face.raycast = () => {}
  group.add(frame, face)

  let key = null
  let count = 0
  return {
    group,
    paint(figures, theme = 'dark', force = false) {
      const next = `${theme}|${figures ? [...TALLY_ROWS.map(([, k]) => figures[k]), figures.finishedOwned].join(',') : '-'}`
      if (next === key && !force) return false
      key = next
      count += 1
      if (context) {
        paintTallyFace(context, figures, theme)
        texture.needsUpdate = true
      }
      return true
    },
    paints: () => count,
    dispose: () => track.dispose(),
  }
}
