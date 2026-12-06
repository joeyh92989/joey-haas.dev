import { MONTH_YEAR } from './formatDate.js'
import { localToday } from './statusMoves.js'

const SWITCH_2_ID = 508
const SWITCH_2_NAME = 'Nintendo Switch 2'

/**
 * The format mark's accessible name, or null for no mark. Shared by the cards
 * view (`PosterCard`) and the 3D shelf's cover wall, so a game reads the same
 * in both.
 *
 * Only copies that do not hold the whole game are marked, plus a Switch 2
 * copy whose format was never recorded: that one may be a Game-Key Card, and
 * an unmarked poster would claim a cartridge. Admin rows carry platform_id,
 * public rows only the platform name, so both are checked.
 *
 * @param {object} item
 * @returns {'Game-Key Card'|'Code in a box'|'Format not recorded'|null}
 */
export function formatMark(item) {
  if (item.physical_format === 'game_key_card') return 'Game-Key Card'
  if (item.physical_format === 'code_in_box') return 'Code in a box'
  const switch2 =
    item.platform_id === SWITCH_2_ID || item.platform === SWITCH_2_NAME
  if (switch2 && item.physical_format == null) return 'Format not recorded'
  return null
}

/** "Coming Mar 2027" for a release after today, otherwise null. */
export function comingLabel(item) {
  if (!item.release_date || item.release_date <= localToday()) return null
  const [year, month, day] = item.release_date.split('-').map(Number)
  return `Coming ${MONTH_YEAR.format(new Date(Date.UTC(year, month - 1, day)))}`
}
