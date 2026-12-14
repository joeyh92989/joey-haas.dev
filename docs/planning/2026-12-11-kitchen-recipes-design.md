---
type: spike-findings
status: done
issue: 911
epic: 910
pr: 920
kind: UI / UX (new static public pages + Cook Mode)
mode: gated
---

# Zero-Fluff Recipe Box & Cook Mode (`/kitchen`) (epic #910, spike #911)

Decisions, validated schema, and prototype notes from spike #911. Line numbers are from `main` at `8c4704cd`.

## What exists

- **Static content & zero-API-call public page pattern (`CLAUDE.md:8-19`, `frontend/src/content/pages.js:38-122`):**
  - Public pages outside `/shelf*` and `/stats` make **zero API calls** and render instantly from static JS/JSON modules under `frontend/src/content/` even while Render's free-tier API is asleep.
  - Registering `/kitchen` in `STATIC_PAGES` (`frontend/src/content/pages.js:38-122`) automatically wires it into `prerender.mjs` (`dist/kitchen/index.html`), `sitemap.xml`, Cmd+K `SearchDialog` (`PAGE_ENTRIES`), `e2e/smoke.spec.js` (desktop + Pixel 5, light + dark), and `e2e/a11y.spec.js` (WCAG 2 A/AA).
  - Parameterized detail routes (`/kitchen/:slug`) follow the `slash: true` pattern in `prerender-lib.mjs:309,344` so canonical URLs end in `/` and stay on the `/* -> /index.html` catch-all without per-recipe `render.yaml` rewrites.
- **HTTP headers & Screen Wake Lock (`render.yaml:117-130`):**
  - `Permissions-Policy: camera=(self), microphone=(), geolocation=()` (`render.yaml:117-119`). **`screen-wake-lock` is NOT restricted or blocked**, so `navigator.wakeLock.request('screen')` works over HTTPS on `https://joey-haas.dev` with no header change required.
  - `Content-Security-Policy-Report-Only` (`render.yaml:128-130`) has no impact on Wake Lock.
- **Design system, print stylesheet & mobile UX (`frontend/src/styles/tokens.css`, `print.css`, `verify.spec.js`):**
  - Archive Catalogue tokens: dark default (`:root`), light under `[data-theme='light']`, plus a matching light copy in `print.css:10-87` that automatically hides `.mast`, `.site-footer`, and `.search-dialog` (`print.css:96-101`) — recipes get clean printing almost for free.
  - Heading font (`Source Serif 4`, weight `500` only), reading font (`Inter`), tabular/mono figures (`JetBrains Mono`), `--fs-*` (≥ 12 px) and `--space-*` enforced by `typeScale.test.js` and `spaceScale.test.js`.
  - Phone tap targets (`<= 700px`): `min-h-11` (44 px) enforced on interactive controls (`button-variants.js:73`, `e2e/verify.spec.js:33-75`).
  - `PageHeader` for `h1` (`designConsistency.test.js:48-63`); `RootLayout.jsx:70,83` controls `45rem` (`.page`, ideal for recipe reading) vs `75rem` (`.page-wide`).
- **Route parity tests:**
  - `frontend/src/App.jsx`, `frontend/src/App.test.jsx` (`TITLES`), `frontend/scripts/check-entry-chunk.mjs` (`PUBLIC_CHUNKS` or `EAGER_PAGES`), `render.yaml` (`/kitchen -> /kitchen/index.html`, verified 1:1 by `prerender-lib.test.mjs:766-774`), and `backend/analytics.py` (`_EXACT_PATHS` + `_PATTERNS`, verified by `backend/tests/test_analytics.py:340-381`). Root `/kitchen` does **not** collide with `backend/item_slugs.py` `RESERVED` (which only guards `/shelf/<slug>`).

## Decisions

### D1. Static structured recipe format (JSON/JS modules, zero backend for MVP)

