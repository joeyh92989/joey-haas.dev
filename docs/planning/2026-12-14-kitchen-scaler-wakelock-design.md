---
type: design
status: done
issue: [1054, 1055]
epic: 910
pr: 1058
kind: feature / fix (pure frontend libs, no UI yet)
mode: auto
---

# Kitchen: recipe scaler, schema, seed recipes and the wake-lock hook

## Problem

`/kitchen` (epic #910) needs its engine before its pages: a recipe format that scales and converts units
cleanly, three recipes in it, and a hook that keeps the screen awake in Cook Mode. Spike #911
(`docs/planning/2026-12-11-kitchen-recipes-design.md`, D1-D3) designed all of it; nothing is built.

## Scope

In: `frontend/src/lib/recipeScale.js`, `frontend/src/lib/recipeSchema.js`, three recipes in
`frontend/src/content/recipes/*.json`, `frontend/src/lib/useWakeLock.js`, `frontend/src/lib/useStepChecklist.js`,
and their Vitest suites. Out: pages, routes, nav, changelog (#1056, #1057).

## Decisions (my call, auto)

- **No new dependency for the schema.** The repo has no JSON-schema validator; `recipeSchema.js` exports
  `validateRecipe(recipe): string[]` (empty = valid) implementing the spike's D1 schema by hand. A dependency
  for one test-time check is not worth its weight.
- **One PR closes both stories** (disjoint, small, pure).
- **Recipes are starters** (D4 answer 1), plain and correct; Joey swaps in his own later.

## Interfaces (exact)

All four `src/lib/*.js` files start with `// @ts-check` and carry JSDoc types; exports are only what tests and
#1056 use (knip).

- `recipeScale.js`
  - `formatFraction(value: number): string` — candidates 0, ⅛, ¼, ⅓, ⅜, ½, ⅝, ⅔, ¾, ⅞, 1 (fractional part);
    pick the **nearest** candidate, used only if within 0.02; else one decimal with a trailing `.0` stripped.
    A positive value never renders `"0"`: below ⅛ − 0.02 it renders one decimal (`0.1`), or `"⅛"` if that
    rounds to 0. `1.5 → "1½"`, `0.375 → "⅜"`, `0.333 → "⅓"`, `2 → "2"`, `0.99 → "1"`, `1.45 → "1.5"`.
  - `scaleIngredient(ing, factor: 0.5 | 1 | 2, system: "imperial" | "metric") →
    { amount: string | null, unit: string | null }`.
    - `effective = ing.scalable === false ? 1 : factor`; raw values `amount * effective` (and `amountMax`).
      `amount: null` → `{ amount: null, unit: ing.unit }`.
    - Countable units (`clove`, `whole`, `pinch`, `can`) never convert, `gramsPerUnit` or not.
    - **Both systems start from the stored unit and the raw scaled value**; imperial normalisation never feeds
      metric.
    - Metric-native units (`g`, `kg`, `ml`, `l`) stay metric in both systems (the author chose them), with the
      metric rounding and `kg`/`l` promotion. Imperial: normalise in sequence until stable: `tsp → tbsp` when
      `≥ 3 tsp`, `tbsp → cup` when `≥ 4 tbsp`, `cup → tbsp` when `< 0.25 cup`, `tbsp → tsp` when `< 1 tbsp`,
      `oz → lb` when `≥ 16 oz`. Thresholds are decided on **`amount`** (the low bound); `amountMax` is converted
      into the same unit.
    - Metric from imperial: mass via `gramsPerUnit` (grams per **stored** unit) when set, else `oz 28.35 g`,
      `lb 453.6 g`; volume `cup 236.6`, `tbsp 14.8`, `tsp 4.9`, `fl_oz 29.6` ml. Round: `< 10` to nearest 0.5,
      `< 100` to integer, else to nearest 5; **after** rounding, `≥ 1000 g → kg`, `≥ 1000 ml → l` (one decimal,
      `.0` stripped). The unit choice is made on `amount`; `amountMax` follows it.
    - A range renders `"2–3"` (en dash); bounds that format identically collapse to one value.
- `recipeSchema.js`: `validateRecipe(recipe: unknown): string[]` per D1: required fields; unknown keys rejected
  on the root, ingredients and steps; slug `^[a-z0-9]+(?:-[a-z0-9]+)*$`; unit enum; `Number.isFinite` and `> 0`
  for amounts, servings, `gramsPerUnit`; `Number.isInteger` for `prepMin`, `cookMin`, `timerMin`;
  `amountMax` requires a non-null `amount` and `amountMax ≥ amount`; `steps[].id` unique.
- `useWakeLock(active: boolean) → { supported: boolean, error: string | null }` — supported iff
  `typeof navigator !== "undefined" && typeof navigator.wakeLock?.request === "function"`. Each effect run owns a
  `cancelled` flag; a sentinel that resolves after cancellation is released at once (`release().catch(() => {})`).
  One request in flight at a time; re-acquire on `visibilitychange` → visible only if active and
  `!sentinel || sentinel.released`. `NotAllowedError` (or any rejection) sets `error`, never throws. No
  synchronous `setState` inside an effect body (react-hooks lint): `error` is set from the promise callbacks and
  cleared by deriving it as null when `!active`.
- `useStepChecklist(slug: string) → { checked: Set<string>, toggle(id: string): void, reset(): void }` — state
  keyed `{ slug, checked }`, re-read from storage during render when `slug` changes (the `useElapsed.js` pattern);
  `toggle`/`reset` persist directly under `kitchen:steps:<slug>`; every `sessionStorage` call in `try/catch`;
  stored data must be an array of strings, else empty.

## Plan

1. **Scaler.** `recipeScale.js` + `recipeScale.test.js`: one test per rule above with the exact strings.
2. **Schema and recipes.** `recipeSchema.js` + test (each rule rejects a bad fixture); the three recipes from
   the spike (Weeknight Chili Crisp Noodles 2 servings, Cast-Iron Skillet Cornbread 8 servings with
   `gramsPerUnit` and `timerMin: 22`, Sheet-Pan Harissa Chickpeas & Carrots 4 servings with an `amountMax`);
   a test using `import.meta.glob('../content/recipes/*.json', { eager: true, import: 'default' })` that asserts at
   least 3 files, unique slugs, `basename === slug + '.json'`, `validateRecipe` empty for each, and for every
   ingredient at all six (factor, system) pairs: a non-null `amount` gives a non-empty string, not `"0"`, free of
   `NaN`/`Infinity`/`undefined`, with a unit from D1's enum.
3. **Hooks.** `useWakeLock.js`, `useStepChecklist.js` + tests: acquire on active, re-acquire on visible,
   `NotAllowedError` → `error` set and no throw, unsupported → `supported: false`, release on inactive and on
   unmount; a request resolving after unmount (deferred promise) is released; checklist persists, toggles, resets,
   switches slug without leaking, survives corrupt and throwing storage.

Accept (from `frontend/`): `npm run format:check`, `npm run lint`, `npm run typecheck`, `VITE_DAILY_SALT=local npm run knip`,
full `npm test`, `VITE_DAILY_SALT=local npm run build`, `node scripts/check-entry-chunk.mjs`; and
`python3 scripts/docs-index.py check` at the root.

Ship notes: no migration, no route; the static site deploys unchanged pages.

## Second opinion

Gate: plan · `gemini-4-neon-high` · conversation `ab3a2249-3466-4e29-b3db-93068ec8b103` · verdict **fix first**.
Checked: `|0.375 − 1/3| = 0.0417`, so the old ±0.04 set rendered the cornbread's ¾ cup at 0.5x as "0.4".

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Critical | No ⅜/⅝; overlapping bands; "0" and "x.0" outputs | accepted: nearest candidate within 0.02, ⅜ ⅝ added, `.0` stripped, positive never "0" |
| 2 | Critical | Ranges can straddle a unit threshold; chains unspecified | accepted: unit chosen on `amount`, `amountMax` follows; normalise until stable; equal bounds collapse |
| 3 | Critical | Metric after imperial demotion inflates mass; countable vs gramsPerUnit; metric-native units; rounding gaps | accepted: both systems from stored unit and raw value; countable never converts; metric-native stays metric; `<10`/`<100`/else, kg/l after rounding |
| 4 | Critical | Wake lock leaks under StrictMode and concurrent visibility events | accepted: per-run cancel flag, release late sentinels, one in flight, no setState in effect body, deferred-promise test |
| 5 | Important | Checklist leaks across slug changes; throwing storage; non-string arrays | accepted: `{slug, checked}` re-read in render, try/catch, string-array check, tests |
| 6 | Important | Missing CI gates and `// @ts-check` | accepted: full Accept list |
| 7 | Important | Glob path and `import: 'default'`; vacuous zero match | accepted |
| 8 | Important | Validator gaps (null amount with max, duplicate step ids, Infinity, slug/filename) | accepted |
| 9 | Minor | "Doesn't throw" can't catch bad values | accepted: output invariants asserted |

Gate: final review (B-tier: 5+ code files) · `gemini-4-neon-high` · conversation `f6a378a9-9a9c-43ea-9d76-9ad9c2707a0a` ·
verdict **fix first**. Every Important finding was checked against the code before acceptance; fixes in 0ef15156.

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Important | Wake lock requests while hidden; a visible event during a pending request is dropped | accepted: no mount request when hidden; `pendingRetry` re-acquires on settle |
| 2 | Important | A synchronous `request()` throw escapes and leaves `inFlight` stuck | accepted: try/catch, test |
| 3 | Important | Checklist writes storage inside the state updater (StrictMode runs it twice) | accepted: write once outside the updater, StrictMode test |
| 4 | Important | Three scaler tests pass with their rule deleted | accepted: discriminating cases added (15 g, 29 ml, ¼ cup, 1½ tsp, 1 kg) |
| 5 | Important | Cornbread butter and sugar lack `gramsPerUnit` (metric shows ml) | accepted: 14.2 and 12.5 |
| 6 | Important | Noodles: hot oil poured onto the wet sauce; "dried or fresh" weight | accepted: oil over aromatics first; "dried" |
| 7 | Minor | StrictMode wake-lock test is weak | accepted: asserts two requests, `[true, false]` released |
| 8 | Minor | Shipped-recipe test skips null amounts; `UNITS` duplicated | accepted |
| 9 | Minor | `out()` unit typed `string` with a cast; negative `formatFraction` | accepted (type); noted (negative input, no caller) |
| 10 | Minor | Herbs `scalable: false`; half an egg at 0.5x | accepted (herbs become a garnish); noted (egg) |

Opus whole-branch review (stands in for the separate /code-review pass): approve, 3 Minor: promotion-after-rounding
test gap (fixed with #4 above), checklist `write()` in the updater (fixed with #3), schema rejection tests assert only
that an error came back (noted).
