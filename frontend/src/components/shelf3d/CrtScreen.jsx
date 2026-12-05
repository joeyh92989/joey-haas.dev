import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { isMatched } from '../../lib/shelf3dMatch.js'
import { padNumber } from '../../lib/spineText.js'
import { usePrefersReducedMotion } from '../../lib/usePrefersReducedMotion.js'
import { crtScreenPose } from './room/buildProps.js'
import { makeCanvas } from './room/tracker.js'
import { useShelfSelectionActions } from './SelectionContext.jsx'

/** The picture's size in pixels: a 4:3 tube. */
export const SCREEN_PX = { w: 320, h: 240 }

const MONO = (px) => `500 ${px}px "JetBrains Mono", monospace`
const SANS = (px) => `700 ${px}px "Inter", sans-serif`

/**
 * The game on the TV: the first game whose status is `active` (Playing), or
 * undefined when nothing is being played.
 *
 * @param {Array<{ status?: string }>} items
 */
export function activeGame(items) {
  return (items ?? []).find((item) => item.status === 'active')
}

/** The small caption under the title: the console in plain words. */
export function platformLine(item) {
  const platform = item.platform ?? ''
  if (platform === 'Nintendo Switch 2') return 'SWITCH 2'
  if (platform === 'Nintendo 64') return 'CARTRIDGE'
  if (platform.startsWith('Nintendo Switch')) return 'SWITCH'
  return platform.toUpperCase().slice(0, 16)
}

/**
 * Paints the "now playing" screen, from the mockup: the cover blown up and
 * blurred as the backdrop, the cover itself with a white frame, and the title
 * and number in an original layout. Never footage or a game's own screen.
 *
 * @param {CanvasRenderingContext2D} g
 * @param {{ title: string, platform?: string }} item
 * @param {number|string|undefined} number - Catalogue number.
 * @param {{ width: number, height: number } | null} image - The cover, or null while it loads.
 */
export function paintNowPlaying(g, item, number, image) {
  const { w: W, h: H } = SCREEN_PX
  g.fillStyle = '#141228'
  g.fillRect(0, 0, W, H)
  if (image) {
    const { canvas: tiny, context: tg } = makeCanvas(16, 12)
    if (tg) {
      tg.drawImage(
        image,
        0,
        image.height * 0.2,
        image.width,
        image.height * 0.6,
        0,
        0,
        16,
        12,
      )
      g.imageSmoothingQuality = 'high'
      g.drawImage(tiny, -20, -15, W + 40, H + 30)
    }
    g.fillStyle = 'rgba(16,12,40,.52)'
    g.fillRect(0, 0, W, H)
  }
  const boxH = 196
  const boxW = 150
  const cx = 22
  const cy = 22
  const aspect = image && image.height > 0 ? image.width / image.height : 0
  // Fit the cover inside the box by its aspect; a wide cover is clamped, not stretched.
  const cw = aspect ? Math.min(boxW, Math.round(boxH * aspect)) : 122
  const ch = aspect ? Math.min(boxH, Math.round(cw / aspect)) : boxH
  const cy2 = cy + Math.round((boxH - ch) / 2)
  g.fillStyle = 'rgba(0,0,0,.45)'
  g.fillRect(cx + 5, cy2 + 6, cw, ch)
  if (aspect) g.drawImage(image, cx, cy2, cw, ch)
  else {
    g.fillStyle = '#5b4a8a'
    g.fillRect(cx, cy, cw, ch)
  }
  g.strokeStyle = 'rgba(255,255,255,.85)'
  g.lineWidth = 2
  g.strokeRect(cx - 1, aspect ? cy2 - 1 : cy - 1, cw + 2, ch + 2)
  const tx = cx + cw + 18
  const tw = W - tx - 14
  g.textAlign = 'left'
  g.textBaseline = 'alphabetic'
  g.fillStyle = '#ffb48f'
  g.font = MONO(13)
  g.fillText('NOW PLAYING', tx, 52)
  g.fillRect(tx, 60, tw, 2)
  g.fillStyle = '#ffffff'
  g.font = SANS(21)
  const lines = []
  let line = ''
  for (const word of String(item.title ?? '').split(' ')) {
    const next = line ? `${line} ${word}` : word
    if (g.measureText(next).width > tw && line) {
      lines.push(line)
      line = word
    } else line = next
  }
  lines.push(line)
  lines.slice(0, 4).forEach((l, i) => g.fillText(l, tx, 90 + i * 25))
  g.fillStyle = '#cfd4ff'
  g.font = MONO(12)
  g.fillText(platformLine(item), tx, 196)
  if (number !== undefined) g.fillText(`NO. ${padNumber(number)}`, tx, 214)
  // a row of blocks, the last half lit: an abstract "in progress" mark
  for (let i = 0; i < 6; i++) {
    g.fillStyle = i < 3 ? '#ffb48f' : 'rgba(255,255,255,.28)'
    g.fillRect(tx + i * 15, 160, 11, 11)
  }
}

