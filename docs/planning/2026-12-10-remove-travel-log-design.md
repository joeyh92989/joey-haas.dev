---
type: design
status: done
issue: 805
pr: 828
kind: feature / fix (removal)
mode: gated
---

# Remove the travel log

## Problem

The travel log (`/travel`, trip pages, drawn map, lightbox, Home's Latest trip,
the photo ingest CLI) shipped dark on 2026-11-08 and no trip was ever
published. Site scope is now the shelf, the closet and site infrastructure, so
the travel code only costs build, prerender, test and review time. Issue #805.

## Scope

**In:** every travel-only file, every travel branch in shared code, travel-only
dependencies, docs that describe travel, the backend analytics path allowlist.

**Out:** `docs/planning/*` (history stays, including
`2026-11-08-travel-log-design.md`); unrelated uses of the word "travel" (the
closet's travel occasion, "pointer travel" in the 3D shelf, "time travel" tags,
"round trip" tests); the Render dashboard (no travel rule exists in
`render.yaml`; whether one lingers in the dashboard is unchecked and is Joey's
to look at).

## Solution

Pure deletion. Removal map from a research sweep of the worktree (importers
grepped per file):

```mermaid
flowchart LR
  subgraph delete[Delete whole]
    P[Travel.jsx / Trip.jsx] --> C[TripCard TripPhoto DaySection PostcardCard PhotoGroup FactsTable Lightbox DrawnMap travelClasses]
    C --> L[lib/trips lib/tripDates lib/mapFit content/trips content/maps]
    S[trip-markdown build-travel-images ingest-photos places.json]
    D[frontend/trips frontend/public/travel docs/travel-onboarding.md]
  end
  subgraph edit[Edit]
    A[App RootLayout SiteFooter Home pages.js stats.js searchIndex sharedClasses]
    B[prerender prerender-lib build-search-index og-card vite-plugin-markdown]
    E[e2e sitemap-sample, tools g2/style-dump/README]
    K[backend/analytics.py]
    G[.gitignore render.yaml comment, CLAUDE.md x2, READMEs, design-system.md]
  end
```

Shared code that stays: `Sheet.jsx` (eleven other importers; only a comment
changes), `DraftBadge.jsx` (blog/TIL), `sharp`, `opentype.js`, the markdown
toolchain, every token in `tokens.css`. `exifr` goes (only `ingest-photos.mjs`
uses it).

## Decisions and tradeoffs

- **Delete, not hide.** Shipped dark already hides it; the point is to stop
  paying for the code. Recovery is `git revert` or the planning doc. My call.
- **No changelog entry.** Travel never appeared publicly, so a public "removed"
  line would announce something nobody saw. My call.
- **`/travel` becomes the SPA 404**, the same as any unknown path. No redirect:
  the URL was never linked publicly.
- **`snapshotPresence.test.js`'s `/travel/...` probe** is a negative prefix
  probe; it stays valid with no route, so it is left alone.

## Sources

Research sweep of the worktree (importer greps for each candidate);
`CLAUDE.md` open items; issue #805; `docs/planning/2026-11-08-travel-log-design.md`.

## Open questions

None blocking. Render dashboard rules for `/travel`: Joey to glance after deploy.

## Smoke check

`scripts/smoke.sh` pins no travel path (grep: none). `/stats` path labels lose
`/travel`; the analytics allowlist drops it in the same PR.

---

# Plan

Two disjoint tasks (Sonnet), then verification. Task 1 owns everything under
`frontend/src` and `backend/`; Task 2 owns `frontend/scripts`,
`frontend/vite-plugin-markdown.js`, `frontend/e2e`, content folders,
`package.json`/lock and docs. Run sequentially in one worktree (both touch the
build).

## Task 1 — app code and backend

Files: delete `pages/Travel.jsx`, `Travel.test.jsx`, `Trip.jsx`,
`Trip.test.jsx`; `components/TripCard.jsx`, `TripPhoto.jsx`, `DaySection.jsx`,
`PostcardCard.jsx`, `PhotoGroup.jsx`, `FactsTable.jsx`, `Lightbox.jsx` (+test),
`DrawnMap.jsx` (+test), `travelClasses.js`; `lib/trips.js`, `lib/tripDates.js`
(+test), `lib/mapFit.js` (+test); `content/trips.js`, `content/maps/`.
Edit `App.jsx` (+test), `RootLayout.jsx` (+test: drop `hasTrips`),
`SiteFooter.jsx`, `Home.jsx` (+test: Latest trip and Travel card),
`content/pages.js` (`TRAVEL_PAGE`), `content/stats.js`, `lib/searchIndex.js`
(Trips group), `components/sharedClasses.js` (`FACTS_TABLE`),
`designFollowups.test.jsx`, `typeScale.test.js`, comments in `Sheet.jsx`,
`snapshotPresence.js`, `post-body.css`, `tokens.css`;
`backend/analytics.py` (`/travel` exact path and regex).

Acceptance: no import of a deleted file remains; `npm test` and `npm run lint`
green; `cd backend && ./.venv/bin/pytest tests/test_analytics*.py` green.

## Task 2 — build scripts, e2e tooling, content, docs

Files: delete `scripts/trip-markdown.mjs`, `build-travel-images.mjs`,
`ingest-photos.mjs` (each +test), `scripts/places.json`, `frontend/trips/`,
`frontend/public/travel/`, `docs/travel-onboarding.md`. Edit
`build-search-index.mjs` (+test), `prerender-lib.mjs` (+test), `prerender.mjs`
(including the `dist/travel` cleanup), `og-card.mjs`, `markdown-lib.mjs`
comment, `vite-plugin-markdown.js` (trip branch only; posts and notes stay),
`e2e/sitemap-sample.js`, `e2e/tools/scenarios/g2.mjs` (g2b and its lightbox
helper), `e2e/tools/style-dump.mjs`, `e2e/tools/README.md`. Remove `exifr`
(`npm uninstall exifr`). Docs: `.gitignore` trips block, `render.yaml` comment,
root `CLAUDE.md` (Travel open item), `frontend/CLAUDE.md`, `README.md`,
`frontend/scripts/README.md`, `docs/design-system.md`.

Acceptance: `VITE_DAILY_SALT=local npm run build` passes and `dist/` has no
`travel/`; sitemap and search index list no travel URL; `node --test` on the
scripts tests green.

## Verification (main session)

`grep -rinE "travel|\btrips?\b" frontend/src frontend/scripts frontend/e2e backend --exclude-dir=node_modules`
shows only the unrelated uses listed in Scope; full `npm test`, build, `npm run e2e`
locally or in CI; `frontend`, `backend`, `e2e`, `e2e-admin` green on the PR.

## Ship notes

No migration. No secrets or production settings change. Frontend deploy on
merge; the API redeploys through the hook for the analytics change. Smoke as
usual.
