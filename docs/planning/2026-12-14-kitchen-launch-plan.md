---
type: plan
status: done
issue: 1057
epic: 910
kind: feature
mode: auto
pr: 1129
---

# Kitchen: public route wiring, prerender and launch (#1057)

Spec: `docs/planning/2026-12-11-kitchen-recipes-design.md` (story 4). The pages themselves shipped in #1056
(`docs/planning/2026-12-14-kitchen-pages-design.md`); this story makes them public.

## Goal

`/kitchen` and `/kitchen/<slug>/` are routed, prerendered with their own heads, counted by analytics, reachable
from the More menu and the footer, in the changelog, and covered by the smoke, a11y and tap-target browser runs.

## Design calls (auto mode, mine)

1. **Split the recipe list out of `content/kitchen.js`.** The words stay in `content/kitchen.js` (plus `path` and
   `description` for the `STATIC_PAGES` row); the `import.meta.glob` list (`recipes`, `recipeBySlug`) moves to
   `content/recipes.js`. Why: `pages.js` and `prerender-lib.mjs` run in plain Node during the build, where
   `import.meta.glob` does not exist, so they cannot import a module that calls it. The alternative (string
   literals in `pages.js`) would duplicate the head title.
2. **Recipe heads come from the JSON files, read by `prerender.mjs` with `fs`** and passed to
   `publicRoutes({ recipes })`, like the snapshot's items. One `slash: true` route per recipe: title
   `kitchen.recipeHeadTitle(title)`, description `clip(summary)`, default image. In the sitemap like any route.
   No per-recipe `render.yaml` rule: they stay on the catch-all and are served at the slash form, as item pages are.
3. **One `render.yaml` rewrite**, `/kitchen -> /kitchen/index.html`, ahead of the catch-all (the
   `prerender-lib.test.mjs` rule test pins it 1:1). Route rewrite only; no env or header change.
4. **Analytics:** `/kitchen` in `_EXACT_PATHS`, `/kitchen/<slug>` (slug grammar) in `_PATTERNS`, so
   `test_every_public_route_in_the_app_is_counted` passes with the sample slug.
5. **Nav (spec D4 answer 2):** a More item "Kitchen" (after Daily game, before Colophon) and a footer link after
   Daily game. Primary nav unchanged.
6. **/stats names:** `PAGE_NAMES['/kitchen'] = 'Kitchen'`, and a recipe path reads as its recipe's title
   (`pageTitles.js`), so the Pages list does not show raw recipe paths.
7. **Browser coverage:** `/kitchen` joins smoke and a11y through `STATIC_PAGES`. A recipe page is added through a
   new `detailPaths()` in `e2e/routes.js` (the first recipe file, read with `fs`, so renaming a recipe does not
   break it), used by `smoke.spec.js` and `a11y.spec.js`. `verify.spec.js` tap targets add both pages.
