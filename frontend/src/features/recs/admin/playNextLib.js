export const SIZES = [
  ['any', 'Any'],
  ['short', 'Short'],
  ['medium', 'Medium'],
  ['long', 'Long'],
]

/** What the engine picks from (recommendation engine spec): each type has
 *  its own size bands, and moods and platforms are games' alone. */
export const TYPES = [
  ['game', 'Game'],
  ['comic', 'Comic'],
  ['movie', 'Movie'],
]

export const SIZE_HINTS = {
  game: { short: 'under 6 h', medium: '6–15 h', long: '15 h+' },
  comic: {
    short: '4 issues left or fewer',
    medium: '5–12 left',
    long: '13+ left',
  },
  movie: {
    short: '100 min or less',
    medium: 'up to 140 min',
    long: 'over 140 min',
  },
}

export const MOODS = [
  ['cozy', 'Cozy'],
  ['story', 'Story'],
  ['action', 'Action'],
  ['creepy', 'Creepy'],
  ['brainy', 'Brainy'],
  ['chaotic', 'Chaotic'],
]

/** Below this many rated or favourited games, the picks have little to go on. */
export const PROFILE_NUDGE_BELOW = 5

export const GENRES_SHOWN = 3

/** A comic or movie starts by its status, never the pin (spec, decisions). */
export const START_LABELS = { comic: 'Start reading', movie: 'Start watching' }

export function toggle(list, value) {
  return list.includes(value)
    ? list.filter((entry) => entry !== value)
    : [...list, value]
}
