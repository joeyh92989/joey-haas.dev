import { useOutletContext, useSearchParams } from 'react-router'

/**
 * Feature flags, in code on purpose: a flag's state ships in the bundle and
 * changes by PR, so it needs no Render setting. Values:
 *   'off'   never on
 *   'admin' on for a signed-in session only
 *   'on'    on for everyone
 */
export const FLAGS = {
  // Empty since #1036 retired `shelf3dRoom`. A new flag is one entry here,
  // `name: 'admin'` to start (see "Feature flags" in frontend/CLAUDE.md).
}

/** The dev-only `?flags=a,b` override. A production build drops the branch. */
function devOverride(params, name) {
  if (!import.meta.env.DEV) return false
  const named = (params.get('flags') ?? '').split(',')
  return named.includes(name)
}

/**
 * Whether a flag is on: 'checking' while an 'admin' flag waits for RootLayout's
 * session check, else true or false. An unknown name throws.
 */
export function useFlag(name) {
  const context = useOutletContext()
  const [params] = useSearchParams()
  if (!Object.hasOwn(FLAGS, name)) throw new Error(`Unknown flag: ${name}`)
  if (devOverride(params, name)) return true
  const state = FLAGS[name]
  if (state === 'on') return true
  if (state === 'off') return false
  const session = context?.session
  if (session === undefined)
    throw new Error(
      `useFlag('${name}') needs RootLayout's outlet context (no session found)`,
    )
  return session === 'checking' ? 'checking' : session === 'in'
}
