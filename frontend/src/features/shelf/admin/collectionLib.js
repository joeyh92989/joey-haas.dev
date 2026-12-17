import { EMPTY_COMIC_FIELDS } from '../../../components/ItemForm.jsx'
import { finishedIn } from '../../../lib/dashboard.js'
import { ownerYear } from '../../../lib/formatDate.js'
import { NO_FILTER } from '../../../lib/shelf.js'
import { noTags } from '../../../lib/tags.js'

// The bulk bar's labels: the words beside their selects.
export const BULK_LABEL =
  'flex items-center gap-2 text-[0.8125rem] text-muted-foreground'

/** The empty selection: the shelf's filters and one null per tag group. */
export const NO_GAME_FILTER = { ...NO_FILTER, ...noTags('game') }
/** Play style has the most tags, so its chips sit behind More… past eight. */
export const TAG_LIMITS = { play_style: 8 }

export const VIEWS = ['shelf', 'list']
export const SIZES = ['comfortable', 'compact']

/** The favourites row's size; the API refuses a fifth (see shelf/commit.py). */
export const FAVORITES_LIMIT = 4
const FAVORITES_FULL = `You already have ${FAVORITES_LIMIT} favorites. Remove one first.`

/**
 * The refusal when four favourites are set. A favourite that isn't a game
 * (a comic) holds a slot the games row doesn't show, so it is named.
 */
export function favoritesFullMessage(others) {
  if (others.length === 0) return FAVORITES_FULL
  const names = others.map((item) => `“${item.title}”`).join(', ')
  return `${FAVORITES_FULL} ${names} ${others.length === 1 ? 'is a favorite' : 'are favorites'} outside Games.`
}

/** Below this many rated or favourited items, the shelf asks for ratings. */
export const NUDGE_BELOW = 5

// This page lists games; the bulk refresh here covers the same type
// (items.BULK_REFRESH_SOURCES). Comics have the same button on their page.
export const REFRESH_TYPE = 'game'

/**
 * The shelf's headline figures, computed from the admin rows: NULL
 * owned_format is owned, and only an explicit `none` is the want list.
 */
export function heroFigures(items) {
  return {
    owned: items.filter((item) => item.owned_format !== 'none').length,
    finished: items.filter((item) => item.status === 'finished').length,
    finishedThisYear: finishedIn(items, ownerYear()),
  }
}

/** The nudge's sentence, counted live from the rows. */
export function nudgeText(unrated) {
  const noun = unrated.every((item) => item.type === 'game') ? 'game' : 'item'
  const subject =
    unrated.length === 1
      ? `1 finished ${noun} has`
      : `${unrated.length} finished ${noun}s have`
  return `${subject} no rating. Rating them is what makes Play next work.`
}

export const EMPTY_FORM = {
  type: 'game',
  title: '',
  status: 'backlog',
  rating: '',
  year: '',
  owned_format: '',
  external_source: null,
  external_id: null,
  ...EMPTY_COMIC_FIELDS,
}