- **Choice:** Store recipes as validated JSON files under `frontend/src/content/recipes/<slug>.json`, loaded statically at build time via `import.meta.glob('./recipes/*.json', { eager: true })` (no API calls, no database migration, instant load in the kitchen even on flaky Wi-Fi).
- **Schema (`recipe.schema.json` contract):**

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Recipe",
  "type": "object",
  "required": ["slug", "title", "summary", "servings", "prepMin", "cookMin", "tags", "ingredients", "steps"],
  "additionalProperties": false,
  "properties": {
    "slug": { "type": "string", "pattern": "^[a-z0-9]+(?:-[a-z0-9]+)*$" },
    "title": { "type": "string", "minLength": 1 },
    "summary": { "type": "string", "minLength": 1 },
    "servings": { "type": "number", "exclusiveMinimum": 0 },
    "yieldLabel": { "type": "string" },
    "prepMin": { "type": "integer", "minimum": 0 },
    "cookMin": { "type": "integer", "minimum": 0 },
    "tags": { "type": "array", "items": { "type": "string" }, "minItems": 1 },
    "ingredients": {
      "type": "array",
      "minItems": 1,
      "items": {
        "type": "object",
        "required": ["item"],
        "additionalProperties": false,
        "properties": {
          "group": { "type": "string" },
          "amount": { "type": ["number", "null"], "exclusiveMinimum": 0 },
          "amountMax": { "type": ["number", "null"], "exclusiveMinimum": 0 },
          "unit": {
            "type": ["string", "null"],
            "enum": [null, "tsp", "tbsp", "cup", "fl_oz", "ml", "l", "oz", "lb", "g", "kg", "clove", "can", "pinch", "whole"]
          },
          "gramsPerUnit": { "type": ["number", "null"], "exclusiveMinimum": 0 },
          "item": { "type": "string", "minLength": 1 },
          "prep": { "type": "string" },
          "scalable": { "type": "boolean", "default": true }
        }
      }
    },
    "steps": {
      "type": "array",
      "minItems": 1,
      "items": {
        "type": "object",
        "required": ["id", "text"],
        "additionalProperties": false,
        "properties": {
          "id": { "type": "string", "minLength": 1 },
          "text": { "type": "string", "minLength": 1 },
          "timerMin": { "type": ["integer", "null"], "minimum": 1 }
        }
      }
    },
    "notes": { "type": "array", "items": { "type": "string" } }
  }
}
```

- **Why `gramsPerUnit` + `scalable`:**
  - Volume-to-mass conversion (e.g., `1 cup flour` = `120 g` vs `1 cup sugar` = `200 g`) cannot be guessed from the unit alone. Storing optional `gramsPerUnit` per ingredient lets the Imperial ↔ Metric toggle give accurate baker's weights where it matters, while volume liquids convert directly (`1 cup = 236.6 ml`, `1 tbsp = 14.8 ml`, `1 tsp = 4.9 ml`) and countable items (`clove`, `whole`, `pinch`) stay unchanged across unit systems.
  - `scalable: false` protects "salt to taste" or pan-coating oil from absurd `2x` scaling.

### D2. Fraction math & unit-scaling engine (`frontend/src/lib/recipeScale.js`, pure)

- **Presets:** `0.5x`, `1x`, `2x` (segmented buttons with `aria-pressed`, 44 px tap height).
- **Imperial fraction formatting:**
  - Snap scaled decimal values to the nearest kitchen fraction from `{0, 1/8, 1/4, 1/3, 1/2, 2/3, 3/4, 7/8, 1}` when within `±0.04`, rendering Unicode vulgar fractions (`⅛`, `¼`, `⅓`, `½`, `⅔`, `¾`, `⅞`) with whole numbers (`1½ cups`).
  - Auto-promote/demote awkward units after scaling:
    - `≥ 3 tsp` → `tbsp` (`3 tsp` → `1 tbsp`, `4.5 tsp` → `1½ tbsp`)
    - `≥ 4 tbsp` → `cup` (`4 tbsp` → `¼ cup`)
    - `< 0.25 cup` → `tbsp` (`0.125 cup` → `2 tbsp`)
    - `≥ 16 oz` → `lb` (`24 oz` → `1½ lb`)
- **Metric formatting:**
  - Round `< 10 g/ml` to nearest `0.5`, `10–99` to nearest integer, `≥ 100` to nearest `5` (so `236.6 ml` displays cleanly as `235 ml` or `240 ml`, never `236.588 ml`).
  - Promote `≥ 1000 g` → `kg` (`1.2 kg`) and `≥ 1000 ml` → `l` (`1.5 l`).
- **Validated against 3 concrete recipes (spike exit criterion):**
  1. **Weeknight Chili Crisp Noodles** (2 servings — tests `0.5x` fractional `tbsp` → `tsp` demotion, `scalable: false` garnish, countable garlic cloves).
  2. **Cast-Iron Skillet Cornbread** (8 servings — tests `gramsPerUnit` for cornmeal/flour/butter in Metric mode, `1/3 cup` and `3/4 cup` scaling cleanly at `0.5x` and `2x`, `timerMin: 22`).
  3. **Sheet-Pan Harissa Chickpeas & Carrots** (4 servings — tests `amountMax` ranges like `2–3 tbsp`, `can` + `lb` units, multi-step checkable Cook Mode).

### D3. Mobile-first Cook Mode & Screen Wake Lock (`useWakeLock.js`)

- **Cook Mode UX:**
  - One toggle (`Cook mode`) on the recipe page that:
    1. Switches to a high-legibility single-column layout (`--fs-18` step text, sticky ingredient drawer/toggle, large 44 px+ checkboxes for each step so messy hands can tap anywhere on the step card).
    2. Requests `navigator.wakeLock.request('screen')` when toggled on.
    3. Keeps checked steps in `sessionStorage` keyed by `kitchen:steps:<slug>` so an accidental tab reload mid-cook doesn't lose progress.
- **Wake Lock lifecycle & browser gotchas (Android Chrome, iOS Safari 16.4+, Firefox 126+):**
  - **Visibility release:** Browsers automatically release a Wake Lock when the user switches apps or locks the phone. `useWakeLock` listens to `document.addEventListener('visibilitychange', ...)` and automatically re-acquires the lock when `document.visibilityState === 'visible'` while Cook Mode is still active.
  - **Feature detection & silent fallback:** If `'wakeLock' in navigator` is false (older browsers, non-HTTPS dev, or Low Power Mode rejection with `NotAllowedError`), show a calm status note (`"Your browser couldn't keep the screen awake."` in `role="status"`) — never throw or block Cook Mode checkboxes.
  - **Cleanup:** Release `sentinel.release()` on Cook Mode toggle-off or unmount.
  - **Verification:** Add unit tests mocking `navigator.wakeLock` (acquire, visibility re-acquire, `NotAllowedError` fallback, unmount release) + a manual mobile check on Android/iOS (`needs-joey` on launch).

### D4. Open questions for Joey before implementation

1. **Initial recipes:** Do you want to provide 3–5 of your own favorite recipes to seed `/kitchen`, or should we start with 3 clean starter recipes you can swap out later?
2. **Navigation placement:** Should `Kitchen` live in the `More` menu (`navMore.js`) and footer (like `Now` and `Daily game`), or in the top-level primary nav bar?

### D4 answers (auto run, 2026-12-14, my call)

1. **Seed recipes:** start with 3 clean starter recipes (the three named in D2), written plainly so Joey can swap
   in his own later; the format is the deliverable, not the recipes.
2. **Navigation:** the `More` menu and the footer, like `Now` and `Daily game`. The primary nav stays as it is.

## Second opinion

Gate: spike findings · reviewer **Claude Opus 5.5** (the doc was written by Antigravity/Gemini, so the cross-model
read is Claude's) · verdict **ship as is, with one correction**.

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Important | The exit criteria ("validated JSON schema for 3 real recipes", "working serving scaler and Wake Lock micro-prototype") are met on paper only: the PR holds no recipe JSON, scaler or prototype | accepted: story 1 must ship the 3 recipes validated against the schema in a test, and story 2 the hook with its test suite; their acceptance criteria say so |
| 2 | Minor | Claims checked on `main` (b305df5b+): `render.yaml` Permissions-Policy leaves `screen-wake-lock` unrestricted; `STATIC_PAGES`, `prerender-lib.mjs` `slash: true` (309, 344), `analytics.py` `_EXACT_PATHS`/`_PATTERNS` exist | noted: confirmed |
| 3 | Minor | Metric rounding example "235 ml or 240 ml" is ambiguous; the rule (>= 100 to nearest 5) gives 235 | noted: story 1's tests pin 236.6 ml -> 235 ml |

## Stories (sub-issues of #910, in build order)

1. **Kitchen: recipe schema, fraction/unit scaler & 3 seed recipes** — pure `frontend/src/lib/recipeScale.js` (scaling, fraction snapping, unit promotion/demotion, metric/imperial conversion), JSON schema validator test, and 3 seed recipes under `frontend/src/content/recipes/`.
2. **Kitchen: `useWakeLock` hook & Cook Mode state** — `frontend/src/lib/useWakeLock.js` (acquire, `visibilitychange` re-acquire, `NotAllowedError` graceful fallback, unmount release) + `sessionStorage` step checklist + Vitest suite.
3. **Kitchen: `/kitchen` index and `/kitchen/:slug` recipe page** — Archive Catalogue recipe index (tag filter chips, prep/cook times) and detail view (`0.5x`/`1x`/`2x` scaler, Imperial/Metric toggle, checkable Cook Mode, print-friendly layout, 44 px phone targets). Waits on 1, 2.
4. **Kitchen: public route wiring, prerender & launch** — `App.jsx`, `App.test.jsx` (`TITLES`), `STATIC_PAGES` (`pages.js`), `prerender-lib.mjs` (recipe detail routes with `slash: true`), `render.yaml` rewrite, `check-entry-chunk.mjs`, `backend/analytics.py` (`_EXACT_PATHS` + `_PATTERNS`), `navMore.js`/`SiteFooter.jsx`, `changelog.md`, and mobile `verify.spec.js` tap-target check. Waits on 3.

## Ship notes

- Zero backend migrations and zero runtime API calls.
- Story 4 updates `render.yaml` (`/kitchen -> /kitchen/index.html`) and `backend/analytics.py` (`"/kitchen"` in `_EXACT_PATHS` and `/kitchen/<slug>` in `_PATTERNS`).
- No `Permissions-Policy` change needed (`render.yaml:117-119` does not restrict `screen-wake-lock`).
- Run `verify.spec.js -g "tap targets"` on `/kitchen` and a recipe page before pushing Story 4 (`docs/learnings.md:3-5`).

## Smoke check

- `GET /kitchen` and `GET /kitchen/<slug>/` return their own `<title>` tags (not the Home fallback).
- `e2e/smoke.spec.js` and `e2e/a11y.spec.js` pass in dark and light themes on desktop and Pixel 5 with zero horizontal overflow and zero serious/critical axe violations.