/**
 * The screen when nothing is being played: plain colour bars over a dark band,
 * an original attract pattern (no text).
 *
 * @param {CanvasRenderingContext2D} g
 */
export function paintIdle(g) {
  const { w: W, h: H } = SCREEN_PX
  g.fillStyle = '#141228'
  g.fillRect(0, 0, W, H)
  const bars = [
    '#d9d7e2',
    '#e0b84a',
    '#3fb6c4',
    '#4fa36a',
    '#c45fb0',
    '#c8323a',
    '#3d5fd1',
  ]
  const bw = W / bars.length
  bars.forEach((color, i) => {
    g.fillStyle = color
    g.fillRect(i * bw, 0, Math.ceil(bw), H * 0.68)
  })
  g.fillStyle = '#1d1a3a'
  g.fillRect(0, H * 0.68, W, H * 0.32)
  for (let i = 0; i < 4; i++) {
    g.fillStyle = `rgba(255,255,255,${0.12 + i * 0.1})`
    g.fillRect(W * 0.12 + i * 52, H * 0.82, 40, 14)
  }
}

const VERTEX =
  'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }'

const FRAGMENT = `
  uniform sampler2D map; uniform float time; uniform float gain; uniform float still; uniform float lines; uniform float maskAmt; varying vec2 vUv;
  float hash(float n){ return fract(sin(n) * 43758.5453); }
  void main(){
    vec2 p = vUv * 2.0 - 1.0;
    vec2 q = p * (1.0 + 0.045 * dot(p, p));
    vec2 uv = q * 0.5 + 0.5;
    float t = time * (1.0 - still);
    uv.x += 0.0016 * sin(uv.y * 90.0 + t * 7.0);
    vec3 c = vec3(texture2D(map, uv + vec2(0.0018, 0.0)).r, texture2D(map, uv).g, texture2D(map, uv - vec2(0.0018, 0.0)).b);
    float line = 0.74 + 0.26 * sin(uv.y * lines * 3.14159);
    float mask = 1.0 - maskAmt + maskAmt * sin(uv.x * 160.0 * 3.14159 * 2.0);
    float roll = 1.0 + 0.1 * (1.0 - smoothstep(0.0, 0.12, abs(fract(uv.y * 0.6 - t * 0.11) - 0.5)));
    float flick = 1.0 + 0.025 * sin(t * 53.0) + 0.02 * (hash(floor(t * 24.0)) - 0.5);
    float edge = (1.0 - smoothstep(0.9, 1.02, max(abs(q.x), abs(q.y))));
    float vig = 1.0 - 0.3 * dot(p, p) * 0.5;
    c = (c * 1.08 + 0.035) * line * mask * roll * flick * vig * edge;
    c += vec3(0.5, 0.55, 0.9) * 0.06 * (1.0 - smoothstep(-0.9, 0.5, p.x + p.y * 0.8));
    gl_FragColor = vec4(c * gain, 1.0);
    #include <colorspace_fragment>
  }`

/**
 * The CRT's shader material: the picture with a barrel bulge, scanlines, a
 * phosphor mask, chromatic fringing, a slow rolling bar and a flicker. Its
 * `time` uniform drives all motion; `still` (1) freezes every moving part.
 */
