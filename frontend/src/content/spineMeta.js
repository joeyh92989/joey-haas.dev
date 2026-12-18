import { profile } from './profile.js'

/**
 * The slice of Spine's copy the eager pages and the nav need: the name, the
 * path, the home and projects lines, the tabs and one empty-cover label.
 *
 * `spine.js` is ~26KB of tour, shelf and What's-next copy, and pulling it into
 * the entry chunk for a few strings made every first load pay for it (#977).
 * Eager code (RootLayout, Home, Projects, NotFound, Colophon, CoverImage) imports
 * from here; `spine.js` spreads this object, so the wording stays in one place.
 * `check-entry-chunk.mjs` fails the build if the full dictionary lands in the
 * entry.
 */
/** The tour. */
const links = {
  post: { to: '/shelf/how', label: 'Tour' },
  source: { href: profile.repo, label: 'Source' },
}

export const spineMeta = {
  name: 'My Shelf',
  path: '/shelf',
  projectsTagline: 'A tracker for my physical games and comics',
  /** The owner's name on every shelf page, and the way back to the portfolio. */
  byline: {
    owner: 'Joey Haas’s shelf',
    site: 'Part of joey-haas.dev',
    to: '/',
  },
  homeLine:
    'A tracker for my physical games and comics: it reads the shelf from a photo, knows which boxes hold a real cartridge, follows each comic run, and picks what to play next.',
  projectLine:
    'I built this myself: React and FastAPI on free tiers, Postgres on Neon, and a camera pointed at the shelf.',
  links,
  tabs: {
    games: { to: '/shelf/games', label: 'Games' },
    comics: { to: '/shelf/comics', label: 'Comics' },
    lists: { to: '/shelf/lists', label: 'Lists' },
    watched: { to: '/shelf/watched', label: 'Watched' },
    queue: { to: '/shelf/queue', label: 'This week' },
    next: { to: '/shelf/next', label: 'What’s next' },
    year: { to: '/shelf/year', label: 'Year in review' },
    taste: { to: '/shelf/taste', label: 'Taste Match' },
    how: { to: '/shelf/how', label: 'Tour' },
    daily: { to: '/daily', label: 'Daily game' },
  },
  /** CoverImage's label when a comic has no cover (also `spine.comics.issue.noCover`). */
  noCover: 'No cover',
}
