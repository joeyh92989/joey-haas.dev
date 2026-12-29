import { CLOSET_SANDBOX_PATH } from './closetSandbox.js'
import { profile } from './profile.js'
import { intake } from './intake.js'
import { spineMeta as spine } from './spineMeta.js'

/**
 * Projects rendered on /projects.
 *
 * Static by design: this content does not change often enough to justify a
 * network round trip on every page load, and keeping it in the bundle means
 * the public site works even when the API is asleep or down.
 *
 * `url` is null when there is no publicly reachable link. `to` is an internal
 * route, used when the project lives on this site rather than elsewhere.
 * `strip: 'favourites'` shows the collection's favorite covers. `summary` is
 * Home's one-line version of a card; `line` sits above the tech chips. `tagline`,
 * `highlights` and `links` are optional; `links` entries take `to` for a route
 * or `href` for an external URL, and carry no arrow. `closet` (`text`, `to`,
 * `label`) is a sentence and a route link under the link row, about the closet
 * sandbox. `hero` is the card's
 * picture: `slug` names `public/projects/<slug>-dark.webp` and `-light.webp`
 * (made by `scripts/project-heroes.mjs`), with `alt`, `width` and `height`,
 * `captured` (the day of the screenshot) and `note` (the caption's tail: what
 * the live page shows that the picture does not).
 * `differently` is Joey's "what I'd do differently" line, left unset until he
 * writes it; the card shows it only when it is set.
 */
export const projects = [
  {
    name: spine.name,
    tagline: spine.projectsTagline,
    line: spine.projectLine,
    description:
      'I collect games on cartridge, and nothing tracked them the way I wanted, least of all whether a box holds the full game or a download code. My Shelf does. It reads a shelf from a photograph, resolves every title against IGDB, picks tonight’s game from the backlog, and watches boutique publishers for the next cartridge worth owning.',
    highlights: [
      'A vision model reads titles off the spines for photo import. String distance scores each match; the model is never asked how sure it is.',
      'The physical catalog merges a community registry and a watch list of boutique stores. Each game shows one format, full cartridge or Game-Key Card.',
      'Play next scores the backlog on six weighted terms. A taste profile built from my ratings, favorites and finishes carries the most weight. Every pick says why.',
      'In Discover and Radar the model only ever picks positions in a list the server built. When it can’t answer, a deterministic fallback takes over.',
    ],
    links: [
      { to: spine.path, label: `Open ${spine.name}` },
      spine.links.post,
      { to: intake.path, label: intake.title },
      spine.links.source,
    ],
    closet: {
      text: 'The closet is my own tool that picks what I wear, based on the weather, the occasion and whether I’m biking. The demo’s clothes are invented.',
      to: CLOSET_SANDBOX_PATH,
      label: 'Try the closet',
    },
    tech: ['React', 'FastAPI', 'Postgres', 'Gemini', 'IGDB', 'GitHub Actions'],
    to: spine.path,
    url: null,
    strip: 'favourites',
    hero: {
      slug: 'my-shelf',
      alt: 'My Shelf’s Games page: three figures (109 owned, 58 finished, 8 finished this year), the game I’m playing now, the daily-game and Overview links, and the search box above the games count.',
      width: 1200,
      height: 560,
      /** Day the screenshot was taken: its figures are that day's. */
      captured: '2026-12-01',
      /** The caption's tail after the date: what is live on the real page. */
      note: 'the shelf has today’s figures.',
    },
    // differently: '',  // Joey's line: what I'd do differently
  },
  {
    name: 'This site',
    tagline: 'A portfolio that ships by pull request',
    summary:
      'React and Vite, FastAPI behind Google sign-in, Postgres on Neon, and a pull-request pipeline to Render.',
    description:
      'A React and Vite frontend, a FastAPI backend behind Google sign-in, Postgres on Neon, and a pull-request pipeline that deploys to Render on merge.',
    links: [
      { href: profile.repo, label: 'Source' },
      { href: `${profile.repo}/actions`, label: 'CI pipeline' },
    ],
    tech: ['React', 'Vite', 'FastAPI', 'Postgres', 'GitHub Actions', 'Render'],
    url: profile.repo,
    hero: {
      slug: 'this-site',
      alt: 'The home page of this site: the headline, a short introduction, a two-row set of action buttons, and a panel with my role, focus, stack, last ship date and the game I’m playing.',
      width: 1200,
      height: 560,
      captured: '2026-12-01',
      note: 'the home page has today’s ship date and game.',
    },
    // differently: '',  // Joey's line: what I'd do differently
  },
]
