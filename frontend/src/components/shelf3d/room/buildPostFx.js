import {
  DepthTexture,
  HalfFloatType,
  Vector2,
  Vector3,
  WebGLRenderTarget,
} from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'

/**
 * Where the room is in focus, in world units from the camera. It is the fixed
 * camera's distance (`RoomCamera`'s `CAMERA_DISTANCE`), so the whole room is
 * sharp until a case is shown.
 */
export const ROOM_FOCUS = 36

/** On a tier with no blur, the dim behind the cover wall is this much of the grade's (a deeper dim). */
export const WALL_DIM_LOW = 0.7

/** The grade per theme: bloom, vignette, tint, shadow lift and the show view's dim. */
export const GRADES = {
  dark: {
    bloom: 0.44,
    threshold: 0.9,
    vig: 0.68,
    tint: [0.93, 0.95, 1.08],
    lift: [0.008, 0.006, 0.034],
    dim: 0.45,
  },
  light: {
    bloom: 0.22,
    threshold: 1.5,
    vig: 0.3,
    tint: [1.03, 1.0, 0.95],
    lift: [0.01, 0.006, 0],
    dim: 0.6,
  },
}

const FULLSCREEN_VERTEX =
  'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }'

/**
 * Depth of field from the scene target's depth texture: a spiral of `TAPS`
 * samples, each weighted by its own circle of confusion so a sharp edge does
 * not bleed into the blur behind it. With `TAPS` at 0 only the show view's dim
 * runs. Everything farther than the shown case (`showZ`) is dimmed by `dim`.
 */
const DOF_FRAGMENT = `
  uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 texel;
  uniform float near, far, focus, range, aperture, maxBlur, show, showZ, dim;
  varying vec2 vUv;
  float viewZ(vec2 uv){ float d = texture2D(tDepth, uv).x; return (near * far) / (far - (far - near) * d); }
  float coc(float z){ return clamp(aperture * max(0.0, abs(z - focus) - range) / z, 0.0, maxBlur); }
  vec3 shade(vec3 c, float z){ return c * mix(1.0, dim, show * smoothstep(showZ, showZ + 3.0, z)); }
  void main(){
    float cz = viewZ(vUv), cc = coc(cz);
    vec3 acc = shade(texture2D(tColor, vUv).rgb, cz);
    float tot = 1.0;
    #if TAPS > 0
    for (int i = 1; i <= TAPS; i++) {
      float r = sqrt(float(i) / float(TAPS)) * maxBlur, a = float(i) * 2.39996323;
      vec2 uv = vUv + vec2(cos(a), sin(a)) * r * texel;
      float sz = viewZ(uv), sc = coc(sz);
      if (sz > cz) sc = min(sc, cc * 2.0);
      float m = smoothstep(r - 0.5, r + 0.5, sc);
      acc += mix(acc / tot, shade(texture2D(tColor, uv).rgb, sz), m);
      tot += 1.0;
    }
    #endif
    gl_FragColor = vec4(acc / tot, 1.0);
  }`

/**
 * Vignette, tint, lift and film grain. The grain's seed is a uniform the
 * caller sets once per rendered frame, so it never moves while the canvas
 * is idle (there is no clock in the shader).
 */
const GRADE_FRAGMENT = `
  uniform sampler2D tDiffuse; uniform float seed, grain, vig; uniform vec3 tint, lift; uniform vec2 res; varying vec2 vUv;
  float h(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  void main(){
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    vec2 p = vUv * 2.0 - 1.0;
    c *= 1.0 - vig * smoothstep(0.35, 1.5, length(p * vec2(0.9, 1.0)));
    c = c * tint + lift;
    float l = dot(c, vec3(0.3, 0.6, 0.1));
    vec2 px = floor(vUv * res / 1.5);
    float n = h(px + seed * 17.0) - 0.5;
    c += n * grain * (0.35 + l);
    gl_FragColor = vec4(max(c, 0.0), 1.0);
  }`

/** Draws the scene into the MSAA target (colour and depth) the effects read. */
class ScenePass extends Pass {
  constructor(scene, camera, target) {
    super()
    this.scene = scene
    this.camera = camera
    this.target = target
    this.needsSwap = false
  }

  render(renderer) {
    const previous = renderer.getRenderTarget()
    renderer.setRenderTarget(this.target)
    renderer.render(this.scene, this.camera)
    renderer.setRenderTarget(previous)
  }

  setSize(width, height) {
    this.target.setSize(width, height)
  }

  dispose() {
    this.target.dispose()
    this.target.depthTexture?.dispose()
  }
}

/**
 * The room's effect chain: the scene into one MSAA half-float target with a
 * depth texture, then depth of field, bloom (not on the low tier), grain and
 * vignette, and the output pass. The output pass applies ACES tone mapping and
 * the sRGB transfer exactly once (the renderer's own settings), so nothing
 * before it tone maps: every earlier pass works in linear light.
 *
 * Only plain three here (no React), so a test can build it with the
 * composer classes mocked. `dispose()` frees every target and pass.
 *
 * @param {object} options
 * @param {import('three').WebGLRenderer} options.renderer
 * @param {import('three').Scene} options.scene
 * @param {import('three').Camera} options.camera
 * @param {{ taps: number, msaa: number, bloom: number }} options.tier A `TIERS` entry.
 * @param {'dark' | 'light'} [options.theme]
 * @param {{ width: number, height: number, dpr: number }} options.size CSS size and pixel ratio.
 */
