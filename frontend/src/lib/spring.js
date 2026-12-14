// @ts-check
/**
 * A critically damped spring, stepped analytically.
 *
 * The closed-form solution of the spring ODE is used instead of integrating
 * per frame, so the result at a given time does not depend on the frame rate:
 * 30 fps and 120 fps land on the same position. Pure; no three import.
 */

/** Default constants. `damping = 2 * sqrt(stiffness)` is critical damping. */
export const DEFAULT_SPRING = {
  stiffness: 120,
  damping: 2 * Math.sqrt(120),
}

/**
 * Advance a spring by `dt` seconds toward `target`.
 *
 * Stable for any dt (a backgrounded tab resumes with a huge one). Handles critical, under and over damping in closed form (unit mass).
 *
 * @param {number} current Current value.
 * @param {number} velocity Current velocity.
 * @param {number} target Value to settle on.
 * @param {number} dt Seconds since the last step; non-positive leaves the state.
 * @param {{stiffness?: number, damping?: number}} [config] Defaults to
 *   {@link DEFAULT_SPRING}.
 * @returns {{value: number, velocity: number}}
 */
export function step(
  current,
  velocity,
  target,
  dt,
  { stiffness, damping } = DEFAULT_SPRING,
) {
  if (!(dt > 0)) return { value: current, velocity }
  const t = dt
  const x0 = current - target
  if (x0 === 0 && velocity === 0) return { value: target, velocity: 0 }

  const omega = Math.sqrt(stiffness)
  const zeta = damping / (2 * omega)
  let x
  let v
  if (Math.abs(zeta - 1) < 1e-6) {
    const e = Math.exp(-omega * t)
    const c = velocity + omega * x0
    x = (x0 + c * t) * e
    v = (velocity - omega * c * t) * e
  } else if (zeta < 1) {
    const wd = omega * Math.sqrt(1 - zeta * zeta)
    const e = Math.exp(-zeta * omega * t)
    const cos = Math.cos(wd * t)
    const sin = Math.sin(wd * t)
    const b = (velocity + zeta * omega * x0) / wd
    x = e * (x0 * cos + b * sin)
    v = e * (velocity * cos - (x0 * wd + zeta * omega * b) * sin)
  } else {
    const s = omega * Math.sqrt(zeta * zeta - 1)
    const r1 = -zeta * omega + s
    const r2 = -zeta * omega - s
    const c2 = (velocity - r1 * x0) / (r2 - r1)
    const c1 = x0 - c2
    x = c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t)
    v = c1 * r1 * Math.exp(r1 * t) + c2 * r2 * Math.exp(r2 * t)
  }
  return { value: target + x, velocity: v }
}

/**
 * The reduced-motion step: jump to the target with no velocity. Same shape as
 * {@link step}, so a caller swaps one for the other.
 *
 * @param {number} _current
 * @param {number} _velocity
 * @param {number} target
 * @returns {{value: number, velocity: number}}
 */
export function snap(_current, _velocity, target) {
  return { value: target, velocity: 0 }
}