export function createCrtMaterial(map = null) {
  return new THREE.ShaderMaterial({
    uniforms: {
      map: { value: map },
      time: { value: 0 },
      gain: { value: 2.0 },
      still: { value: 0 },
      lines: { value: 240 },
      maskAmt: { value: 0.1 },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    toneMapped: false,
  })
}

/**
 * Advances the screen's clock. With `reduced` motion the clock stays at 0 and
 * `still` is 1, so the flicker, wobble and rolling bar all stop.
 */
export function tickCrt(material, elapsed, reduced) {
  material.uniforms.time.value = reduced ? 0 : elapsed
  material.uniforms.still.value = reduced ? 1 : 0
}

/** Paints the game (or the idle bars) onto the screen's canvas and flags the texture. */
function paintScreen(screen, game, number, image, invalidate) {
  if (game) paintNowPlaying(screen.context, game, number, image)
  else paintIdle(screen.context)
  screen.texture.needsUpdate = true
  invalidate?.()
}

/**
 * Whether WebGL is drawn by the CPU (SwiftShader, llvmpipe, a software
 * rasteriser). One room frame there costs a third of a core-second, so a 12 Hz
 * flicker would pin several cores; the screen stays still instead.
 *
 * @param {WebGLRenderingContext | WebGL2RenderingContext | null | undefined} context
 */
export function isSoftwareRenderer(context) {
  try {
    const info = context?.getExtension('WEBGL_debug_renderer_info')
    if (!info) return false
    const name = String(context.getParameter(info.UNMASKED_RENDERER_WEBGL))
    return /swiftshader|llvmpipe|software|softpipe/i.test(name)
  } catch {
    return false
  }
}

/** How often the flicker asks for a frame: the room renders on demand. */
export const FLICKER_HZ = 12

/**
 * Drives frames for the CRT's flicker and roll in an on-demand canvas: calls
 * `invalidate` about `FLICKER_HZ` times a second while motion is allowed, the
 * tab is visible and the canvas is on screen. Under reduced motion there is no
 * timer (the caller asks for one still frame). Returns nothing; everything is
 * cleaned up on unmount.
 *
 * @param {HTMLElement} canvas
 * @param {() => void} invalidate
 * @param {boolean} reduced
 */
export function useCrtFlicker(canvas, invalidate, reduced) {
  useEffect(() => {
    if (reduced) return undefined
    const seen = {
      hidden: document.visibilityState === 'hidden',
      onscreen: true,
    }
    let timer = null
    const sync = () => {
      const run = !seen.hidden && seen.onscreen
      if (run && timer === null) {
        timer = setInterval(invalidate, 1000 / FLICKER_HZ)
      } else if (!run && timer !== null) {
        clearInterval(timer)
        timer = null
      }
    }
    const onVisibility = () => {
      seen.hidden = document.visibilityState === 'hidden'
      sync()
    }
    document.addEventListener('visibilitychange', onVisibility)
    let observer = null
    if (typeof IntersectionObserver !== 'undefined' && canvas) {
      seen.onscreen = false
      observer = new IntersectionObserver((entries) => {
        seen.onscreen = entries.at(-1).isIntersecting
        sync()
      })
      observer.observe(canvas)
    }
    sync()
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      observer?.disconnect()
      if (timer !== null) clearInterval(timer)
    }
  }, [canvas, invalidate, reduced])
}

/** A slightly bulging plane for the glass. */
function curvedGlass(width, height) {
  const geometry = new THREE.PlaneGeometry(width, height, 20, 16)
  const pos = geometry.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) / (width / 2)
    const y = pos.getY(i) / (height / 2)
    pos.setZ(i, 0.14 * (1 - 0.5 * (x * x + y * y)))
  }
  geometry.computeVertexNormals()
  return geometry
}

/** Everything the screen owns, built once per mount. */
function createScreen() {
  const pose = crtScreenPose()
  const { canvas, context } = makeCanvas(SCREEN_PX.w, SCREEN_PX.h)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 1
  const material = createCrtMaterial(texture)
  const geometry = curvedGlass(pose.width, pose.height)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'crtScreen'
  mesh.position.set(...pose.position)
  mesh.rotation.y = pose.rotationY
  return { mesh, material, geometry, texture, context }
}

