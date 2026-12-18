import { useCallback, useEffect, useState } from 'react'
import { readShelfPref, writeShelfPref } from '../../lib/shelf.js'
import { LIGHT_CHOICES, presetAt } from './lightPresets.js'

export const LIGHT_KEY = 'shelf.public.room.light'

/** The stored choice: a known value, else `auto` (nothing, junk, a throwing storage). */
function readChoice() {
  const stored = readShelfPref(LIGHT_KEY, '')
  return LIGHT_CHOICES.includes(stored) ? stored : 'auto'
}

/** Milliseconds from now to the next local hour, plus a beat so the clock has turned. */
function untilNextHour() {
  const now = new Date()
  const next = new Date(now)
  next.setHours(now.getHours() + 1, 0, 0, 0)
  return next.getTime() - now.getTime() + 50
}

/**
 * The room's light (#856): the visitor's choice (`auto` or a preset, kept in
 * storage as `shelf.public.room.light`; when storage throws it still holds for
 * the visit) and the preset it resolves to. Auto follows the local hour and
 * re-resolves on mount, when the tab becomes visible again or the window gains focus or is shown (`pageshow`), and at the next
 * hour boundary.
 *
 * @returns {{choice: string, preset: string, setChoice: (next: string) => void}}
 */
export function useRoomLight() {
  const [choice, setChoiceState] = useState(readChoice)
  const [hour, setHour] = useState(() => new Date().getHours())
  // Bumped by each timer, so the next one is armed even if the hour did not move.
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const refresh = () => setHour(new Date().getHours())
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    // A restored tab (bfcache) or a refocused window can be hours late too.
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', refresh)
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      setHour(new Date().getHours())
      setTick((n) => n + 1)
    }, untilNextHour())
    return () => clearTimeout(timer)
  }, [tick])

  const setChoice = useCallback((next) => {
    if (!LIGHT_CHOICES.includes(next)) return
    setChoiceState(next)
    // A choice of Auto reads the clock afresh.
    if (next === 'auto') setHour(new Date().getHours())
    writeShelfPref(LIGHT_KEY, next)
  }, [])

  return {
    choice,
    preset: choice === 'auto' ? presetAt(hour) : choice,
    setChoice,
  }
}
