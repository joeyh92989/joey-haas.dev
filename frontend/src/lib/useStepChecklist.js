// @ts-check
import { useEffect, useRef, useState } from 'react'

/** @param {string} slug */
const keyFor = (slug) => `kitchen:steps:${slug}`

/**
 * @param {string} slug
 * @returns {Set<string>}
 */
function read(slug) {
  try {
    const raw = sessionStorage.getItem(keyFor(slug))
    if (raw === null) return new Set()
    const value = JSON.parse(raw)
    if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
      return new Set()
    }
    return new Set(value)
  } catch {
    return new Set()
  }
}

/**
 * @param {string} slug
 * @param {Set<string>} checked
 */
function write(slug, checked) {
  try {
    if (checked.size === 0) sessionStorage.removeItem(keyFor(slug))
    else sessionStorage.setItem(keyFor(slug), JSON.stringify([...checked]))
  } catch {
    // storage blocked: the list still works until reload
  }
}

/**
 * The ticked-off steps of one recipe, kept in `sessionStorage` so a reload
 * mid-cook keeps them. Switching recipes re-reads that recipe's own list.
 *
 * @param {string} slug
 * @returns {{ checked: Set<string>, toggle: (id: string) => void, reset: () => void }}
 */
export function useStepChecklist(slug) {
  const [state, setState] = useState(() => ({ slug, checked: read(slug) }))
  // Re-read while rendering, so a new slug never shows the old one's checks.
  let current = state
  if (state.slug !== slug) {
    current = { slug, checked: read(slug) }
    setState(current)
  }

  // The latest committed value, so toggle can write to storage once, outside
  // the state updater (which StrictMode runs twice).
  const latest = useRef(current)
  useEffect(() => {
    latest.current = current
  })

  /** @param {string} id */
  const toggle = (id) => {
    const next = new Set(latest.current.checked)
    if (!next.delete(id)) next.add(id)
    const value = { slug, checked: next }
    latest.current = value
    write(slug, next)
    setState(value)
  }

  const reset = () => {
    const value = { slug, checked: new Set() }
    latest.current = value
    write(slug, value.checked)
    setState(value)
  }

  return { checked: current.checked, toggle, reset }
}