/**
 * The CRT's screen, the one interactive prop in the room: the Playing game's
 * cover on an original "now playing" layout behind the CRT shader. Clicking
 * it selects that game (the drawer opens); the pointer cursor shows on hover.
 * With no Playing game it shows colour bars and does nothing on click.
 * The flicker stops under `prefers-reduced-motion`.
 *
 * Mount inside the `Canvas` and a `SelectionProvider`. `items` is the whole
 * game list; `covers` is a cover cache (`lib/coverCache.js`).
 *
 * @param {object} props
 * @param {Array<{ id: *, title: string, status?: string, platform?: string, cover_url?: string|null }>} props.items
 * @param {Map<*, number>} [props.numbers] - Catalogue number by id.
 * @param {Set<*>|null} [props.matched] - Ids the search leaves lit (null: all). A Playing game
 *   that is not matched keeps its picture but takes no click and no cursor.
 * @param {{ get: (id: *, url: string) => Promise<{ image?: * } | null> }} [props.covers]
 */
export default function CrtScreen({ items, numbers, covers, matched = null }) {
  const { select } = useShelfSelectionActions()
  const reduced = usePrefersReducedMotion()
  const invalidate = useThree((s) => s.invalidate)
  const canvas = useThree((s) => s.gl.domElement)
  const software = useThree((s) => isSoftwareRenderer(s.gl.getContext?.()))
  const game = useMemo(() => activeGame(items), [items])
  const [screen] = useState(createScreen)
  useEffect(
    () => () => {
      screen.geometry.dispose()
      screen.material.dispose()
      screen.texture.dispose()
    },
    [screen],
  )

  // Paint the idle screen or the game's, then again once its cover arrives
  // and once the fonts are ready (canvas text uses a font only if loaded).
  const gameId = game?.id
  const title = game?.title
  const cover = game?.cover_url
  const platform = game?.platform
  const number = game ? numbers?.get(game.id) : undefined
  useEffect(() => {
    if (!screen.context) return undefined
    const run = { cancelled: false, image: null }
    const paint = () => {
      if (!run.cancelled)
        paintScreen(screen, game, number, run.image, invalidate)
    }
    paint()
    if (game && covers && cover) {
      covers
        .get(gameId, cover)
        .then((loaded) => {
          if (!loaded?.image) return
          run.image = loaded.image
          paint()
        })
        .catch(() => {})
    }
    document.fonts?.ready?.then(paint)
    return () => {
      run.cancelled = true
    }
    // `game` is covered by its id, title and cover; the rest are the inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, covers, invalidate, gameId, title, cover, platform, number])

  // Reduced motion, or a CPU-drawn canvas: one still frame, no timer.
  const still = reduced || software
  useFrame((state) => tickCrt(screen.material, state.clock.elapsedTime, still))
  useCrtFlicker(canvas, invalidate, still)
  useEffect(() => {
    if (!still) return
    tickCrt(screen.material, 0, true)
    invalidate()
  }, [screen, still, invalidate])

  const clickable = Boolean(game) && isMatched(matched, gameId)
  useEffect(() => {
    if (clickable) return undefined
    if (document.body.style.cursor === 'pointer')
      document.body.style.cursor = ''
    return undefined
  }, [clickable])
  useEffect(
    () => () => {
      if (document.body.style.cursor === 'pointer')
        document.body.style.cursor = ''
    },
    [],
  )

  // No handlers when idle or hidden by a search: the screen is then not a
  // pointer target at all, so a click on it still reaches `onPointerMissed`.
  const handlers = clickable
    ? {
        onClick: (event) => {
          if (event.delta > 4) return
          event.stopPropagation?.()
          select(gameId)
        },
        onPointerOver: (event) => {
          event.stopPropagation?.()
          document.body.style.cursor = 'pointer'
        },
        onPointerOut: () => {
          if (document.body.style.cursor === 'pointer')
            document.body.style.cursor = ''
        },
      }
    : {}

  return <primitive object={screen.mesh} {...handlers} />
}
