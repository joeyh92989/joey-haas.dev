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
    'A cozy bedroom at dusk: a bookcase full of game cases beside a window with blinds, a CRT television glowing on its stand, a lamp on a side table, an N64 on the rug, a wooden box of want-list games by the corner of the rug and a brick-built snow scene on top of the bookcase.',
  posterAltLight:
    'A cozy bedroom on a sunny afternoon: a bookcase full of game cases beside a window with blinds, a CRT television on its stand, a lamp on a side table, an N64 on the rug, a wooden box of want-list games by the corner of the rug and a brick-built snow scene on top of the bookcase.',
  viewsLabel: 'Other views of this shelf',
  cardsLink: 'Cards',
  cardsLinkName: 'Cards view of the games shelf',
  cardsTo: '/shelf/games',
  spinesLink: 'Spines',
  spinesLinkName: 'Spines view of the games shelf',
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

/** The lamp switch (#854): the button's label and the proxy's hover name. */
export const shelf3dLamp = { label: 'Lamp' }

/**
 * The Light control under the stage (#856): Auto follows the visitor's clock,
 * the others pin a preset. `line` is the visible caption and the live region.
 */
const LIGHT_NAMES = {
  auto: 'Auto',
  morning: 'Morning',
  golden: 'Golden',
  dusk: 'Dusk',
  night: 'Night',
}
export const shelf3dLight = {
  label: 'Light',
  names: LIGHT_NAMES,
  // "Light:" alone, for the bold lead of the caption.
  lead: 'Light:',
  current: (choice, preset) =>
    choice === 'auto'
      ? `${LIGHT_NAMES.auto} (${LIGHT_NAMES[preset]})`
      : LIGHT_NAMES[choice],
  line: (choice, preset) =>
    `${shelf3dLight.lead} ${shelf3dLight.current(choice, preset)}`,
  // The Auto option's accessible name says what it is showing.
  autoName: (preset) => `${LIGHT_NAMES.auto}, ${LIGHT_NAMES[preset]} now`,
}

/** The N64's games, as the data names the platform (`platform` filter value, #855). */
export const N64_PLATFORM = 'Nintendo 64'

/**
 * The CRT's Daily card (#855), painted on the screen when nothing is being
 * played: canvas text, so short and in capitals where the "now playing"
 * layout uses capitals.
 */
export const shelf3dCrt = {
  kicker: 'TODAY’S DAILY',
  title: 'Guess the game in six',
  caption: 'DAILY GAME',
}

export const shelf3dRail = {
  label: 'Zoom to a place in the room',
  gamesGroup: 'Games',
  roomGroup: 'The room',
  all: 'All games',
  wholeRoom: 'Whole room',
  count: games,
  // The bookcase's own sections are named from the data (`bookcaseSections`).
  tv: 'TV',
  n64: 'Console',
  board: 'Tally board',
  want: 'Want list',
  wantNote: games,
  // The labels are shared by the rail's notes and the text block without the rail.
  nowPlayingLabel: 'Now playing',
  inConsoleLabel: 'In the console',
  nowPlaying: (title) => `${shelf3dRail.nowPlayingLabel}: ${title}`,
  inConsole: (title) => `${shelf3dRail.inConsoleLabel}: ${title}`,
  // Nothing is being played (#855): the TV shows the Daily instead.
  nothingOn: 'Nothing on;',
  todaysDaily: 'today’s Daily',
  nothingOnNote: () => `${shelf3dRail.nothingOn} ${shelf3dRail.todaysDaily}`,
  // The TV's action on the stage while nothing is played, and the N64's (#855).
  openDaily: 'Open today’s Daily',
  showN64: 'Show N64 games',
  // The heading of the text block that stands in for the rail (#778).
  factsHeading: 'In the room',
  // The link beside the tally board's figures in that block (#794).
  factsOverview: 'Overview',
  back: 'Back to the room',
  // The tally board's action on the stage (#759): the cards page's Overview.
  openOverview: 'Open the overview',
  overviewTo: '/shelf/games#overview',
}

// The want box and its panel (T6): the room's Want list, as What's next's
// Out now, Preorders and Later groups (`lib/wantGroups.js` names them).
export const shelf3dWant = {
  title: 'Want list',
  // The phone's button over the box, and the strip's right side.
  button: 'Want list',
  total: games,
  empty: 'Nothing on the want list.',
  more: (n) =>
    n === 1
      ? '1 more is not on cartridge yet.'
      : `${n} more are not on cartridge yet.`,
  open: 'Open the want list',
  openTo: '/shelf/games?show=want',
  close: 'Close',
}

/**
 * Hover text by zoom target id: the props that are clickable places (the TV,
 * the console, the tally board and the want box). The Switch dock, the snow scene and the rug
 * are scenery.
 */
export function shelf3dHoverLabels() {
  return {
    tv: shelf3dRail.tv,
    n64: shelf3dRail.n64,
    board: shelf3dRail.board,
    want: shelf3dRail.want,
    lamp: shelf3dLamp.label,
  }
}

/**
 * The hover name of a bookcase case in the whole room: its section, as
 * "Nintendo 64 · 31" (platform name, case count).
 *
 * @param {{ label: string, count: number }} section
 */
export const shelf3dSectionLabel = (section) =>
  `${section.label} · ${section.count}`

// The page's description for the head, prerender, sitemap and search (#719).
export const shelf3dPage = {
  path: '/shelf/3d',
  title: '3D shelf',
  headTitle: '3D shelf · My Shelf',
  description:
    'My games as cases on a 3D bookcase: hover to pull one out, select it to see its cover, status and rating, and filter the shelf like the games list.',
}
