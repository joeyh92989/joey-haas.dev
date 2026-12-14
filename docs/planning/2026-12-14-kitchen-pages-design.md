---
type: design
status: done
issue: 1056
epic: 910
kind: UI / UX
mode: auto
pr: 1125
---

# Kitchen: the `/kitchen` index and the `/kitchen/:slug` recipe page

## Problem

Epic #910 ships a recipe box with Cook Mode. The engine is merged (#1058: `recipeScale.js`, `recipeSchema.js`,
`useWakeLock.js`, `useStepChecklist.js`, three recipes in `src/content/recipes/`). Visitors still have nothing to
look at: there is no index and no recipe page. Spike #911 (`2026-12-11-kitchen-recipes-design.md`, D2 and D3)
decided what they do. This story builds the two pages.

## Scope

**In:** the index page, the recipe page, the components they use, their words, their class module, the
print rules in `print.css`, the design-system rule for them, and unit tests (behaviour plus axe per DOM state; contrast in both themes is a browser check, below).

**Out (#1057 owns it):** route registration in `App.jsx`, `App.test.jsx` `TITLES`, `STATIC_PAGES`, prerender
rows, `render.yaml`, `check-entry-chunk.mjs` `PUBLIC_CHUNKS`, `analytics.py`, nav and footer, the changelog
line, the Feature status rows in `docs/design-system.md`, and the e2e smoke and a11y specs.

**How the pages are reached and tested before #1057 (my call):** components and tests only. Nothing in the
shipped app imports the pages, so they add nothing to any chunk and no visitor can reach them. The tests mount
them in a `MemoryRouter` with the same paths #1057 will register (`/kitchen`, `/kitchen/:slug`). knip counts
a test as an entry, so the pages are not unused files. The finish review mounts them on a **temporary,
uncommitted** route in a local dev build to take screenshots and run axe with colour contrast in both themes
(jsdom cannot measure contrast); that change is reverted before any commit and the results are recorded here.
The unit tests run axe (no contrast) once per DOM state; the CI check of contrast in both themes arrives with
#1057's `e2e/a11y.spec.js` rows for the two routes.

## Solution

```mermaid
flowchart LR
  JSON["content/recipes/*.json"] --> C["content/kitchen.js<br/>recipes, recipeBySlug, words"]
  C --> K["pages/Kitchen.jsx<br/>index"]
  C --> R["pages/KitchenRecipe.jsx<br/>recipe page"]
  L["lib/kitchen.js<br/>tags, unit words, groups, minutes"] --> K
  L --> I
  S["lib/recipeScale.js (#1058)"] --> I["components/IngredientList.jsx"]
  R --> I
  R --> ST["components/RecipeSteps.jsx"]
  H1["lib/useStepChecklist.js (#1058)"] --> ST
  H2["lib/useWakeLock.js (#1058)"] --> R
```

### Layout (my call)

No designer mockup: the spike fixed the behaviour, and the parts below are all existing components and tokens,
so a mockup would only restate them. The call, grounded in `docs/design-system.md` and the pages it is closest
to:

- **Both pages sit in the 45rem reading column** (the default `.page`, not `WIDE_ROUTES`). A recipe is read
  and cooked from, like `/now`, not browsed in a grid like the shelf. It also keeps #1057 free of a
  `RootLayout` change.
- **`/kitchen` is a light List page.** There is no area band (`SpineHeader` is the shelf's alone), so the top is
  `PageHeader` with no trail: title "Kitchen" and a one-line lede. Then one labelled chip row, **Tag**
  (`FilterChips labelled`, single-select, counts from the unfiltered list, hidden at zero unless pressed, the
  pressed chip clears it), then a muted `role="status"` count line ("3 recipes", "1 of 3 recipes"), then the
  recipes as a `ul role="list"` of **`RecordCard`s**: the index card is the Archive Catalogue's own image of
  a recipe box. No catalogue number: the box is alphabetical, so a number would change whenever a recipe is
  added, and `CatalogueNumber` is for collections with a stable order. The strip's label is the times in
  mono ("Prep 10 min · Cook 30 min"); the body is the title as an `h2` link (serif, the card is one link
  through a stretched `::after`, as `/now`'s playing card; the href is `recipePath(slug)`, the slash form
  `/kitchen/<slug>/` that #1057 prerenders with `slash: true`), the summary, then the tags as `TagList`. The
  selected tag lives in `?tag=` (replace, no history entry), so "vegan recipes" is a link; an unknown tag in
  the URL is ignored.
- **`/kitchen/:slug` is a Detail page at reading width.** `PageHeader` with the trail Kitchen / title, the `h1`
  and the summary as lede. Then the figures as a `StatTiles balanced` row (three across from a 40rem container, two plus one full
  width on a phone): **Prep** and **Cook** (`minutes`), and **Makes**: the scaled servings as the value and
  the yield word as its detail (`yieldLabel`, else "servings"; a trailing "s" dropped when the value is
  exactly "1", so the noodles at 0.5x read "1" / "bowl"). Then one **controls `Card`** holding three
  labelled rows (`CTL_ROW_WIDE`/`CTL_LABEL` from `shelfClasses.js`: the 6rem label track fits "Cook mode"): **Scale** (0.5×,
  1×, 2×), **Units** (Imperial, Metric) and **Cook mode** (one toggle). Every control is `Button
  variant="chip" size="chip"` with `aria-pressed` (the design rule "a choice is a chip"), 44px on a phone
  through `tap-phone`. Scale and Units chips show pressed by the chip variant's heavier word, ink outline
  and 3px accent bar (the pressed fill equals the card, so the fill is not what carries it); the Cook
  mode toggle adds `PRESSED_FILL` (ink fill), as `FilterChips` does for a toggle. Scale and Units are single-select groups that always keep one pressed (pressing the pressed
  one does nothing); each row is a `role="group"` named by its visible label. Under the card a muted
  `role="status"` line, always mounted, carries the wake-lock note when there is one.
- **Ingredients** (`h2`, the prose section head) are a ledger: one row per ingredient, the amount and unit in
  a fixed mono column with tabular figures, the item and its prep beside it, a `--line-card` hairline under
  each row (the `/now` ledger). Rows with a `group` sit under an `h3` per group, in order of first use. An
  ingredient with no amount ("herbs, to finish") has an empty amount cell.
- **Steps** (`h2`) are an `ol`. Each step has a mono "Step N" label and, with `timerMin`, a mono "22 min"
  mark after it, in and out of Cook mode (the label is the print's numbering too, since Preflight drops
  list markers).
- **Cook mode** keeps the same page and the same column, and changes the steps: each becomes a full-width
  `label` around a native checkbox (24px box drawn with `accent-color: var(--accent)`, checked by the browser axe
  run in both themes, the whole row a 44px+ target at every width so a wet thumb can
  hit it anywhere), step text at `--fs-18`. A checked step keeps its words in `--text-2` with a line-through
  (never faded with opacity), and the box carries the state. Above the list, a `role="status"` progress line
  ("2 of 4 steps done") and a **Start over** button (`Button variant="outline" size="sm"` with `tap-phone`, mounted for as long
  as Cook mode is on and disabled with nothing ticked, so focus never lands on a vanished control) that
  clears the ticks (no confirm: a slip costs two taps). The progress counts only ticks whose id is one of
  this recipe's steps (a stale stored id never gives "5 of 4").
  Ingredients stay where they are, one scroll up; the spike's sticky ingredient drawer is not built, because
  on a 400px phone it would cover the step being cooked.
- **Cook mode starts on** when the recipe already has ticked steps (of its own step ids) in `sessionStorage`
  (a reload mid-cook comes back as it was), else off. It is not kept anywhere else.
- **One recipe, one state.** `KitchenRecipe` is a thin guard: an unknown slug returns `NotFound` before any
  page hook runs (so it never sets a title or asks for a wake lock), else it renders `RecipeView
  key={slug}`, so moving between recipes resets scale, units and Cook mode.
- **Notes**, when a recipe has them, are an `h2` "Notes" and a `ul` after the steps.
- **Wake lock.** `useWakeLock(cookMode)`. When Cook mode is on and the browser has no wake lock or refuses it,
  the status line says "Your browser couldn’t keep the screen awake." Cook mode works either way.
- **Print** through `print.css`. Its rules sit in the `base` layer, below the utilities, so each kitchen rule
  is `!important` (which reverses by layer and beats a utility). Everything marked `data-print="hide"` is hidden
  (a wrapper around the tag chips and the count, the controls card and its status line, Start over and the
  progress line), and so are `.kitchen .crumbs` (scoped, so other pages' print is unchanged) and the Cook mode
  checkboxes; a checked step prints in ink without its line-through; ingredient rows and steps do not split
  across pages; steps keep their "Step N" labels as the numbering. The print
  shows whatever scale and units are on screen, which is the point of printing from the page.
- **Unknown slug** renders `NotFound`.

Words live in `content/kitchen.js` (UI copy is Joey's to edit; it is short and plain, written to
`docs/voice.md`). Units read as a cook writes them (`lib/kitchen.js` `unitWord`): `tsp`, `tbsp`, `oz`, `lb`,
`g`, `kg`, `ml`, `l` as abbreviations; `fl_oz` as "fl oz"; `cup`, `clove`, `can`, `pinch` plural unless the
amount is 1 or a fraction under 1; `whole` and a null unit print no unit word ("1 lemon"). Tags read as words:
`sheet-pan` → "Sheet pan".

### Accessibility

- One `h1` per page (from `PageHeader`); `h2` sections, `h3` ingredient groups.
- Every chip is a real `button` with `aria-pressed`, in a `role="group"` with `aria-labelledby` its visible
  label; 44px on a phone (`tap-phone`); the 2px accent ring from the Button look.
- Cook-mode steps are native checkboxes inside their `label`, so the step text is the accessible name.
- Status lines are always mounted `role="status"` regions, so their changes are announced.
- Colour is never alone: pressed chips have a heavier word, a darker outline and the accent bar; a checked step
  has its checkbox and a line-through.
- Text uses existing measured pairs only (`--text`, `--text-2` on `--bg` and `--surface`), which
  `contrast.test.js` already measures; no new token. The native checkbox and the chips on the card are checked
  by the finish review's browser axe run in both themes, and in CI once #1057 adds the routes to
  `e2e/a11y.spec.js`.

## Decisions and tradeoffs

| Decision | Why | Rejected |
|---|---|---|
| Pages mounted only in tests until #1057 | #1057 owns routing; no dead route ships | A flagged route: needs `FLAGS`, `FlaggedRoute`, `TITLED_ELSEWHERE`, all undone a story later |
| `RecordCard` without a number on the index | the recipe-box image in the existing system; order is alphabetical, not stable | `PosterCard` (no cover art); numbered cards |
| Reading column on both pages | a recipe is read; no `RootLayout` change | `page-wide` grid of cards for three recipes |
| Chips for scale, units and Cook mode | the design rule "a choice is a chip"; `aria-pressed` per the AC | radio inputs drawn as chips (the AC names `aria-pressed`); a primary Cook mode button |
| Own small choice row, not `FilterChips`, on the recipe page | `FilterChips` clears a group when its pressed chip is pressed; scale and units must always hold one | bending `FilterChips` with a "required" flag for one caller |
| No sticky ingredient drawer | it covers the current step on a phone | the spike's drawer |
| Cook mode not persisted, but restored when ticks exist | a reload mid-cook returns to where you were without a new storage key | a `kitchen:cook:<slug>` key |
| Units and scale not persisted | three recipes; keeps the story small. A metric preference key is a follow-up if Joey wants it | `localStorage` units preference |
| Print via `data-print="hide"` in `print.css`, `!important` | the AC says print.css; one attribute is reusable by later pages; `!important` because print.css is in `base` | Tailwind `print:hidden` on each element |
| Thin guard + `RecipeView key={slug}` | no page hooks on an unknown slug; state resets between recipes | resetting each state on slug change |

## Sources

- `docs/design-system.md` (Page types, One of each, Charts and tools "a choice is a chip", Prose pages, Widths)
- `frontend/CLAUDE.md` (class modules, `tap-phone`, no opacity on text, `check-entry-chunk` class lists, knip)
- `frontend/src/pages/Now.jsx` (ledger rows, the stretched-link record card), `src/components/FilterChips.jsx`,
  `RecordCard.jsx`, `StatTile.jsx`, `TagList.jsx`, `PageHeader.jsx`, `src/lib/axe.test-util.js`
- Spike: `2026-12-11-kitchen-recipes-design.md` (D2, D3); foundations: `2026-12-14-kitchen-scaler-wakelock-design.md`

## Open questions

None blocking. For Joey at review: the lede and empty words, and whether to keep a metric preference.

## Smoke check

None in this PR: no route ships. #1057 adds the title and smoke checks for `/kitchen` and a recipe page.

## Plan

Model: every task on Sonnet. Each task runs its own tests, `npm run format`, `npm run lint` and
`npm run typecheck` before its commit. Tests use `MemoryRouter` with `Routes` at `/kitchen` and
`/kitchen/:slug`.

### Task 1. Helpers, words and recipe list

Files: `frontend/src/lib/kitchen.js` (new, `// @ts-check`), `frontend/src/lib/kitchen.test.js`,
`frontend/src/content/kitchen.js` (new), `frontend/src/content/kitchen.test.js`.

- `lib/kitchen.js` exports (only what the pages and tests use):
  - `tagWord(tag)`: hyphens to spaces, first letter capital (`sheet-pan` → "Sheet pan").
    - `unitWord(unit, amount)`: `amount` is `scaleIngredient`'s string or null. Singular iff the amount is
    exactly "1", a lone vulgar fraction under 1 ("½"), or a decimal under 1 ("0.5"); a range ("1–2") and a
    null amount are plural. Plurals: `cup`→cups, `clove`→cloves, `can`→cans, `pinch`→pinches; `fl_oz`→"fl oz";
    `tsp tbsp oz lb g kg ml l` unchanged; `whole` and null → `''`.
  - `recipePath(slug)`: `/kitchen/${slug}/`.
  - `yieldWord(label, amount)`: `label ?? 'servings'`, trailing "s" dropped when `amount === '1'`.
  - `doneCount(steps, checked)`: ticks whose id is one of `steps`.
  - `tagCounts(recipes)`: `[{ value, label, count }]` sorted by label, counts over all recipes.
    - `minutes(n)`: "0 min", "10 min"; 60 and over as "1 hr 15 min" / "1 hr".
  - `ingredientGroups(ingredients)`: `[{ group: string | null, items }]` in order of first use; consecutive
    and non-consecutive entries of one group join it.
  - `servingsAt(servings, factor)`: `formatFraction(servings * factor)`.
- `content/kitchen.js`: `recipes` from `import.meta.glob('./recipes/*.json', { eager: true, import:
  'default' })`, sorted by title; `recipeBySlug(slug)` (undefined when unknown); `kitchen` words (title,
  lede, head titles, count line function, control labels, wake-lock note (curly apostrophe, per `docs/voice.md`), progress line function, Start over,
  step label, timer word, section heads).
- Tests: each helper rule with exact strings (plural and singular units incl. "½ cup", "1 cup", "1½ cups",
  "1–2 cloves", "0.5 cup", "1 pinch"/"2 pinches", a null amount with a unit, `fl_oz`, `whole`, null);
  `recipePath`; `yieldWord` ("1"/"bowls" → "bowl", "4"/undefined → "servings"); `doneCount` ignoring a stale
  id; `tagCounts` on the three recipes; `minutes(75)` "1 hr 15 min",
  `minutes(60)` "1 hr"; groups order; `recipes` sorted, three entries, `recipeBySlug` hit and miss.

Accept: `npx vitest run src/lib/kitchen.test.js src/content/kitchen.test.js`.

### Task 2. Class module and print rules

Files: `frontend/src/components/kitchenClasses.js` (new), `frontend/scripts/check-entry-chunk.test.mjs`
(add `kitchenClasses` to `PUBLIC_CLASS_MODULES`), `frontend/src/styles/print.css`.

- `kitchenClasses.js`: area-named constants with a doc line each (`KITCHEN_LIST`, `KITCHEN_CARD_LINK`,
  `KITCHEN_CHOICE_ROW`, `KITCHEN_INGREDIENT_ROW`, `KITCHEN_AMOUNT`, `KITCHEN_STEP`, `KITCHEN_COOK_STEP`,
  `KITCHEN_CHECKBOX`, ...). Tokens only; `--space-*` steps or Tailwind spacing; nothing under 12px; class
  strings written out whole. No constant name that another `*Classes.js` module uses with a different value.
- `print.css`, inside `@media print`, after the existing rules, every declaration `!important` (the sheet is
  in `base`, below the utilities): `[data-print='hide'], .kitchen .crumbs, .kitchen-step
  input[type='checkbox'] { display: none !important; }`; `.kitchen-ingredients li, .kitchen-steps li {
  break-inside: avoid !important; }`; `.kitchen-step-done { text-decoration: none !important; color:
  var(--text) !important; }`. Do not touch the generated token block. (`.kitchen` is the pages' root class.)
- Tests: `classCollisions.test.js`, `typeScale.test.js`, `spaceScale.test.js`, `classSpacing.test.js`,
  `check-entry-chunk.test.mjs` and `contrast.test.js` pass; add cases to the
  existing `src/print.test.js` asserting the kitchen rules sit inside `@media print` and are `!important`.
  The finish review checks them in a browser with print emulation.

Accept: `npx vitest run src/print.test.js src/classCollisions.test.js src/typeScale.test.js src/spaceScale.test.js src/classSpacing.test.js src/contrast.test.js scripts/check-entry-chunk.test.mjs`
(paths as they are in the repo; the implementer adjusts a path that lives elsewhere and says so).

### Task 3. Ingredient list and steps

Files: `frontend/src/components/IngredientList.jsx`, `IngredientList.test.jsx`,
`frontend/src/components/RecipeSteps.jsx`, `RecipeSteps.test.jsx`.

- `IngredientList({ ingredients, factor, system })`: groups (`h3` per named group), one `li` per ingredient
  with the amount cell (`scaleIngredient` amount + `unitWord`) and the item cell (item, then ", prep").
- `RecipeSteps({ steps, cook, checked, onToggle })`: an `ol`; every step has its "Step N" label and timer
  mark; out of Cook mode then the text; in Cook mode each `li` holds a `label` with a checkbox
  (`checked.has(id)`, `onChange` → `onToggle(id)`), the label, the mark and the text at `--fs-18`; a checked
  step carries `kitchen-step-done`.
- Tests: the cornbread at 1x imperial shows its cups as written; at 2x and metric the expected strings from
  `scaleIngredient` (assert a few exact rows, e.g. harissa chickpeas carrots "1–1½ lb" at 1x and "2–3 lb" at
  2x, "1 lemon" with no unit word, the herbs row with an empty amount); groups render `h3`s (fixture recipe in
  the test); steps: timer mark and "Step N" shown in and out of Cook mode, Cook mode checkboxes named by the step
  text, a click calls `onToggle` with the id, checked state reflected; axe clean (`axeViolations`) in Cook
  mode and out.

Accept: `npx vitest run src/components/IngredientList.test.jsx src/components/RecipeSteps.test.jsx`.

### Task 4. The index page

Files: `frontend/src/pages/Kitchen.jsx`, `frontend/src/pages/Kitchen.test.jsx`.

- As Layout above: `usePageTitle`, `PageHeader` (no trail), `FilterChips labelled` with one Tag group from
  `tagCounts`, the count line, the `RecordCard` list. Tag state in `?tag=` via `useSearchParams` with
  `replace`. The page root has class `kitchen`; a `div data-print="hide"` wraps the chip row and the count.
- Tests: three cards with titles linking to `/kitchen/<slug>/`, prep and cook times on each; the Tag row is
  labelled and its chips have `aria-pressed`; pressing "Vegan" leaves the vegan recipes, sets `?tag=vegan`,
  and the count says "1 of 3 recipes" (or the real count); pressing it again restores all; `?tag=nope` shows
  all; document title; one `h1`; axe clean.

Accept: `npx vitest run src/pages/Kitchen.test.jsx`.

### Task 5. The recipe page

Files: `frontend/src/pages/KitchenRecipe.jsx`, `frontend/src/pages/KitchenRecipe.test.jsx`.

- As Layout above: `KitchenRecipe` is the guard (`useParams().slug` → `recipeBySlug`, else `<NotFound />`,
  else `<RecipeView key={slug} recipe={recipe} />`). `RecipeView`: root class `kitchen`; `usePageTitle`;
  `PageHeader` with the trail (Kitchen → `/kitchen`, then the title); `StatTiles balanced` (Prep, Cook, Makes
  with `yieldWord`); the controls `Card` with the three chip rows (`CTL_ROW_WIDE`, `role="group"`,
  `aria-labelledby`, `size="chip"`, `tap-phone`, `PRESSED_FILL` on Cook mode); the always-mounted status line;
  `IngredientList`; `RecipeSteps` fed by `useStepChecklist(slug)`; `useWakeLock(cook)`; the progress line
  (`doneCount`) and Start over in Cook mode; Notes when present; `data-print="hide"` on the controls card,
  status line, progress and Start over. Cook mode starts on when `doneCount > 0`.
- Tests (stub `navigator.wakeLock` per test, clear `sessionStorage` in `afterEach`): the 1x chip pressed by
  default and 2x changes an ingredient row and Serves; pressing the pressed chip keeps it pressed; Metric
  changes a cup row to ml or g; Cook mode toggles `aria-pressed`, shows checkboxes and requests the wake lock;
  ticking a step updates the progress line and `sessionStorage`; a remount with stored ticks starts in Cook mode
  with the box ticked; Start over clears; no wake lock (`navigator.wakeLock` undefined) shows the note in the
  status line and Cook mode still works; a rejected request (`NotAllowedError`) shows the note; Cook mode off
  releases the sentinel; unknown slug renders Not found, keeps Not found's title and never calls
  `navigator.wakeLock.request`; moving from one recipe to another (a navigation inside the same router)
  resets scale and Cook mode; a stored stale step id does not count; Notes render for the cornbread and not
  for the chickpeas; Makes reads "1" / "bowl" for the noodles at 0.5x; every `button` has `tap-phone`;
  document title; one `h1`; axe clean, Cook mode on and off.

Accept: `npx vitest run src/pages/KitchenRecipe.test.jsx`.

### Task 6. Design-system rule

Files: `docs/design-system.md`.

- Add a **Kitchen** section: the index is a List page without an area band (`PageHeader`, a labelled Tag row,
  `RecordCard`s with the times on the strip and no number); the recipe page is a Detail page at reading width
  (trail, figures, the controls card of chip rows that always hold one choice, the ingredient ledger, steps,
  Cook mode's checkbox rows); `data-print="hide"` is how a page leaves a control out of print. The Feature
  status rows wait for #1057.

Accept: `python3 scripts/docs-index.py write && python3 scripts/docs-index.py check` (root).

### Accept (whole branch, from `frontend/`)

`npm run format:check`, `npm run lint`, `npm run typecheck`, `VITE_DAILY_SALT=local npm run knip`, full
`npm test`, `VITE_DAILY_SALT=local npm run build`, `node scripts/check-entry-chunk.mjs`; at the root
`python3 scripts/docs-index.py check`.

### Ship notes

No migration, no route, no env change. The static site deploys with no visible change until #1057.

## Second opinion

Gate: plan · Gemini through Antigravity (`agy-call.sh plan`) · conversation `a58ca5bd-6192-4247-92e2-b9352cbae2e5` ·
verdict **fix first**. Each claim was checked against the code (`frontend/CLAUDE.md` layers section for #1,
`useStepChecklist.js` and `App.jsx` for #2, `PageHeader.jsx` for #3, the recipe JSON for #4 and #7,
`overviewClasses.js` `STAT_TILES_BALANCED_COLUMNS` and `shelfClasses.js` `CTL_ROW_WIDE` for #6 and #7,
`prerender-lib.mjs` `slash: true` for #8, `axe.test-util.js` for #9). No denied actions.

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Critical | `print.css` is in `base`, so plain print rules lose to utilities; Cook mode dropped "Step N", and Preflight drops list markers | accepted: every kitchen print rule `!important`; "Step N" kept in every mode as the numbering; print emulation in the finish review |
| 2 | Critical | State leaks across `:slug` changes; stale stored ids miscount; unknown slug runs page hooks | accepted: thin guard + `RecipeView key={slug}`; `doneCount` intersects step ids; tests for both |
| 3 | Important | No "breadcrumb wrapper" to mark | accepted: `.kitchen .crumbs` hidden in print.css, scoped to the kitchen pages |
| 4 | Important | `notes` not rendered | accepted: optional Notes section, tested present and absent |
| 5 | Important | Cook mode hid "Step N" and the timer mark | accepted: both shown in Cook mode, tested |
| 6 | Important | `CTL_ROW` too narrow; chip needs `size="chip"`; pressed fill invisible on a Card; Start over unspecified | accepted: `CTL_ROW_WIDE`, `size="chip"`, `PRESSED_FILL` on the Cook mode toggle (Scale/Units carry pressed by weight, outline and bar), Start over `outline sm` + `tap-phone`, mounted while Cook mode is on |
| 7 | Important | `StatTiles` unbalanced; "Serves 4 servings", "1 bowls", absent `yieldLabel` | accepted: `StatTiles balanced`; tile is **Makes** with `yieldWord`, tested |
| 8 | Important | Index links lack the trailing slash the prerendered detail routes need | accepted: `recipePath(slug)` → `/kitchen/<slug>/` |
| 9 | Important | jsdom theme loops test nothing (no CSS, contrast off) | accepted: one axe run per DOM state; contrast in both themes is the finish-review browser run now and #1057's `a11y.spec.js` in CI, stated in Scope |
| 10 | Minor | `FilterChips` drops `data-print`; `unitWord` input and plurals; `minutes(0)`; ASCII apostrophe; index not rewritten | accepted: wrapper div, `unitWord` rules spelled out (pinches, ranges, decimals, null), "0 min", curly apostrophe, `docs-index.py write` in Task 6 |

Gate: final review (B-tier: 5+ code files) · Gemini through Antigravity · conversation
`2cd4d99b-621e-4b14-9158-1d792ed4bbe7` · verdict **fix first**. It ran after the Opus review and was told that
review's findings. Every claim was checked against the code and the browser screenshots before acceptance.

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Important | Unticked step text is already `--text-2` (body), so the ticked colour changes nothing; print inks only ticked steps | accepted: unticked `text-foreground`, ticked `text-muted-foreground` + line-through; both print in ink |
| 2 | Important | `first:mt-0` zeroes every group head (each group is its own first child) | accepted: one wrapper spaces the groups (seen in the screenshots: "Wet" sat flush) |
| 3 | Important | Section `h2`s are bare, not the prose section head | accepted: `PROSE_H2` (seen in the screenshots) |
| 4 | Important | Notes lose their bullets under Preflight | accepted: a real bulleted list |
| 5 | Important | Card title link draws the global link ring and the card ring together | accepted: `outline-none` on the link, as `CARD_LINK` |
| 6 | Important | `PageHeader` and lede have no spacing on either page | accepted: header and lede spacing as Daily and Lists (seen in the screenshots) |
| 7 | Important | Amount and item, step label, timer and text run together as text ("1 cupall-purpose flour") | accepted: real spaces between the parts |
| 8 | Minor | Long words can overflow the Cook mode step and the page | accepted: `min-w-0` and `overflow-wrap:anywhere` |
| 9 | Minor | Timer mark says "75 min" where the tiles say "1 hr 15 min"; duplicated strings; scale labels coupled by index | accepted (timer via `minutes`, factors and labels in one structure); noted (duplicate class strings, kept as area names) |
| 10 | Minor | Lede is a three-part list; `group: ""` vs null; Scope line still said "axe in both themes" | accepted: new lede, `""` normalised, Scope line corrected |

## Finish review

- **Opus whole-branch review** (before the fix wave): ready **with fixes**, no Critical. Important: Start over lost
  focus when it disabled itself (fixed: `aria-disabled`, stays focusable, tested); Cook mode was named three
  times (fixed: one name, on the button); the browser results were not recorded (this section). Minor: the
  progress status line mounted with Cook mode (fixed: always mounted); fragile test queries (fixed); long
  checkbox names (kept: the step text names its box, as the spec says); `yieldWord` singular only at "1" (kept:
  no current recipe reaches it); two inline class strings (kept).
- **Browser check** (temporary uncommitted routes in `App.jsx`, Vite dev, Chromium through Playwright,
  `@axe-core/playwright` with WCAG 2.1 A/AA tags and colour contrast on; reverted before commit): axe **clean**
  on the index and on the recipe page in Cook mode with a step ticked, at 390px and 1280px, in light and dark
  (8 runs). No visible control on the phone under 44px. Print emulation hides the controls, status lines,
  breadcrumb and checkboxes and keeps the "Step N" numbering. The wake-lock note showed, as expected in
  headless Chromium. Screenshots are outside the repo. **After the fix wave** the
  same run found the recipe page failing to render: the wave imported `PROSE_LIST` from `shelfClasses.js`, where
  it does not live. Vitest resolves a missing named import to `undefined` and the page is not in the build yet,
  so every gate stayed green; fixed (import from `sharedClasses.js`) with a test that fails on an `undefined`
  class. The rerun is clean in all 8 runs (one transient contrast hit on the Cook mode chip, measured
  mid-transition with the mouse over it, did not reproduce once the transition settled), and the screenshots
  show the fixed spacing, section heads, bullets and step colours. The same blind spot applies to #1057 until
  the routes land; its e2e runs will cover it.
