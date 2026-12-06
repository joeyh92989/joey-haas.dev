---
status: planned
kind: feature (removal)
mode: gated
---

# Remove the Blog and TIL sections

## Problem

`/blog` has one real post (plus a draft example) and `/til` has four notes. Two sections
that are nearly empty look worse than having no sections, and they still cost something to
keep: render rules, feeds, smoke checks, nav logic, search groups and e2e baselines. Joey's
call: remove both.

## Scope

**In**
- Delete the pages, content, content modules and tests for Blog and TIL.
- Remove them from nav, footer, Home, search, prerender, OG cards, the sitemap, feeds,
  `render.yaml`, `smoke.sh`, the analytics path allowlist, e2e and docs.
- Redirect old URLs so shared links still land somewhere.

**Out**
- Shared markdown machinery that trips still use stays: `vite-plugin-markdown.js`,
  `lib/markdownEntries.js`, `readPublished`, `excerpt`, `post-body.css`, `prose-classes.js`,
  the `travel` OG kind.
- `/changelog.xml` and the shelf feeds (`/shelf/feed.xml`, `/spine/feed.xml`) stay.
- Historical specs in `docs/planning/` stay as they are.
- Analytics rows already stored for `/blog*` and `/til*` stay. No migration.

## Solution

```mermaid
flowchart LR
  old["/blog, /blog/*, /til, /til/*"] -->|render.yaml 301| home["/"]
  feed["/feed.xml, /til/feed.xml, /blog/feed.xml"] -->|no longer built| gone["404 / SPA fallback"]
  cl["/changelog.xml"] --> stays["kept"]
```

## Decisions and tradeoffs

| Decision | Why | Cost |
|---|---|---|
| Delete, don't hide | Empty-but-hidden code still costs upkeep, and it was hiding that caused the problem | Bringing them back means a revert |
| Old URLs **301 to `/`** with `render.yaml` redirects `/blog`, `/blog/*`, `/til`, `/til/*` (my call) | Links in job applications or old shares land on the site, not on a blank SPA 404 | A visitor doesn't land on a specific page |
| Drop the post-level feeds (`/feed.xml`, `/til/feed.xml`, `/blog/feed.xml`) and `<link rel=alternate>` (my call) | Their only content was blog and TIL | Any subscriber's feed goes quiet |
| Tour's "The long version" link (`content/spine.js:21`) is **removed** (my call) | Its target was the post | The Tour loses its long-form link |
| Home's "latest post" record card is **removed** (my call) | Nothing left to show | Home has one card fewer; check layout on phone and desktop |
| Old changelog entries keep their text; links to `/blog…` and `/til` become plain text, plus a new dated entry for the removal (my call) | No dead links on `/stats`, and the history stays honest | A small edit to past entries |
| Analytics: drop `/blog`, `/til` from `_EXACT_PATHS` / `_PATTERNS` and the `stats.js` labels | Those paths now redirect, so no new hits | Old rows show under an unlabelled path on `/stats` if they're still in the window |

**Render note** (memory: Blueprint sync keeps removed routes): the old rewrite rules for
`/blog…` and `/til…` may stay live in the dashboard after the sync. The new redirects use the
same sources, so check the static site's Redirects/Rewrites after deploy and delete any
leftover `/blog` or `/til` rewrite that is ordered before them.

## Sources

- The researcher map of every reference (this session); `CLAUDE.md`, `frontend/CLAUDE.md`.
- `render.yaml:66-89`, `scripts/smoke.sh:67-139`, `backend/analytics.py:75-110`,
  `frontend/scripts/generate-rss.mjs:18-72`.

## Open questions

None blocking. Joey can override any "my call" above.

## Smoke check

`scripts/smoke.sh` pins `/feed.xml`, `/til/feed.xml` and the `/til` title. This PR removes
those checks and adds one: `GET /blog` and `GET /til` answer 301 with `Location: /`. The
first deploy after merge exercises it.

---

# Plan

Two agents, disjoint by file. Task 3 waits for 1 and 2.

### Task 1: frontend app and build (Sonnet)

