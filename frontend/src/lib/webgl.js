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
