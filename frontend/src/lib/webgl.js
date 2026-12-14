// @ts-check
/**
 * True when the browser can create a WebGL 2 context (three 0.187 needs it;
 * WebGL 1 alone is not enough). The probe context is released at once, so
 * checking does not eat into the browser's limit of live contexts.
 */
export function hasWebGL() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (!gl) return false
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return true
  } catch {
    return false
  }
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

let softwareMemo
/**
 * Whether a fresh WebGL 2 context here is drawn by the CPU. Probed once per
 * page load (the answer is kept), and the probe context is released at once.
 * False where WebGL is missing or cannot say.
 */
export function isSoftwareGL() {
  if (softwareMemo !== undefined) return softwareMemo
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (!gl) return false
    softwareMemo = isSoftwareRenderer(gl)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return softwareMemo
  } catch {
    return false
  }
}

/** Forgets the memo; for tests. */
export function resetSoftwareGL() {
  softwareMemo = undefined
}
