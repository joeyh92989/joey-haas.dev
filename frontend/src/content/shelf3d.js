// Words for the 3D shelf (#708).
// The cartridge's game until an N64 game has a play date (#755).
export const shelf3dCartridgeFallback = {
  slug: 'body-harvest',
  title: 'Body Harvest',
}

export const shelf3dCopy = {
  lede: 'My games on a 3D bookshelf.',
  fallbackTitle: 'The 3D shelf needs WebGL, and this browser has none.',
  fallbackLine: 'The spines view shows the same games.',
  fallbackAction: 'Open the spines view',
  fallbackTo: '/shelf/games?view=spines',
  // A lost WebGL context blanks the canvas; this line replaces it (#715).
  lostLine:
    'The 3D view stopped, most likely because the graphics driver reset.',
  lostAction: 'Reload the page',
  // The cozy room's still image, shown with the list when there is no WebGL,
  // the canvas runs too slowly, or `?poster=1` (#744).
  posterLine: '3D is off on this device. Every game is in the list below.',
  posterAltDark:
    'A cozy bedroom at dusk: a bookcase full of game cases beside a window with blinds, a CRT television glowing on its stand, a lamp on a side table, an N64 on the rug and a brick-built snow scene on top of the bookcase.',
  posterAltLight:
    'A cozy bedroom on a sunny afternoon: a bookcase full of game cases beside a window with blinds, a CRT television on its stand, a lamp on a side table, an N64 on the rug and a brick-built snow scene on top of the bookcase.',
  viewsLabel: 'Other views of this shelf',
  cardsLink: 'Cards',
  cardsLinkName: 'Cards view of the games shelf',
  cardsTo: '/shelf/games',
  spinesLink: 'Spines',
  spinesLinkName: 'Spines view of the games shelf',
  presetsLabel: 'Camera view',
  skipLink: 'Skip to the list of games',
  listLabel: 'Games on the shelf',
  drawerOpen: 'Open the game page',
  drawerPrevious: 'Previous',
  drawerNext: 'Next',
  drawerClose: 'Close',
  // The phone's two stages and the pick bar (#745).
  browseShelf: 'Browse the shelf',
  backToRoom: 'Back to the room',
  pickLabel: 'Case you picked',
  pickShow: 'Show',
  pickPrevious: 'Previous case',
  pickNext: 'Next case',
  touchHint:
    'Tap the bookcase to step up to it. Tap a case to slide it out; tap it again, or Show, to open it. Drag sideways to move along the shelf.',
}

// The desktop zoom (#757): the rail beside the stage, and the hover names of
// the places in the room. The rail is the keyboard route and the text twin of
// what the scene shows as pictures.
const games = (n) => (n === 1 ? '1 game' : `${n} games`)

export const shelf3dRail = {
  label: 'Zoom to a place in the room',
  gamesGroup: 'Games',
  roomGroup: 'The room',
  all: 'All games',
  wholeRoom: 'Whole room',
  count: games,
  // The bookcase's own sections are named from the data (`bookcaseSections`).
  tv: 'TV',
  n64: 'N64',
  dock: 'Switch dock',
  hoth: 'Snow scene',
  rug: 'Rug build',
  board: 'Tally board',
  nowPlaying: (title) => `Now playing: ${title}`,
  inConsole: (title) => `In the console: ${title}`,
  back: 'Back to the room',
  // The tally board's action on the stage (#759): the cards page's Overview.
  openOverview: 'Open the overview',
  overviewTo: '/shelf/games#overview',
}

// The cover wall (#758): the page controls on the stage, the keyboard proxy's
// label and the hover card's words.
export const shelf3dWall = {
  pagesLabel: 'Cover wall pages',
  previous: 'Previous page',
  next: 'Next page',
  page: (n, total) => `Page ${n} of ${total}`,
  covers: (n) => (n === 1 ? '1 cover' : `${n} covers`),
  keysLabel: (name, n) =>
    `${name}: ${n === 1 ? '1 cover' : `${n} covers`} on this page. Arrow keys move between covers, Page Up and Page Down turn the page, Enter opens one.`,
  open: 'Click to open',
  favourite: 'Favourite',
  allLabel: 'All games',
}

/**
 * Hover text by zoom target id: the props, and each section as "Nintendo 64,
 * 31 games".
 *
 * @param {Array<{ id: string, label: string, count: number }>} sections
 * @returns {Record<string, string>}
 */
export function shelf3dHoverLabels(sections) {
  const out = {
    tv: shelf3dRail.tv,
    n64: shelf3dRail.n64,
    dock: shelf3dRail.dock,
    hoth: shelf3dRail.hoth,
    rug: shelf3dRail.rug,
    board: shelf3dRail.board,
  }
  for (const s of sections) out[s.id] = `${s.label}, ${games(s.count)}`
  return out
}

// The page's description for the head, prerender, sitemap and search (#719).
export const shelf3dPage = {
  path: '/shelf/3d',
  title: '3D shelf',
  headTitle: '3D shelf · My Shelf',
  description:
    'My games as cases on a 3D bookcase: hover to pull one out, select it to see its cover, status and rating, and filter the shelf like the games list.',
}

// Camera presets above the canvas (#715); `empty` shows when none match.
export const shelf3dPresets = [
  { name: 'all', label: 'All', empty: 'No games on the shelf.' },
  {
    name: 'playing',
    label: 'Playing',
    empty: 'Nothing is being played right now.',
  },
  { name: 'favorites', label: 'Favorites', empty: 'No favorites yet.' },
]
