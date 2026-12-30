/**
 * The site's static public pages: one list for the prerendered heads
 * (scripts/prerender-lib.mjs) and the search palette's Pages group.
 *
 * `title` is the short name search shows; `headTitle` is the <title> and
 * og:title the prerender writes; `description` is the meta description,
 * clipped where its source is prose rather than a one-liner (What's next's
 * lede). The palette truncates by CSS. A new public
 * page needs its row here and a rewrite in render.yaml (see CLAUDE.md).
 */
import { clip } from '../lib/clip.js'
import { CLOSET_SANDBOX, CLOSET_SANDBOX_PATH } from './closetSandbox.js'
import { daily } from './daily.js'
import { intake } from './intake.js'
import { kitchen } from './kitchen.js'
import { profile } from './profile.js'
import { shelf3dPage } from './shelf3d.js'
import { spine } from './spine.js'
import { tasteMatch } from './tasteMatch.js'
import { watched } from './watched.js'
import { watchedQueue } from './watchedQueue.js'

const SITE_DESCRIPTION =
  'Joey Haas is a senior software engineer in Denver building payments and ledger systems, and My Shelf, a tracker for his physical game collection.'

// Written out, not clipped from the bio: the bio's first sentence is longer
// than a snippet and has no clause break that reads as a complete thought.
const ABOUT_DESCRIPTION =
  'Senior software engineer with 5 years building payments and ledger platforms, and 8 years as a product manager shipping enterprise software.'

// `keywords` are extra words search matches (pageEntry folds them into the
// matchable text). They never show as a subtitle and the prerender and
// sitemap do not read them.
const row = (path, title, headTitle, description, keywords) => ({
  path,
  title,
  headTitle,
  description,
  ...(keywords ? { keywords } : {}),
})

export const STATIC_PAGES = [
  row(
    '/',
    'Home',
    `${profile.name} · Senior software engineer, Denver`,
    SITE_DESCRIPTION,
  ),
  row('/about', 'About', `About · ${profile.name}`, ABOUT_DESCRIPTION),
  row(
    '/projects',
    'Projects',
    `Projects · ${profile.name}`,
    `What ${profile.name} builds outside work, including ${spine.name}: ${spine.projectsTagline.toLowerCase()}.`,
  ),
  row(spine.path, spine.name, `${spine.name} · ${profile.name}`, spine.tagline),
  row(
    spine.games.path,
    spine.games.title,
    `${spine.games.title} · ${spine.name}`,
    spine.games.lede,
  ),
  row(
    shelf3dPage.path,
    shelf3dPage.title,
    shelf3dPage.headTitle,
    shelf3dPage.description,
    ['3d', 'bookcase', 'bookshelf'],
  ),
  row(
    spine.next.path,
    spine.next.title,
    `${spine.next.title} · ${spine.name}`,
    clip(spine.next.lede),
  ),
  row(
    spine.how.path,
    `${spine.name} tour`,
    `${spine.tabs.how.label} · ${spine.name}`,
    spine.how.description,
  ),
  row(
    spine.comics.path,
    spine.comics.title,
    `${spine.comics.title} · ${spine.name}`,
    spine.comics.lede,
  ),
  row(intake.path, intake.title, intake.headTitle, intake.description),
  row(
    CLOSET_SANDBOX_PATH,
    CLOSET_SANDBOX.title,
    `${CLOSET_SANDBOX.title} · ${spine.name}`,
    CLOSET_SANDBOX.metaDescription,
    ['closet', 'outfit', 'wardrobe', 'clothes'],
  ),
  row(
    spine.lists.path,
    spine.lists.title,
    `${spine.lists.title} · ${spine.name}`,
    spine.lists.lede,
  ),
  row(
    tasteMatch.path,
    tasteMatch.title,
    tasteMatch.headTitle,
    tasteMatch.description,
    ['overlap', 'compare', 'quiz'],
  ),
  row(watched.path, watched.title, watched.headTitle, watched.description, [
    'films',
    'movies',
    'diary',
  ]),
  row(
    watchedQueue.path,
    watchedQueue.title,
    watchedQueue.headTitle,
    watchedQueue.description,
    ['queue', 'films', 'shows', 'week'],
  ),
  row(
    '/now',
    'Now',
    `Now · ${profile.name}`,
    `What ${profile.name} is playing and reading, what is next and what was just finished, from ${spine.name}.`,
    ['playing'],
  ),
  row(
    '/colophon',
    'Colophon',
    `Colophon · ${profile.name}`,
    `How joey-haas.dev is built: React and Vite, FastAPI and Postgres, on Render’s free tier.`,
    ['stack', 'built with'],
  ),
  row(
    '/stats',
    'Stats',
    `Stats · ${profile.name}`,
    'What joey-haas.dev sees, counted by the site itself: views, visitors, pages and referrers, with no cookies or third-party scripts, and what changed recently.',
  ),
  row(daily.path, daily.title, daily.headTitle, daily.description, [
    'puzzle',
    'guess',
  ]),
  ...(kitchen.enabled
    ? [
        row(
          kitchen.path,
          kitchen.title,
          kitchen.headTitle,
          kitchen.description,
          ['recipes', 'cooking'],
        ),
      ]
    : []),
]

/**
 * Search-only entries: places a visitor looks for that are not prerendered
 * pages (the resume file, the contact line on About), so they stay out of
 * `STATIC_PAGES`, the prerender and the sitemap.
 */
const SEARCH_ONLY_PAGES = [
  row('/resume.pdf', 'Resume (PDF)', '', 'My resume as a PDF.'),
  row('/about#contact', 'Contact', '', 'My email and LinkedIn.'),
]

/** What search lists: the static pages and the search-only entries. */
export function searchPages() {
  return [...STATIC_PAGES, ...SEARCH_ONLY_PAGES]
}
