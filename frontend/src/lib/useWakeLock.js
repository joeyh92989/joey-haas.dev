// @ts-check
import { useEffect, useState } from 'react'

/**
 * A short label for a rejection: the error's name for a DOMException such as
 * `NotAllowedError`, else its message.
 *
 * @param {unknown} e
 * @returns {string}
 */
function describe(e) {
  const { name, message } =
    /** @type {{ name?: unknown, message?: unknown }} */ (e ?? {})
  if (typeof name === 'string' && name && name !== 'Error') return name
  if (typeof message === 'string' && message) return message
  return 'wake lock failed'
}

/**
 * Keep the screen awake while `active` (Cook Mode). Re-acquires when the
 * tab becomes visible again, since the browser drops the lock on hide.
 * A refused request (battery saver, `NotAllowedError`) is reported as
 * `error`, never thrown.
 *
 * @param {boolean} active
 * @returns {{ supported: boolean, error: string | null }}
 */
export function useWakeLock(active) {
  const supported =
    typeof navigator !== 'undefined' &&
    typeof navigator.wakeLock?.request === 'function'
  const [failure, setFailure] = useState(/** @type {string | null} */ (null))

  useEffect(() => {
    if (!active || !supported) return undefined
    // Each run owns its flag, so a request that outlives this run (cleanup,
    // StrictMode's double invoke) is released instead of leaked.
    let cancelled = false
    let inFlight = false
    /** @type {WakeLockSentinel | null} */
    let sentinel = null

    /** @param {WakeLockSentinel} s */
    const release = (s) => {
      try {
        Promise.resolve(s.release()).catch(() => {})
      } catch {
        // already gone
      }
    }

    const acquire = () => {
      if (cancelled || inFlight) return
      if (sentinel && !sentinel.released) return
      inFlight = true
      navigator.wakeLock.request('screen').then(
        (s) => {
          inFlight = false
          if (cancelled) {
            release(s)
            return
          }
          sentinel = s
          setFailure(null)
        },
        (/** @type {unknown} */ e) => {
          inFlight = false
          if (cancelled) return
          setFailure(describe(e))
        },
      )
    }

    const onVisible = () => {
      if (document.visibilityState === 'visible') acquire()
    }

    document.addEventListener('visibilitychange', onVisible)
    acquire()
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      if (sentinel) release(sentinel)
      setFailure(null)
    }
  }, [active, supported])

  return { supported, error: active && supported ? failure : null }
}
