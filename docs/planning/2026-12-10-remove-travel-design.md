---
type: design
status: done
kind: chore (removal)
mode: gated
---

# Remove the dark Travel log (epic #818, spike #819)

Removal checklist from spike #819, following `2026-11-23-remove-denver-design.md`. Line
numbers are from `main` at `ef17ed80`. The original spec,
`2026-11-08-travel-log-design.md`, stays as an archive.

## Problem

Travel shipped dark in November and no trip was ever published. It still costs upkeep
in every routing, prerender, search-index and design-system change. The site's scope is
now the shelf and the closet.

## Findings

- **No backend tables, models, routes or migrations.** The only backend reference is
  `backend/analytics.py:77` (`/travel` exact path) and `:114` (`/travel/<slug>` pattern).
  `item_slugs.py` `RESERVED` has no travel entry.
- **No `render.yaml` rule** to remove (only a comment at `:141-143`), no `smoke.sh` check,
  no CI workflow reference, no e2e spec and no visual baseline of a Travel page.
- **No changelog entry** to remove: Travel was never announced. The removal is invisible
  to visitors, so it adds none.
- **`DrawnMap`, `content/maps/` and `lib/mapFit.js` have no users outside Travel** now that
  Denver is gone: all three go.
- `exifr` is a devDependency used only by `scripts/ingest-photos.mjs`: remove it. `sharp`
  and `gray-matter` stay (other users).

## Manifest

**Delete (38 files):**

- Frontend: `pages/Travel.jsx`, `Trip.jsx` and their tests; components `TripCard`,
  `TripPhoto`, `DrawnMap` (+test), `Lightbox` (+test), `DaySection`, `PhotoGroup`,
  `PostcardCard`, `travelClasses.js`; `content/trips.js`, `content/maps/` (2 files);
  `lib/trips.js`, `lib/tripDates.js` (+test), `lib/mapFit.js` (+test).
- Data: `frontend/trips/` (the draft and its `photos.json`), `public/travel/` (6 WebPs),
  `scripts/places.json`.
- Scripts: `build-travel-images.mjs`, `trip-markdown.mjs`, `ingest-photos.mjs`, each with
  its test.
- Docs: `docs/travel-onboarding.md`.

**Edit (about 39 files):**

- Routing and layout: `App.jsx` (imports, lazy route, `:276-277`), `RootLayout.jsx`
  (`hasTrips` nav), `SiteFooter.jsx` (`hasTrips` link), `Home.jsx` (Travel card and Latest
  trip), with their tests' `content/trips.js` mocks and Travel cases.
- Design tests: `designConsistency.test.js:230` (`pages/Trip.jsx` in `EAGER_FILES`),
  `designFollowups.test.jsx` and `typeScale.test.js` (import `travelClasses`).
- Content: `content/pages.js` (`TRAVEL_PAGE`), `content/stats.js:46`,
  `lib/searchIndex.js:18`, `lib/snapshotPresence.js` comment and its test's paths.
- Build: `vite-plugin-markdown.js` (the trip branch only; posts and TIL stay),
  `scripts/prerender.mjs`, `prerender-lib.mjs` (+test), `build-search-index.mjs` (+test),
  `og-card.mjs` (`travel` kind label), `scripts/README.md` (Travel scripts section).
- E2E tools: `e2e/sitemap-sample.js`, `e2e/tools/scenarios/g2.mjs` (the g2b section),
  `e2e/tools/style-dump.mjs`, `e2e/tools/README.md`.
- Config: `frontend/.prettierignore` (drawn maps), `render.yaml` comment, `package.json`
  and lockfile (`exifr`). `.gitignore`: **keep** the trip-photo privacy globs (they stop a
  GPS-tagged original being committed and cost nothing); drop the `frontend/trips` lines.
- Backend: `analytics.py:77`, `:114`.
- Docs: `CLAUDE.md` open item (replace with "removed, see this doc"), `frontend/CLAUDE.md`
  (trip collection, `travelClasses`, "shipped dark", rewrite rule wording, Travel card),
  `README.md` (route rows, Travel log section), `docs/design-system.md` (`:290-294`,
  `:494`, `:728`).

## Risks to check in the PR

1. `prerender.mjs:91` and `prerender-lib.test.mjs:876` read `../trips` at import. Edit
   them in the same change, or confirm `readPublished` tolerates a missing folder.
2. The markdown plugin's posts and TIL output must be byte-identical before and after:
   compare `dist/` HTML for `/blog` and `/til` routes.
3. Home's visual baselines should not move (no trip was ever rendered in production);
   confirm on CI rather than assume.
4. `npm run build` with `check-entry-chunk.mjs` stays green; `npm test`, `npm run e2e` and
   backend `pytest tests/test_analytics*` pass.

## Stories (sub-issues of #818)

1. **Remove travel: delete the Travel feature in one PR** — the whole manifest above, with
   the four risk checks as acceptance criteria. One agent owns it, since it touches the
   shared files (README, CLAUDE files, App, prerender, search index) that other PRs tend to
   touch.

## Ship notes

No migration. Merging deploys the API only for the `analytics.py` change. Smoke needs no
change (it never checked `/travel`).
