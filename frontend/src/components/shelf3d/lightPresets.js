/**
 * The room's four light presets and the hour that picks one (#856), with no
 * three.js import, so the Light control and its hook stay light to test and
 * reuse. The single source of the hours: `room/timeOfDay.js`
 * re-exports `PRESET_NAMES` and `presetAt` from here.
 */

/** The preset names, in the order of the day. */
export const PRESET_NAMES = ['morning', 'golden', 'dusk', 'night']

/** What the Light control stores and offers: Auto, then the presets. */
export const LIGHT_CHOICES = ['auto', ...PRESET_NAMES]

/**
 * The preset for a local hour: 06:00-14:59 morning, 15:00-17:59 golden,
 * 18:00-20:59 dusk, 21:00-05:59 night.
 *
 * @param {number} hour 0 to 23.
 * @returns {string} One of `PRESET_NAMES`.
 */
export function presetAt(hour) {
  if (hour >= 6 && hour < 15) return 'morning'
  if (hour >= 15 && hour < 18) return 'golden'
  if (hour >= 18 && hour < 21) return 'dusk'
  return 'night'
}

/**
 * Whether the bedroom lamp is on until the visitor switches it (#1257): on for
 * golden, dusk and night, off for morning. A stored on or off still wins.
 *
 * @param {string} preset One of `PRESET_NAMES`.
 * @returns {boolean}
 */
export function lampDefault(preset) {
  return preset !== 'morning'
}