8. **Feature status** rows for the two routes in `docs/design-system.md` (#1056 left them to this story).

Out of scope: new recipes; recipes in the Cmd+K search index (only `/kitchen` itself is searchable, via
`STATIC_PAGES`).

## Tasks

All in `frontend/` unless rooted. One implementer (me), files are disjoint from the 843/854 lanes and from
`backend/closet_*`.

1. **Content split.** New `src/content/recipes.js` (+ test moved from `kitchen.test.js`); `kitchen.js` keeps the
   words, gains `path: '/kitchen'` and `description`. Update imports in `Kitchen.jsx`, `KitchenRecipe.jsx`,
   `IngredientList.test.jsx`, `lib/kitchen.test.js`, `Kitchen.test.jsx`, `KitchenRecipe.test.jsx`.
   Accept: `npx vitest run src/content src/pages/Kitchen src/components/IngredientList src/lib/kitchen`.
2. **Routes.** `App.jsx` lazy `Kitchen`, `KitchenRecipe`; routes `kitchen`, `kitchen/:slug`. `App.test.jsx`
   `TITLES`: `/kitchen` and a recipe at its slash form (one row per route: the count test pins it; the unknown
   slug's Not found is already in `KitchenRecipe.test.jsx`). `check-entry-chunk.mjs`
   `PUBLIC_CHUNKS` += `Kitchen`, `KitchenRecipe`. Accept: `npx vitest run src/App.test.jsx scripts/check-entry-chunk.test.mjs`.
3. **Prerender.** `STATIC_PAGES` row; `publicRoutes({ recipes })` recipe routes; `prerender.mjs` reads the JSON
   files; `render.yaml` rewrite (root). Tests in `prerender-lib.test.mjs` (recipe route, slash, title,
   description) and `pages.test.js` if it lists rows. Accept: `npx vitest run scripts/prerender-lib.test.mjs src/content/pages.test.js`.
4. **Analytics** (`backend/analytics.py`, `backend/tests/test_analytics.py`: a kitchen test). Accept:
   `cd backend && ./.venv/bin/pytest tests/test_analytics.py` (main checkout's venv).
5. **Nav and footer.** `lib/navMore.js`, `SiteFooter.jsx`, their tests (`MoreMenu.test.jsx`,
   `MobileNavSheet.test.jsx`, `SiteFooter.test.jsx`, `e2e/more-menu.spec.js`). `content/stats.js` `PAGE_NAMES`;
   `lib/pageTitles.js` names `/kitchen/<slug>` with `recipeBySlug` (the search index has no recipes), falling back to
   the path for an unknown slug.
6. **Browser specs and smoke.** `e2e/routes.js` `sampleRecipe()`/`detailPaths()` (`.json` filter, sorted);
   `smoke.spec.js` asserts the recipe's own `h1` and title (not just any `h1`, which Not found would pass);
   `a11y.spec.js` runs the recipe page, plus Cook mode with a ticked step in both themes; `verify.spec.js` tap
   targets wait for `.chip` on the lazy kitchen pages and check Cook mode's step rows and Start over;
   `scripts/smoke.sh` (root).
7. **Docs.** `changelog.md` (a new `## 2026-12-14` heading: none on main at planning time; re-check before push),
   `docs/design-system.md` Feature status, the Kitchen section's "routes arrive" line and the Masthead's More
   list; `python3 scripts/docs-index.py write`.

Whole-branch accept: the CI gate set: `npm run format:check`, `npm run lint`, `npm run typecheck`,
`VITE_DAILY_SALT=local npm run knip`, full `npm test` (plus `src/lib/recipeSchema.test.js` after the split);
backend `ruff format --check`, `ruff check`, `pyright` on the touched files; `VITE_DAILY_SALT=local npm
run build` (then `ls dist/kitchen/index.html dist/kitchen/*/index.html` and their `<title>`s),
`node scripts/check-entry-chunk.mjs`, `python3 scripts/docs-index.py check`. E2E (smoke, a11y, verify tap targets
for the kitchen paths) locally only if port 4173 is free; CI's `e2e` otherwise.

## Smoke check (pinned output)

This PR changes `render.yaml` routes, so the post-deploy smoke matters. `scripts/smoke.sh` gains:

- `GET /kitchen has its own prerendered title` → `<title>Kitchen · Joey Haas</title>`;
- `GET /kitchen/<slug>/ has its own prerendered title`: the path of the first `/kitchen/<slug>/` URL in
  `sitemap.xml`, fetched from `$SITE_URL`, whose title must end ` · Kitchen · Joey Haas`; a fail when the sitemap
  has none;
- `GET /kitchen/<slug>/ has a slash canonical`.

Changing the footer changes every full-page visual baseline (the footer is on all of them), not only Home's: when
the `visual` tests go red in CI, regenerate with `gh workflow run update-visual-baselines.yml --ref
1057-kitchen-launch`, look at the new phone and desktop footers for wrapping, and push an empty commit (the
workflow's push does not start CI).

## Risks

| Risk | Mitigation |
|---|---|
| A rewrite to a file the build did not write serves an empty 200 | `prerender-lib.test.mjs` pins rewrites to written pages; the build check lists `dist/kitchen/index.html` |
| Recipe page served without its head at `/kitchen/<slug>` (no slash) | Same as item pages: every link uses `recipePath()` (slash form); canonical is the slash URL |
| `import.meta.glob` reaching Node | The split (call 1); the build runs prerender, which would fail loudly |

## Second opinion

Gate: plan. Model: Gemini (Antigravity). Conversation `f9e746fb-0853-4569-ba52-5de5ea1c23d4`. Verdict: fix first.
No `denied_actions`.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Three `TITLES` rows for two routes fails the count test | Critical | accepted: two rows; Not found for an unknown slug stays in `KitchenRecipe.test.jsx` |
| 2 | Browser gaps: tap-target run can measure the loading line; Cook mode never checked; smoke passes on Not found | Important | accepted: wait for `.chip`; Cook mode a11y (both themes) and tap-target test; smoke asserts the recipe's `h1` and title |
| 3 | Accept list misses CI gates and `docs-index.py write` | Important | accepted: full gate set in the accept line, index write in task 7 |
| 4 | smoke.sh recipe URL hard-codes the prod host; no fail when absent; no canonical | Important | accepted: path only, fetched from `$SITE_URL`, fail when absent, canonical check. The unknown-slug fall-through probe: rejected, `/shelf/<unknown>/` already proves the catch-all |
| 5 | Hard-coded route counts in `prerender-lib.test.mjs`; description punctuation | Important | accepted: counts updated, real recipes fed to the rule test and the mid-clause test |
| 6 | `fs` readers need a `.json` filter, a sort and a guard | Important | accepted: both readers filter and sort; `publicRoutes` skips rows without a slug or title and falls back when there is no summary |
| 7 | Footer change touches every full-page baseline; the workflow's push starts no CI | Important | accepted: noted in the smoke section; empty commit after the workflow |
| 8 | design-system Kitchen and Masthead lines go stale | Minor | accepted |
| 9 | `pageTitles` source for recipes unspecified; `more-menu.spec.js` list | Minor | accepted |
| 10 | Run `recipeSchema.test.js` and knip after the split | Minor | accepted |

## Finish review

- **Preflight:** `format:check`, `lint`, `typecheck`, `knip`, full `npm test` (395 files, 5702 tests), build (20 routes
  prerendered; `dist/kitchen/index.html` and one `dist/kitchen/<slug>/index.html` per recipe, each with its own
  title and a slash canonical; all four in `sitemap.xml`), `check-entry-chunk.mjs`, backend `ruff` and
  `test_analytics.py` green. `pyright` reports only the existing "pytest could not be resolved" (the same on main).
  Local e2e skipped: port 4173 was held by another process; CI runs smoke, a11y and verify.
- **Whole-branch review (Opus):** no Critical or Important findings. Minor: visual baselines (expected, see Smoke
  check); the prerender did not validate recipes (accepted: `readRecipes` runs `validateRecipe`, so a bad file fails
  the build); analytics counts any well-formed slug (noted: same as `/shelf/lists/<slug>`).
- **Screenshots** (desktop 1280 and Pixel 5, dark): the index, a recipe, Cook mode with a ticked step, the More panel,
  the phone sheet's More group and the footer. Kitchen sits after Daily game in both; More is underlined on the
  kitchen pages.

### Second opinion (final review)

Gate: final review (B-tier: `render.yaml`). Model: Gemini (Antigravity). Conversation
`f9abb8bd-e120-4172-b329-b7b9a5334770`. Verdict: fix first. No `denied_actions`.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Cook mode axe run can catch the chip's colour transition half-way | Important | accepted: that test emulates reduced motion (`base.css` makes transitions instant) |
| 2 | `violationsOn` can audit RootLayout's loading line on a lazy page | Important | accepted: it also waits for `[data-route-loading]` to be gone (every route) |
| 3 | Cook mode tap test merged rows and Start over, rounded heights | Important | accepted: separate assertions, Start over count 1, unrounded heights |
| 4 | `publicRoutes` accepts an empty or odd slug | Important | rejected: `readRecipes` now runs `validateRecipe`, whose slug grammar fails the build first |
| 5 | smoke.sh sitemap regex matches `/kitchen//`; canonical vs `$SITE_URL` | Minor | regex accepted (one non-empty segment); canonical rejected: the existing item checks use `$SITE_URL` the same way |
| 6 | Recipe smoke test skips the `data-theme` check | Minor | accepted |
| 7 | No test that More marks Kitchen on a nested recipe path | Minor | accepted: `MoreMenu.test.jsx` case; `more-menu.spec.js` comment |
| 8 | Tap-target wait on `.chip` depends on the tag count | Minor | accepted: kitchen paths wait for the `h1` and no loading line |
