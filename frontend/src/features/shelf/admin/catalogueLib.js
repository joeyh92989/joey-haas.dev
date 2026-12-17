import { SMALL } from '../../../components/adminDataClasses.js'
import { apiFetch } from '../../../lib/api.js'
import { DAY_YEAR_TIME } from '../../../lib/formatDate.js'
import { READ_DEADLINE_MS, withDeadline } from '../../../lib/waits.js'

// A candidate's button wraps: a title can be longer than the screen.
export const CANDIDATE = `${SMALL} h-auto! max-w-full py-1 text-left whitespace-normal! [overflow-wrap:anywhere]`

export const KIND_ORDER = ['registry', 'store', 'platform', 'resolve']

// Mirrors FORMAT_WORDS in backend/physical_sources/limits.py.
export const FORMAT_WORDS = {
  game_card: 'full game on cartridge',
  game_key_card: 'Game-Key Card',
  code_in_box: 'code in a box',
  disc: 'disc',
}

// The catalogue's platforms; a platform-less key is given one of these.
export const PLATFORM_CHOICES = [
  [508, 'Nintendo Switch 2'],
  [130, 'Nintendo Switch'],
  [4, 'Nintendo 64'],
]

export const TOTAL_LABELS = [
  ['live_editions', 'Registry editions'],
  ['live_listings', 'Store listings'],
  ['cached_games', 'Games cached'],
  ['unresolved_keys', 'Not yet searched'],
  ['pending_keys', 'Needs match'],
  ['keys_without_platform', 'No platform'],
  ['disagreements', 'Disagreements'],
]

/** GET /status as {state, status, error}; the caller decides what to set. */
export async function fetchStatus() {
  try {
    // The deadline covers the body too.
    return await withDeadline(
      async (signal) => {
        const response = await apiFetch('/api/physical/status', { signal })
        if (response.status === 401) return { state: 'unauthorized' }
        if (!response.ok) return { state: 'error' }
        return { state: 'ready', status: await response.json() }
      },
      { ms: READ_DEADLINE_MS },
    )
  } catch {
    return { state: 'error' }
  }
}

export function when(timestamp) {
  if (!timestamp) return 'never'
  const date = new Date(timestamp)
  return DAY_YEAR_TIME.format(date)
}

/** A run's outcome in words, never a colour alone. */
export function runState(run) {
  if (!run) return 'never run'
  if (run.ok === null) return run.interrupted ? 'interrupted' : 'running'
  const errors = run.errors.filter((entry) => entry.code !== 'info').length
  const parts = [run.ok ? 'ok' : 'failed']
  if (run.short_run) parts.push('short run — nothing retired')
  if (errors) parts.push(`${errors} ${errors === 1 ? 'error' : 'errors'}`)
  return parts.join(', ')
}

/** The Switch 1 registry titles IGDB could not name, in words. */
export function unmatchedWords(count) {
  return `${count} Switch 1 ${count === 1 ? 'title' : 'titles'} unmatched`
}

export function candidateLabel(candidate) {
  return candidate.year
    ? `${candidate.title} (${candidate.year})`
    : candidate.title
}

/** Keys searched without a sure match, or sold with no platform. */
/**
 * The list holds the keys both tiles count: Needs match (searched, no sure
 * match) and No platform (a store listing with no platform to search on).
 * Its total is their sum, so the sentence says so (#127).
 */
export function showingWords(shown, total, noPlatform) {
  const base = `Showing ${shown} of ${total}`
  if (!noPlatform) return `${base}.`
  return `${base}: ${total - noPlatform} to match and ${noPlatform} with no platform.`
}