export function buildPostFx({ renderer, scene, camera, tier, theme, size }) {
  // The chain draws many passes a frame: count them all, and reset by hand.
  const autoReset = renderer.info.autoReset
  renderer.info.autoReset = false
  const sceneTarget = new WebGLRenderTarget(4, 4, {
    type: HalfFloatType,
    samples: tier.msaa,
    depthTexture: new DepthTexture(4, 4),
  })
  const composer = new EffectComposer(renderer)
  const scenePass = new ScenePass(scene, camera, sceneTarget)
  const dof = new ShaderPass(
    {
      defines: { TAPS: tier.taps },
      uniforms: {
        tColor: { value: null },
        tDepth: { value: null },
        texel: { value: new Vector2() },
        near: { value: camera.near },
        far: { value: camera.far },
        focus: { value: ROOM_FOCUS },
        range: { value: 4 },
        aperture: { value: 26 },
        maxBlur: { value: 15 },
        show: { value: 0 },
        showZ: { value: 14 },
        dim: { value: 0.5 },
      },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: DOF_FRAGMENT,
    },
    'none',
  )
  dof.uniforms.tColor.value = sceneTarget.texture
  dof.uniforms.tDepth.value = sceneTarget.depthTexture
  const bloom =
    tier.bloom > 0
      ? new UnrealBloomPass(new Vector2(256, 256), 0.4, 0.7, 1.0)
      : null
  const grade = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      seed: { value: 0 },
      grain: { value: 0.05 },
      vig: { value: 0.5 },
      tint: { value: new Vector3(1, 1, 1) },
      lift: { value: new Vector3(0, 0, 0) },
      res: { value: new Vector2() },
    },
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader: GRADE_FRAGMENT,
  })
  const output = new OutputPass()
  const passes = [scenePass, dof, bloom, grade, output].filter(Boolean)
  for (const pass of passes) composer.addPass(pass)

  function setSize({ width, height, dpr }) {
    composer.setPixelRatio(dpr)
    composer.setSize(width, height)
    // The bloom is a fraction of the frame on the medium tier.
    if (bloom && tier.bloom < 1) {
      bloom.setSize(width * dpr * tier.bloom, height * dpr * tier.bloom)
    }
    const px = { x: width * dpr, y: height * dpr }
    dof.uniforms.texel.value.set(1 / px.x, 1 / px.y)
    // The blur is tuned for a 666 px tall frame; the portrait stage is gentler.
    const scale = px.y / 666
    const portrait = width < height
    dof.uniforms.maxBlur.value = (portrait ? 9 : 15) * scale
    dof.uniforms.aperture.value = (portrait ? 14 : 26) * scale
    grade.uniforms.res.value.set(px.x, px.y)
  }

  // The bloom's strength for the theme, before the cover wall pulls it down.
  let bloomBase = 0
  let gradeDim = 0
  function setTheme(name) {
    const g = name === 'light' ? GRADES.light : GRADES.dark
    if (bloom) {
      bloomBase = g.bloom
      bloom.strength = g.bloom
      bloom.threshold = g.threshold
    }
    grade.uniforms.vig.value = g.vig
    grade.uniforms.tint.value.set(...g.tint)
    grade.uniforms.lift.value.set(...g.lift)
    gradeDim = g.dim
    dof.uniforms.dim.value = g.dim
  }

  /**
   * Draws one frame. `amount` is 0 to 1 for how far the show view's pull is
   * and `dist` the shown case's distance from the camera. `seed` changes the
   * grain; pass the same number to keep it still. `wall` (0 to 1) is how far
   * the cover wall is up: its covers are lit and bright, so the bloom, which
   * is for the lamp and the screen, is pulled down to 30% so it does not wash
   * over them.
   */
  function render(
    delta,
    { amount = 0, dist = ROOM_FOCUS, seed = 0, wall = 0 } = {},
  ) {
    if (bloom) bloom.strength = bloomBase * (1 - 0.7 * wall)
    // With no blur taps (the low tier) the dim is all that sets the wall apart
    // from the room behind it, so it goes a little deeper.
    const deeper = tier.taps === 0 ? WALL_DIM_LOW : 1
    dof.uniforms.dim.value = gradeDim * (1 - (1 - deeper) * wall)
    const u = dof.uniforms
    u.near.value = camera.near
    u.far.value = camera.far
    u.focus.value = ROOM_FOCUS + (dist - ROOM_FOCUS) * amount
    u.range.value = 4 * (1 - amount) + 0.8 * amount
    u.show.value = amount
    u.showZ.value = dist + 2
    grade.uniforms.seed.value = seed
    renderer.info.reset()
    composer.render(delta)
  }

  function dispose() {
    for (const pass of passes) pass.dispose?.()
    composer.dispose()
    renderer.info.autoReset = autoReset
  }

  setSize(size)
  setTheme(theme)

  return {
    composer,
    passes,
    sceneTarget,
    bloom,
    dof,
    grade,
    render,
    setSize,
    setTheme,
    dispose,
    /** How many render targets the chain owns (scene, ping-pong pair, bloom's mips). */
    get targetCount() {
      const mips = bloom
        ? 1 +
          bloom.renderTargetsHorizontal.length +
          bloom.renderTargetsVertical.length
        : 0
      return 1 + 2 + mips
    },
  }
}