Files: `frontend/src/**`, `frontend/scripts/**`, `frontend/index.html`, `frontend/posts/`,
`frontend/notes/`, `frontend/package.json` (only if needed).

1. Delete `pages/Blog*.jsx`, `BlogPost*`, `Til*`, `TilNote*` with their tests,
   `content/posts.js`, `content/notes.js`, `frontend/posts/` and `frontend/notes/`.
   `PostMeta.jsx` and the `BlogPosting` JSON-LD go only if grep shows no other consumer.
2. `App.jsx`: remove imports, the four routes and the `how-spine-works` redirect.
3. Nav: `navMore.js` (`hasNotes`), `RootLayout.jsx` (`navItems(hasPosts)` and the counts),
   `SiteFooter.jsx` (TIL link and RSS link). Simplify the signatures instead of passing `false`.
4. `Home.jsx`: remove the latest-post card. `spine.js:21`: remove the "long version" link.
   `Colophon.jsx:45-49` and `projects.js:62,66`: copy edits through the `writer` agent.
5. Search: `pages.js` (`BLOG_PAGE`, `TIL_PAGE`, `hasPosts` params), `searchIndex.js` groups,
   `SearchDialog.jsx`, `build-search-index.mjs` (posts and notes inputs; trips stay).
6. Build: `generate-rss.mjs` keeps only `changelog.xml`; `markdown-lib.mjs` drops
   `BLOG_GUIDS`, `rssFeed`, `writeFeed` if nothing else uses them; `prerender.mjs` and
   `prerender-lib.mjs` drop posts, notes, the feeds and the `/blog` flag; `og-card.mjs` drops the
   `blog` and `til` kinds; `index.html` drops the feed link; `stats.js` labels.
7. Update every test that grep finds (`designConsistency`, `pages.test`, `SearchDialog*`,
   nav, footer, Home, Colophon, the scripts' tests).

Acceptance: `grep -rniE "/blog|/til\b|posts\.js|notes\.js"` under `frontend/src` and
`frontend/scripts` finds only trip/changelog-unrelated hits that are explained; `npm test`
is green; `VITE_DAILY_SALT=local npm run build` passes and `dist/` has no `blog/`, `til/`,
`feed.xml`, `og/blog`, `og/til`; `dist/changelog.xml` still exists.

### Task 2: infra, backend, e2e, docs (Sonnet)

Files: `render.yaml`, `scripts/smoke.sh`, `backend/analytics.py`,
`backend/tests/test_analytics.py`, `frontend/e2e/**`, `frontend/changelog.md`, `README.md`,
`frontend/scripts/README.md`, `frontend/CLAUDE.md`.

1. `render.yaml`: remove the `/blog…` and `/til…` rules and the header comment about them; add
   redirects `/blog`, `/blog/*`, `/til`, `/til/*` → `/`, placed before the SPA catch-all.
2. `smoke.sh`: remove the `/feed.xml`, `/til/feed.xml` and `/til` title checks; add the 301
   check. Keep the shelf feeds check.
3. `analytics.py` and `test_analytics.py`: drop the paths, retarget the `/blog/../admin`
   traversal case at a live prefix, fix the route-list assertion at `:404`.
4. e2e: `routes.js`, `prose.spec.js`, `verify.spec.js`, `visual.spec.js` (drop the `post`
   entry and its four baseline PNGs), `followups-598.spec.js`, `site-mocks.js`,
   `sitemap-sample.js`. `e2e/tools/` only where an import would break.
5. `changelog.md`: links to plain text; new `## 2026-12-06` entry, drafted by `writer`.
6. Docs: README routes table and the "Writing a blog post" / "Writing a TIL note" sections,
   `frontend/scripts/README.md`, `frontend/CLAUDE.md`.

Acceptance: `cd backend && ./.venv/bin/pytest tests/test_analytics.py` green; `bash -n
scripts/smoke.sh`; `render.yaml` parses.

### Task 3: whole-branch check

Build, `npm test`, `npm run e2e` locally; final review; PR.

## Ship notes

- No migration.
- After the deploy: smoke, then check Render's static-site routes for leftover `/blog` and
  `/til` rewrites (Blueprint sync note above).
