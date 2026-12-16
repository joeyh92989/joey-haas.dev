import { useQuery } from '@tanstack/react-query'
import { Outlet } from 'react-router'
import { vi } from 'vitest'
import { readQuery } from '../lib/adminQueries.js'

/**
 * A stand-in for a layout badge (#1080): a layout route that reads one admin
 * key, shows `pick(data)` in an `<output>` named `label`, and renders the
 * routed page below it. A page that invalidates the key makes the figure
 * follow; a page that does not leaves it where it was.
 *
 * @param {{
 *   queryKey: readonly [string, ...unknown[]],
 *   pick: (data: any) => unknown,
 *   label: string,
 * }} props
 */
export function CountsProbe({ queryKey, pick, label }) {
  const { data } = useQuery({
    ...readQuery(queryKey),
    select: (body) => String(pick(body)),
  })
  return (
    <>
      <output aria-label={label}>{data ?? ''}</output>
      <Outlet />
    </>
  )
}

/**
 * Wraps the stubbed `fetch` already in place: each `answers` path (query
 * string dropped) is served by calling its function on every request, so a
 * test changes the figure the server holds between two reads. Everything else
 * goes to the stub underneath. Returns the request count per answered path.
 *
 * @param {Record<string, () => unknown>} answers
 * @returns {Record<string, number>}
 */
export function serveCounts(answers) {
  const underneath = globalThis.fetch
  /** @type {Record<string, number>} */
  const requests = Object.fromEntries(Object.keys(answers).map((p) => [p, 0]))
  vi.stubGlobal(
    'fetch',
    async (/** @type {any} */ url, /** @type {any} */ options) => {
      const path = String(url)
        .replace(/^https?:\/\/[^/]+/, '')
        .split('?')[0]
      if (path in answers) {
        requests[path] += 1
        const body = answers[path]()
        return { ok: true, status: 200, json: async () => body }
      }
      return underneath(url, options)
    },
  )
  return requests
}
