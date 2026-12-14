// @ts-check
/**
 * Option lists for a game copy, shared by ItemForm (and the admin pages that
 * re-import them from it) and lib/intake.js, which may not import a component.
 */

/**
 * Platforms offered for a copy, cartridge-era and Nintendo first. These mirror
 * PLATFORM_NAMES in backend/sources/igdb.py, which is the authority: the API
 * refuses an id missing there, so add a platform on both sides.
 */
export const PLATFORM_OPTIONS = [
  [4, 'Nintendo 64'],
  [130, 'Nintendo Switch'],
  [508, 'Nintendo Switch 2'],
  [37, 'Nintendo 3DS'],
  [41, 'Wii U'],
  [167, 'PlayStation 5'],
  [48, 'PlayStation 4'],
  [169, 'Xbox Series X|S'],
  [49, 'Xbox One'],
  [6, 'PC'],
]

/** What a physical copy is. Blank means unknown or not physical. */
export const FORMAT_OPTIONS = [
  ['game_card', 'Full game on cartridge'],
  ['game_key_card', 'Game-Key Card'],
  ['code_in_box', 'Code in a box'],
  ['disc', 'Disc'],
]
