---
type: design
status: active
issue: 1262
epic: 366
kind: fix
mode: auto
---

# Hide Kitchen until it has real recipes (#1262)

## Problem

`/kitchen` shipped (epic #910) with three seed recipes that were never cooked here. The section reads as
unfinished, so it is hidden from visitors until it has real content. Nothing is deleted.

## Decision: 404 (the NotFound page), not noindex-and-unlinked

While hidden, `/kitchen` and `/kitchen/<slug>/` fall through to the app's existing NotFound page, which
sets `noindex` itself (the static host answers 200 for unknown paths; no real 404 exists on a Render static
site). Why this over keeping the pages live but unlinked:

- A reachable page can still be found by a shared link or a crawler that kept the old URL; a 404 with noindex
  drops it from search cleanly.
- It is the same mechanism every other unknown URL uses, so no new state to test.
- Hidden means the prerender, sitemap, search index, nav and footer all agree by construction: the one flag
  removes the page from `STATIC_PAGES`, the routes, the menu links and the recipe heads.

## Design

One flag: `kitchen.enabled` in `frontend/src/content/kitchen.js` (`false` now). It gates:

| Where | When hidden |
|---|---|
| `content/pages.js` `STATIC_PAGES` row | omitted: no prerender, sitemap, search entry |
| `App.jsx` routes `kitchen`, `kitchen/:slug` | not registered: NotFound renders |
| `lib/navMore.js`, `components/SiteFooter.jsx` | no Kitchen link |
| `scripts/prerender.mjs` recipe heads | `recipes: []` (no `/kitchen/<slug>/` heads or sitemap rows) |
| `frontend/changelog.md` | the Kitchen bullet links `/kitchen`, so it is removed while hidden; the text is kept in this doc |
| `render.yaml` rewrite `/kitchen` | removed, since the rewrite test demands a rule per written page |
| `scripts/smoke.sh` | reads the flag from `kitchen.js`: hidden checks now, the old prerender checks when `enabled: true` |
| `e2e/routes.js`, e2e specs, `App.test.jsx` | hidden-state expectations, driven by the flag |

Stays: all Kitchen components, pages, recipe schema, scaler, Cook Mode, recipes and their unit tests (they
import the pages directly, not through the router). `backend/analytics/domain.py` keeps its `/kitchen`
entries: it is a whitelist of paths worth counting; old links still get counted, and the `/stats` Pages row shows plain text
"Kitchen" (cosmetic, no link). No backend change.

While hidden, `scripts/prerender.mjs` passes `recipes: []`, so it also skips recipe validation; the unit tests
(`recipeSchema`, `content/recipes`) still validate the recipe files.

### Re-enable (documented in `kitchen.js`)

1. Set `enabled: true` in `frontend/src/content/kitchen.js`.
2. Add back the `/kitchen` rewrite in `render.yaml` (the `render.yaml rewrites` test fails until you do).
3. Restore the changelog bullet below (dated the day it returns).

> [Kitchen](/kitchen): a small recipe box. Each recipe scales to half or double, switches between imperial and
> metric, and has a cook mode that keeps the screen awake and lets you tick off the steps as you go. It prints
> cleanly too. Find it under More and in the footer.

## Smoke checks pinned

`scripts/smoke.sh`: "GET /kitchen has its own prerendered title", "GET /kitchen/<slug>/ has its own
prerendered title / slash canonical" and "sitemap lists a recipe page" all exist today and would go red once
Kitchen is hidden. Replace, flag-aware: while hidden, `/sitemap.xml` has no `/kitchen` and `/kitchen` serves
the shell title, not `Kitchen · Joey Haas`.

## Tests

- `prerender-lib.test.mjs`: rewrite test follows the flag; no kitchen routes while hidden.
- `App.test.jsx`: `/kitchen` renders Not found while hidden; nav/footer have no Kitchen link.
- e2e (`routes.js`, `verify.spec.js`, `smoke.spec.js`, `more-menu.spec.js`): Kitchen cases skip or invert on the flag.
- Targeted vitest, lint, typecheck, knip pre-push; the full suite is CI's.

Gemini plan gate: OWED (quota)

## Second opinion

Gate: final review (catch-up 2026-12-21, PR #1268 merged as a253f148). Model: gemini-4-neon-high. Conversation: d4c48db2-0211-4575-9324-8c252a1fb815 (batched: PRs #1231, #1268, #1274). Verdict: fix first. No denied actions. Findings checked against main; nothing was changed. All are CI, deploy-script or docs quality; none is a production fault today.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Removing the `/kitchen` rewrite from `render.yaml` left a live Render route that served empty 200s until it was deleted by hand | Critical (Gemini); not a live fault (the route is deleted, and this incident is why PR #1274 exists) | noted: add a line to the re-enable note that flipping the flag back needs the live route checked with `render-routes-diff.sh` |
| 2 | Hidden `/kitchen` pages answer 200 with Home's head and only a client-side `noindex` | Important (Gemini); Minor (SEO) | noted |
| 3 | `smoke.sh` treats an unreadable `kitchen.js` flag as hidden and skips recipe pages | Important (Gemini); Minor | noted |
| 4 | `/kitchen` and `/kitchen/<slug>` beacons still count and show in public stats | Important | accepted: same gap as bug #1280 (the public stats filter); added there |
| 5 | No CI test that prerender omits Kitchen pages and sitemap entries when hidden | Important (Gemini); Minor | noted |
| 6 | The re-enable checklist omits baselines and `design-system.md` | Minor | noted |
| 7 | Seed recipes are still in the Stats bundle | Minor | noted |
| 8 | The e2e test does not assert `noindex` or a recipe path | Minor | noted |
| 9 | A published changelog entry was edited | Minor | noted |
| 10 | The plan's frontmatter says `active` with no `pr` | Minor | noted |

Bugs filed: none new; finding 4 is covered by #1280.
