# Frontend conventions

Moved from the root CLAUDE.md. Rules for `frontend/`; shared and deploy rules stay in the root file.

- **Design rules: `docs/design-system.md`.** Page types and their parts,
  the one component for each job (header, breadcrumb, card, figure, chip
  row, state pill, empty and error states), the two shelf widths, names,
  the public/admin twin rule and the feature status list. Any design step
  reads it before drawing; a design that needs a rule it lacks adds the
  rule there in the same PR, and a parked feature gets no design changes.
- **Import layers (#1015).** `eslint.config.js` forbids `src/lib` importing `components/`,
  `pages/` or `layouts/`, and `src/components` importing `pages/` or `layouts/` (tests are
  exempt). Hoist a shared value into `lib`, or take the page as a prop. `src/features` has its own
  rules (Feature folders, below).
- **Feature folders (#1075).** The target tree (spike: `docs/planning/2026-12-14-frontend-server-state-spike-findings.md`):
  `src/pages/` holds route shells, `src/features/<area>/` the pieces pulled out of them, and
  `src/features/<area>/admin/` the admin-only ones. The guards already see it:
  - ESLint: `lib` and `components` may not import `features/`; a feature may not import `pages/`
    or `layouts/` (tests exempt). Features import `lib`, `components` and `content`.
  - Public bundle: nothing under `features/*/admin/`, no `lib/adminQueries.js` and no
    `@tanstack/react-query` / `query-core` may be reachable from `App.jsx`, an eager page or a
    public page (`scripts/check-entry-chunk.test.mjs`, source graph), and the built entry and public
    chunks may not carry the query client's marker strings (`QUERY_MARKERS` in
    `check-entry-chunk.mjs`); the lazy admin chunk that does carry them
    must gzip to at most 12 KB (`ADMIN_QUERY_GZIP_BUDGET`, #1076), and the guard fails if no chunk
    carries them.
  - Admin guards: every `.jsx` under `features/*/admin/`, whatever its name, and any `Admin*.jsx`
    elsewhere in `features/`, is held to the admin
    copy scan (`adminCopyBaseline.json`, starting at zero) and the full `adminFeedback.test.js`
    check (alerts, loading lines, no `window.confirm`); every other `.jsx` in `features/` keeps the
    component alert check (#1030). `src/featureFiles.js` lists them.
  - Class modules: a `*Classes.js` under `features/` is collision-checked (`classCollisions.test.js`)
    and must be sorted into `ADMIN_CLASS_CHUNKS` or the test's `PUBLIC_CLASS_MODULES`.
  - **Lists keyed on a path or a name, to update when a file moves into `features/`:**
    `classSpacing.test.js` `BASELINE`, `components/closetStyle.test.js` `FILES`,
    `components/adminDataStyle.test.js` (its page and component list), the named-file checks in
    `adminFeedback.test.js` (AdminDiscover, AdminRadar, GarmentCheck),
    `designConsistency.test.js` `H1_ALLOWED` and `EAGER_FILES`, `adminCopyBaseline.json`,
    `ADMIN_CLASS_CHUNKS` and `PUBLIC_CLASS_MODULES` (basenames), and `PUBLIC_CHUNKS` /
    `EAGER_PAGES` (page basenames). A moved file that keeps its old key is no longer checked
    by that list, or fails it as missing.
- **Types (#1014).** `npm run typecheck` runs `tsc -p tsconfig.check.json` (also a CI step in
  `frontend-checks`) and checks only files whose first line is `// @ts-check`; `checkJs` is off
  globally, so everything else is skipped. A new file under `src/lib` starts with `// @ts-check`
  and has to pass it; to add an old file, tag it and fix what `tsc` reports in that file, never
  bulk-edit others. `tsconfig.check.json` uses `paths` only: no `baseUrl` (TypeScript 7 removes
  it, and `jsconfig.json` has none either). A new `.ts`/`.tsx` file is allowed and is checked
  too, but the config is not `strict` yet; write it as if it were. No file is converted to
  TypeScript just for this. Detail: `docs/planning/2026-12-13-frontend-typing-lint-spike.md`.
- **Accessibility lint (#1011).** `eslint.config.js` applies `eslint-plugin-jsx-a11y` recommended at
  `error` to `src`. `Button` is mapped to `button`. `Link`/`NavLink` are not mapped (the plugin reads
  `href`, react-router takes `to`, so a mapped Link false-positives), but `anchor-is-valid` is told
  about them (`components`, `specialLink: ['to']`). Known gap: `anchor-has-content` is not extended to
  them, because it flags every `render={<Link to=... />}` (content comes from the Button), so an empty
  `<Link>` is not caught. Explicit `role="list"` on `ul`/`ol` and cell/row roles on grid-styled
  tables are allowed by rule options (Safari drops the semantics otherwise). Anything else: fix the
  markup, or a line-scoped `eslint-disable-next-line` with a reason. Today's 16 disables (15 files)
  are of four kinds: focusable scroll regions (axe scrollable-region-focusable); chart bars that
  are `role="img"` + `tabIndex={0}` by design, named by `aria-label` (pinned in `Games.test.jsx`);
  combobox/listbox options whose keys are handled on the input or listbox
  (`aria-activedescendant`); and wrappers that only observe bubbling events (dialog, menu, drawer,
  radiogroup with roving tabIndex).
  The plugin declares an ESLint ^9 peer range; `overrides` in `package.json` pins it to our ESLint 10.
- **Dead code (#1012).** `npm run knip` (CI step, needs `VITE_DAILY_SALT`) fails on unused files,
  dependencies and unused exports (`knip.json`, `rules`; exports went from warn to error in #1013, with
  no baseline: all 133 were pruned). An export counts as used when the app, a test, a spec or a
  hand-run tool imports it, so a unit-tested helper stays exported. An export used only inside its own
  module loses the `export`; one used nowhere is deleted. Unused types are still warn-only. Entries
  are explicit: app, tests, `e2e/tools/**`, the hand-run `scripts/project-heroes.mjs` and
  `scripts/closet/stitchfix-export.console.js`, Playwright configs and vite plugins. Specs, `scripts/`
  run by npm, and their imports come from knip's plugins, so a dead helper under `e2e/` or
  `scripts/` is flagged; a new hand-run tool must be added to `entry`.
   `shadcn`, `tailwindcss` and `tw-animate-css` are used from `src/tailwind.css`, which knip does not
  follow, hence `ignoreDependencies`. `lucide-react` was removed (no import); `components.json`
  still names it, and `shadcn add` installs it again if a component needs it.
- Inside `.h-card` (Home hero, About) never use a Tailwind class that is an mf2 root name (`h-full`, `h-auto`, `h-screen`: `h-` + letters only); mf2 would parse it as a second root. `h-9`, `h-24` and `h-auto!` are safe (#866, `test-mf2.js`).
- Plain CSS in `frontend/src/styles/` and Tailwind utilities on the components (the old `index.css` is gone, #536). No CSS framework unless deliberately
  added. Design tokens are CSS variables declared twice: dark values on
  `:root` and light overrides under `[data-theme='light']`. Style with the
  tokens, never with raw hex — a literal color will be wrong in one theme.
- Type and spacing are tokens too: `font-size` is `--fs-*` (`--fs-56` for the
  display figure). Padding, margin and gap are a `--space-*` step (0.25 to 4rem) or
  their line carries `/* space-exception: <reason> */` (hairline offsets, drawn
  spines, relative units); `spaceScale.test.js` fails on any other literal, and
  `docs/planning/2026-11-15-spacing-snap-design.md` holds the snap map. Nothing renders under 12px
  except labels inside drawings that carry an accessible name elsewhere
  (intake demo spines, run-cell marks, map labels), listed in
  `typeScale.test.js`. `typeScale.test.js` and `spaceScale.test.js` enforce it.
  The same floor holds in the JS class modules: `typeScale.test.js` flags a
  `text-[...]` under 12px behind any variant (`max-[700px]:`), exempting only
  `after:` and `before:` decorations; `classSpacing.test.js` bans an arbitrary
  padding, margin or gap that is exactly a `--space-*` step and holds the
  off-scale ones to a per-file count; `classCollisions.test.js` finds every
  `*Classes.js` module by name. Phone tap targets and the
  focus ring are the `tap-phone`, `tap-tablet` and `focus-ring` utilities
  (`styles/utilities.css`), not repeated strings.
  Class modules are named `<area>Classes.js` in camelCase, with no `-classes`
  spelling (#995); `classCollisions.test.js` and `check-entry-chunk.mjs` find
  them by that suffix, so a differently named file is not scanned. A module
  holds one area: add a constant to the module that already draws that
  page rather than a new 10-line file, and put what a public and an admin page
  both need in `sharedClasses.js`, never an admin module. The same constant
  name in two modules with different values fails `classCollisions.test.js` (#1041): a
  look gets an area-named constant (`DETAIL_PANEL`, `HOME_PANEL`, `JOBS_TABLE`, `DATA_TABLE`);
  say which in its doc line. The paper palette in `styles/print.css` is
  generated from `tokens.css` (`node scripts/sync-print-tokens.mjs`).
- `MarkSoldForm` is Mark sold's price field, shared by Closet Review and the
  garment page, and `UndoToast` their undo toast (`docs/design-system.md`);
  the price text and the toast's words are `lib/closetSold.js`.
- `SaleCard` (#1345) is a gone garment's current sale on its page; draw it only for
  `gone`. It reads `saleKey(id)` with `gcTime: 0`, so nothing outlives the card, and
  the page invalidates that key after its own writes. Its price field is `PriceField`,
  the same one Mark sold uses.
- `Sheet` is the one modal dialog shell: a native `<dialog>` opened with
  `showModal()`, focus moved in and back out, Escape and a backdrop press
  routed through `onClose`, and `canClose` to refuse a close (sync only). It
  does not lock page scroll. `NavSheet` is the same for nav menus. Don't
  hand-roll a dialog.
- Tile family: `CoverTile` (a comic cover; `tile.kind === 'book'` is a
  collected edition), `PosterCard` (a poster) and `StatTile` (a figure; its
  `children` take a composite value, `StatTiles figures` the item-page look).
  `CoverStrip`, `GarmentTile` and `AreaCard` are different jobs.
- Theming: dark is the brand default and is written into the markup as
  `<html data-theme="dark">`, so it survives a JavaScript failure. A pre-paint
  script in `frontend/index.html` switches to `localStorage('theme')` when one
  is stored; `RootLayout` owns the state after that and persists only what the
  visitor actually chooses. `prefers-color-scheme` is deliberately ignored.
  The accepted-value check exists in both the script and `RootLayout` — keep
  them in step.
- Fonts are self-hosted static `@fontsource` faces imported in
  `frontend/src/main.jsx`, latin only — never a Google Fonts `<link>`. Using a
  new weight in CSS means adding the matching import, or the browser silently
  falls back to a cut that is loaded.
- The Games and Comics tabs hide while their page
  is empty (#125), decided at build time: `vite.config.js`
  reads `public/snapshot/{items,comics}.json` (Games counts the games
  in the items snapshot) through `scripts/snapshot-presence.mjs` into
  `__SNAPSHOT_PRESENCE__`, which `lib/snapshotPresence.js` turns into
  `hasGames`, `hasComics` and `hasLists` (the optional `lists.json`
  snapshot, which also paints `/shelf/lists` first). Only a
  written, empty snapshot hides a link; dev, tests and a failed optional
  fetch keep both. No runtime request.
- The tracker shelf is one design system for the public Games and Comics
  pages (`/shelf/games`, `/shelf/comics`) and their admin twins
  (`/admin/shelf/games`, `/admin/shelf/comics`), plus the Lists pages
  (`/shelf/lists`, `/shelf/lists/<slug>/`, admin `/admin/lists`; rules in
  `docs/design-system.md` → Lists). `/shelf` and the old
  `/admin/collection` list path redirect client-side (`ShelfRedirect` keeps
  the query, `AdminListRedirect` the query and the pull list's prefill state);
  a comic is on exactly one list on each side. Its tokens (`--rating`, `--status-*`, `--overlay`,
  `--skeleton`, `--grid-gap`) live in both theme blocks like every other
  token, and the status colors were chosen on measured contrast: each clears
  3:1 against `--surface` in both themes (they are non-text marks, and the
  stacked bar's 2px gaps are `--surface`), and `--status-backlog` also clears
  3:1 against `--line`. Changing one means measuring again; the ratios are
  recorded beside the tokens in `src/styles/tokens.css`.
- Tracker pages break out of the 45rem prose column via `page-wide` (75rem, 1200px),
  which `RootLayout` applies to any path in its `WIDE_ROUTES` list or nested
  under one. Add a new public tracker route there, not in a page's own CSS.
  `/admin*` is not in it: `SHELL_ROUTES` drops the public masthead, footer
  and page frame, and `AdminLayout` (`layouts/`) checks the session once and
  renders every admin page inside `AdminShell` (area rail, the area's page
  list, phone tab bar). A new admin page is a child route of `AdminLayout`
  in `App.jsx`, a page in its area in `ADMIN_AREAS`
  (`components/adminAreas.js`), which `ADMIN_ROUTES` (`prerender-lib.mjs`) derives
  from (a page reached only by a link goes in its `UNLISTED_ADMIN_ROUTES`; `adminAreas.js` is loaded
  by the build in plain Node, so it stays free of JSX, `@/` and browser APIs:
  `scripts/node-imports.test.mjs`), and titles itself through `AdminPageHeader`. Admin pages build from
  `StatTile`, `Panel` and `JobStatusRow`; Home is one `AreaCard` per area.
  **Jobs lives in one place:** `/admin/jobs` (the Site & jobs area), as a
  table (Job, What it does, Last run, Next run, Status, Actions; stacked rows
  with visible labels below 1180px). Home shows no jobs list: its Site & jobs
  card sums them up and links to Jobs. A page is listed in exactly one area,
  so the rail never highlights a different area than the page's own. A new
  job needs a `JOB_INFO` entry in `lib/nightly.js` (purpose sentence and
  `nightly` or `sunday` schedule); a test fails without it. **The shell shows
  no list counts** (no owned count beside Games): only the to-do badges
  (`badge` on a page, the area badges), which come from requests the layout
  already makes.
  The shell's controls (rail and tab-bar area links, page links, segments, the
  account trigger and its rows, the sign-in link) are the Button look from
  `components/adminShellClasses.js`, built on `ui/button-variants.js`: that
  file carries the focus ring and marks the current area or page through
  `aria-current` (a foreground border and a card fill, never color alone).
  Eager shell files import only the variants, not Base UI or `cn` (#535). The
  shell keeps its native `<dialog>` sheet and the account disclosure as plain
  markup, and does not adopt shadcn's Sidebar or a Data Table: both would
  change behaviour (focus targets, `aria-current`, the disclosure's Escape and
  Tab-out rules) that the tests pin, for no change a visitor sees.
  The Closet pages (#535, slice 2) take the same looks from
  `components/closetClasses.js` (`btn()`, `chipBtn`, `closetCard`, `field`,
  `textarea`, the ring and pressed marks). `btn()` and `chipBtn` live in
  `ui/button-looks.js` and the garment name/stat strings in `ui/garment-text.js`
  (#729); `closetClasses.js` re-exports them. A component a public page renders
  imports them from `ui/`, never from `closetClasses.js`, `adminDataClasses.js` or
  `adminShelfClasses.js`: those are admin modules, and a static import puts them
  in the public chunk (#706, #727, #729) and a text field's look from
  `ui/fieldClasses.js`, which `ui/input.jsx` shares. They carry the phone's 44px
  targets (#276) as `max-[700px]:min-h-11` themselves, since the legacy `.chip`
  and `.btn.sm` media rule no longer reaches them, and a label over a hidden file
  input takes `FILE_PICK` for its ring (the legacy `.btn-file:focus-within` sits
  in a lower layer than the button look's `outline-none`).
  The Closet's own rules left `index.css` in #536 slice D5 (a start: garment
  tiles and the list view, Today, the outfit board, the review deck, the sell
  sheet and the undo toast, and the Wrap up sheet): they are utilities in
  `closetClasses.js`, `closetReviewClasses.js` and `wrapUpClasses.js`, and the
  `garment-*`, `today-*`, `outfit-*`, `review-*`, `sell-*` and `wrap-*` names
  stay on the elements as hooks. Where the old rule was a `margin: 0` or
  `padding: 0`, nothing is written (the base layer zeroes both); where it said
  `align-items: start` or `border: 0`, write `[align-items:start]` or
  `[border:0]` (`items-start` is `flex-start`, and `border-0` leaves the style
  and colour a button brings). The admin intake flow and the Closet's forms
  left `index.css` in slice D5b: `intakeClasses.js` (Add, a sitting's steps,
  Check, Details, Done, the add bar, results and drawer, the confidence
  badge, the meter and the photo tiles), `intakeDemoClasses.js` (the public
  `/shelf/intake` replay) and `intakeFormClasses.js` (the garment form and
  product panel, the metadata picker, the ISBN field, the barcode scanner).
  The `intake-*`, `conf*`, `garment-*` and `candidate-list` names stay as
  hooks. Three things to know when porting a rule like these: Tailwind's
  `px`/`py` are logical (`padding-inline`/`-block`), so a vertical
  `writing-mode` element writes `[padding:6px_3px]`; an underscore in an
  arbitrary variant reads as a space, so a state that has one
  (`data-state='in_run'`) is a map from the state to a class (`MARK_INK`,
  `CONF_STATE`, `METER_PART`, `SHOT_STATE`), not a selector; and a descendant
  rule (`.form label`) beats a utility the legacy sheet used to lose to, so set
  the look on each element (`GARMENT_LABEL`) when a sibling kind is styled by
  its own utilities.
  The shared chip, result, disclosure and attribution rules left `index.css` in
  #536 slice E1. `components/chipClasses.js` holds `CHIP` (a plain button or
  link with no Button variant under it: the pill, hover, ring, pressed and
  current states, the phone's 44px target), `CHIP_TAP` and `CHIP_COUNT` (for a
  `Button variant="chip"` and its count), `CHIP_LIST` and `CHIP_LIST_ITEM`;
  `shelfClasses.js` holds `ATTRIBUTION` and `DISCLOSURE`. The `chip`,
  `chip-count`, `chip-list`, `result`, `disclosure` and `attribution` names stay
  on the elements as hooks. The phone step is `[@media(max-width:700px)]:`, not
  `max-[700px]:`, because the old rules were inclusive at 700 and Tailwind's
  is strictly below; the hover is `[&:hover:...]`, not `hover:`, because the old
  rule also applied on touch. A button's `font: inherit` is written as
  `[font-family:inherit]`, `[font-style:inherit]` and `[font-weight:inherit]`:
  an arbitrary `[font:inherit]` sorts after the size utilities and resets
  them to the parent's.
  Admin Home, Jobs and the page header (#535, slice 5) take theirs from
  `components/adminHomeClasses.js` (`HOME_PRIMARY`, `HOME_PLAIN`, `LINK`, `HOME_LINK_BUTTON`,
  the panel, area card, job row and Jobs table strings, and the swap sheet's):
  44px phone targets, a disabled button in the page colours with a dashed
  outline (`CALM`, never the look's 55% opacity), and a stacked Jobs table on a
  phone. `SwapSheet` is shared with Closet Today.
  The Shelf add and recommend pages (#535, slice c: Add, sittings, Discover,
  Radar, Pull list) take theirs from `components/addClasses.js` (`ibtn()` for
  intake rows, 44px up to 900px; `bigBtn()`, `BIG_PRESSED`, `headBtn()`,
  `TILE`, `BOX`, `INTAKE_FIELD`, `NUM_FIELD`): a destructive confirm is
  `ibtn('danger')` everywhere, and the legacy `.btn` and `.chip` are gone from
  these pages. `adminShelfClasses.js` holds the admin shelf twins' strings.
  The Site pages (#535, slice 3: Analytics) take them
  from `components/adminShellClasses.js` (`chipBtn`, and `box`, which is
  `closetCard`), with the same 44px
  targets, and a titled card from `components/SectionCard.jsx` (Card look, `mt-0`
  against the global `section + section` gap, no `overflow`). Utilities sit above
  the site's `base` layer, so a width, border colour or margin a base rule sets
  on those controls is overridden on the element (`w-24!`, `border-(color:--ok)!`).
  What's next's `JumpNav` has no rule in `index.css` (#536, slice D3): it draws
  from utilities written on the component. A state hook that tests or e2e read
  stays as a name: `jump-nav`. Tailwind reads classes from the source text, so a long
  class string is written out, never joined from a `${}` piece; a media bound
  that must stay inclusive is `[@media(max-width:760px)]:`, since `max-[760px]:`
  is a strict `<`. A `font:` shorthand in the old sheet also reset the line
  height, so its port is `[font:...]`, not `font-mono text-[..]`.
  The Tour (`/shelf/how`), the Colophon's architecture figure and Projects' hero
  images left `index.css` in #536 group G2: `tourClasses.js` (Capture,
  Stop, StopIndex, LiveBox, Redacted, BarRow), `archClasses.js` (the figure and
  the hero images). The `tour-*`, `arch*` and `project-hero*` names
  stay as hooks (tests, e2e, print read them). Things to know when porting
  rules like these: a `background: var(--redact)` is a gradient, so it is
  `[background:var(--redact)]`, never `bg-(--redact)` (that sets only the colour;
  `--hatch` is the same); two modifiers that set one property on one element
  (a pin's `transform` on the left and right) are a map from the modifier to a
  class (`DRAWN_MAP_PIN_SIDE`, `PILL_TONE`), not two classes that tie; a state
  of a parent that a child reads is `group/pin` and `group-focus-visible/pin:`
  (an arbitrary variant with a `__` in a class name does not survive Tailwind's
  source scan); a hover that also applied on touch is `group-[:hover]/pin:`.
  The last of `index.css` left in #536 group G3. The classes many files share
  (`muted`, `kicker`, `btn` and its kinds, `link-button`, `sheet`, `chip-row`,
  `cover` and its parts, `empty-state`, `admin-error`) became `@utility` rules in
  `styles/utilities.css`, each rule inside `:where()` so it loses to any
  utility on the element as the old rule did (see `styles/README.md`); a new
  one written there must do the same. The rest are class modules:
  `comicClasses.js` (run lanes and key, run box, cover wall tiles, stacks and
  pills, series pill, neighbour strip), `sharedClasses.js` (Home's hero, cover
  strip, facts table, the shelf header and tabs, progress, one-off blocks) and
  `adminPageClasses.js` (item edit page, play journal, playthroughs, store
  list, pull list, pick list, Stats and its changelog). A descendant rule in a
  class string is `[:where(&_x)]:` when the child may carry its own utility.
  A one-sided border takes a one-sided colour (`border-b border-b-(--line)`):
  `border-(--line)` also colours the three sides that have no width, which the
  dump reads. `items-start` is `flex-start`; the old `align-items: start` is
  `[align-items:start]`.
  The comic admin pages (the comic edit page, a book's page and their Books,
  Collects, tag picker and edition link picker), the add form and collection
  table (`ItemForm`, `AdminCollection`), `LoadState`, `ConfirmDelete`'s detail
  line and the single-book card left in the same group: `comicAdminClasses.js`
  and `adminFormClasses.js`, hooks kept (`admin-book*`, `admin-collect*`,
  `comic-hint`, `tag-picker`, `item-form*`, `load-state` ...). Before deleting
  a rule as dead, look for a name built at run time: `cover-${type}` is the
  only thing that uses `.cover-movie`, `.cover-game` and `.cover-boardgame`,
  and a search for the literal finds nothing.
  The admin Shelf data and edit pages (Sources, Store list, item and comic edit,
  a book's page; #535) take the same looks from `components/adminDataClasses.js`
  (`FIELD`, `FORM_GRID`, `LABEL`, `DATA_CHECKBOX`, the table strings, `LINK_BTN`,
  `HIT`, and `SMALL`/`FORM_PRIMARY`/`FORM_PLAIN`/`GHOST` buttons on `btn()`), with `Panel`
  for a titled panel. The components only those pages
  use (`BooksPanel`, `CollectsEditor`, `MetronFind`, `EditionLinkPicker`,
  `PlayJournal`, `TagPicker`, the editable playthrough controls) are on them
  too; `adminDataStyle.test.js` pins the legacy classes off. A wide table sits
  in `TABLE_WRAP` (`relative overflow-x-auto scroll-px-4`) so a ring at its edge
  is whole. `e2e/admin-data.spec.js` routes the session and the API in the page
  (`e2e/admin-data-mocks.js`), so it needs no backend.
  Home, About and Projects take the 75rem `page-content` measure through
  `CONTENT_ROUTES` (exact paths, a trailing slash ignored); every other page keeps the 45rem
  column unless it is in `WIDE_ROUTES` (75rem).
  `RootLayout` also passes `{ signedIn }` as outlet context, so a routed page
  reads the session instead of calling `/api/auth/me` again.
- Shelf components live in `frontend/src/components/`: `PosterCard`,
  `PosterGrid`, `FilterChips`, `SortControl`, `ShelfToolbar`, `Rating`,
  `QuickRate`, `ShelfCardActions`, and the pieces the public pages share:
  `ResultBar`, `CoverKey`, `ShowMore`, `JumpNav`, `CappedList` and
  `EmptyState` (the one empty state).
  The shelf cards draw from utilities, with no rule in `index.css` (#536,
  slice D4): the class strings are in `components/shelfClasses.js`
  (`POSTER_*`, `STATUS_MARK`, `FORMAT_MARK`, `REPLAY_MARK`, `UPCOMING_RIBBON`,
  `POSTER_HEART`, the `QUICK_RATE*` and `SHELF_ACTIONS_*` strings, `SHELF_SHEET`).
  `.poster-grid`, `.poster-card`, `.poster-link`, `.poster-art`,
  `.poster-title`, `.poster-meta`, `.poster-private`, `.status-mark`,
  `.format-mark`, `.replay-mark`, `.upcoming-ribbon`, `.poster-heart`,
  `.rating*`, `.cover-key`, `.quick-rate*`, `.shelf-actions`, `.shelf-actions-row`
  and `.shelf-sheet` stay as hook names (tests, e2e, and a few utilities
  select on them, such as `[.poster-card:hover_&]`); they carry no rule. A loose poster lifts on hover; a record card (`PosterCard` with a
  `number`) does not. A dimmed public card fades its whole art, and an admin
  card (one with `actions`) fades only the cover.
  `SortControl` is chips on a wide screen and a select on a phone unless it
  is given `select`, the public shelf's labeled select at every width.
  `FavoritesRow`, `StatusBar`, `RatingHistogram`, `FinishesStrip` and
  `OnCartridge` are exported from `components/ShelfOverview.jsx`; every shelf
  figure is a `StatTile`. The comics figures row is `ComicFigures`, shared by
  the public shelf and `AdminComics`; its book-first tiles (#333: Books owned,
  Volumes missing, Issues read) are left out of a body that lacks them, and
  Volumes missing is also left out at 0 with no book line. A `FilterChips` group takes a `limit` (the rest sit
  behind More…). A card's admin controls are a sibling of its link, never
  nested inside it, and a private admin row always carries a Private tag.
- `FilterChips` hides a group with at most one chip to show and none
  pressed, on both shelves; a pressed chip always keeps its group.
- Nothing on the shelf is hover-only: anything revealed on hover is also
  revealed by `:focus-within`, with `opacity` or `clip-path` rather than
  `display: none` or `visibility: hidden`, which would make it unfocusable.
  Every non-text mark with an accessible name gets `role="img"`; an
  `aria-label` on a bare `span` is ignored by screen readers.
- Shelf preferences go through `readShelfPref` / `writeShelfPref` in
  `lib/shelf.js`, which survive a throwing `localStorage`. Keys are
  namespaced per page (`shelf.public.*`, `shelf.admin.*`) so the two shelves
  keep separate defaults, and page tests clear storage in `afterEach`.
- A wait on the API goes through `withDeadline` and `useElapsed`
  (`lib/waits.js`, `lib/useElapsed.js`); its words live in
  `content/status.js`.
- Anything viewport-dependent reads `useMediaQuery` from
  `lib/useMediaQuery.js`, never `matchMedia` directly: jsdom has no
  `matchMedia`, so the hook returns false there and tests stub it.
- Link previews and search titles come from `frontend/scripts/prerender.mjs`,
  which writes `dist/<route>/index.html` with its own head for every public
  route after `vite build` (copy from `src/content/`, items from the
  snapshot only). A new public page needs its row in `publicRoutes`
  (`prerender-lib.mjs`) or it previews as the site card, **and** a rewrite
  in `render.yaml` ahead of the `/*` catch-all: Render serves
  `dist/about/index.html` at `/about/` but not at `/about`, where the
  catch-all wins. Every published page needs its own rule too, and
  unpublishing one means removing it: there are no placeholder rules,
  because a rewrite to a file the build did not write serves an empty 200
  rather than the SPA. `prerender-lib.test.mjs` checks the rules match the
  pages exactly. `/shelf/:key` (an item's **slug**, or its id: #479), `/shelf/year/:year` and
  `/shelf/journal/:month`, and the comic issue and volume pages
  (`/shelf/<key>/<n>`, `/shelf/<key>/<part>` where the part is `vol-<n>` or an
  old `ed-<from>-<to>`; `ComicVolume.jsx` serves both, and `App.jsx`'s
  `ShelfPart` accepts exactly those two shapes, the same ones
  `backend/analytics.py` allows; built from `volumes` in the optional
  `comic-issues.json` snapshot (the old `editions` array and the
  `/editions/<slug>` endpoint are gone), in the sitemap like items, no
  `/spine` mirror; the owner's write tools are the admin page below) stay on the catch-all, so their prerendered heads
  are served only at the slash form (`/shelf/<slug>/`). Every link, canonical,
  The issue page's "Held" line (#332) reads `held_single` and `also_in` from
  `/api/public/items/<id>/issues/<n>` (`ComicIssue.jsx`, copy in `spine.comics.issue.alsoIn`): single only, "Also in: ..." or both, each book a link built by `volumePath(title_id, slug)`, a book of another title shown as "label (title)". Its fixtures (`e2e/fixtures/api/issue*.json`) come from `backend/scripts/export_public_comic_fixtures.py`.
  `og:url`, sitemap entry and feed link uses that form, built by
  `src/lib/spinePaths.js`; never hand-write a shelf item, year or month path.
  **Item URLs are slugs** (`/shelf/catherine-full-body/`, #479): `itemPath(item)`
  takes the item (or `itemRowPath(row)` for a row with `item_id` and
  `item_slug`) and uses `slug ?? id`, so a snapshot or API older than the column
  still links by id. The page redirects an id (or stale key) to the slug with
  `useCanonicalKey` (replace, no history entry). The prerender writes the slug
  page, plus the id page as a head whose canonical is the slug page (old shared
  links still preview; not in the sitemap). The slug is set once on the backend
  (`item_slugs.py`) and never changes with the title; the feed GUID stays the id.
  Don't add a slash with a redirect rule: on Render it loops for any path
  without a file (tried on 2026-10-19).
  The tracker moved from `/spine` to `/shelf` (copy pass, 2026-10-22).
  Every `/spine*` and `/collection*` route redirects client-side to its
  `/shelf` page in `App.jsx` (`/spine` and `/collection` land on
  `/shelf/games`, and `/shelf` itself is a client redirect there that keeps
  `?q=`; its prerendered head is canonical on Games); `legacyRoutes` in `prerender-lib.mjs` writes
  heads at `/spine`, `/spine/next`, `/spine/how` and `/spine/<id>/`
  (canonical on `/shelf`), `render.yaml` keeps the three `/spine` rewrites
  after the `/shelf` ones, and the feed is written to both
  `dist/shelf/feed.xml` and `dist/spine/feed.xml`. Feed GUIDs stay on the
  `/spine` item URL (`LEGACY_PREFIX`): changing them reposts every entry.
  Code names (`spine.js`, `SpineHeader`, `spinePaths.js`) keep `spine`.
- Site search (README → Site search): `STATIC_PAGES` in
  `src/content/pages.js` is the one list of static pages, read by both the
  search dialog and `prerender-lib.mjs`; add a page there, never to a second
  list. `public/search-index.json` is a build output from
  `scripts/build-search-index.mjs`, gitignored like the snapshot, and only
  public data goes in it: it reads the snapshot, never
  the API.
- The Daily game (code name Shelfle), the daily puzzle at `/daily` (README →
  Daily puzzle), is public as "Daily game"; code names (`ShelfleBoard`, etc.)
  keep Shelfle, as `spine` code names do for /spine. It is
  client-only: `src/lib/daily.js` (pure: pool, Denver day, pick, grade,
  share) over the items snapshot, never the API. The salt reaches it as a
  parameter from `lib/dailyConfig.js`, the one reader of
  `VITE_DAILY_SALT`, so the module stays free of `import.meta`.
  `DAILY_EPOCH` is day 1 and never moves once shipped: moving it renumbers
  every day and changes every past answer. Streak and guesses go through
  `lib/dailyStorage.js` (`daily:v1`), which survives a throwing
  `localStorage`. The match cell (`--accent-ink` on `--status-active`) and
  the close ring (`--warn` on `--surface`) were chosen on measured
  contrast, recorded beside the rules in `styles/tokens.css`.
- **Closet admin (epic #392).** Admin copy lives in `content/` (`seedIntake.js`,
  `linkIntake.js`, `closetProduct.js`, `adminCopy.js`), never inline in an
  `Admin*.jsx` file (`adminCopyScan.test.js`). Check has one card per way in:
  `SeedCheck` (file), `LinkCheck` (links), `GarmentCheck` (a photo the tagger
  gave up on); photos for file and link pieces are fetched by
  `lib/useSeedImages.js`, run once per sitting from `CheckStep`. Garment tiles
  and tables ask for the grid rendition (`imageUrl(garment, { size: 'thumb' })`);
  the edit page and Today's board use the full image. Today's outfit is
  `OutfitRows` (#552, #553): a row per piece with Swap and Build-around, the four
  answers (Not today, Never for this occasion, Too cold, Too warm), a status line
  and Undo. The answers are hidden on every row while the outfit holds a photographed
  piece that is not saved yet. Below it sit `NeverRules` (the rules in force, each
  removable) and `FunnelPanel`/`FunnelTable` (pieces left per slot after each rule;
  the table is reusable for What-if; its columns follow the outfit board: Outer, Mid, Top,
  Bottom, Shoes, and the Rule column sticks when it scrolls). `OutfitBoard` is the small board only. The
  funnel's fixture is `src/testing/funnelFixture.js`, the same data as
  `backend/tests/fixtures/funnel_literal.json`, which a vitest compares.
  **Draft listing (#1341).** `ListingDraftSheet` (with `ListingDraftParts.jsx`)
  opens from each listed row on Review and from a listed piece's page. It takes
  the saved `GarmentOut`, the profile's size for its category (`sizes` on the
  review response, which may be absent; the garment page reads the profile and
  passes `loading` or `failed`) and draws what `lib/listing.js` returns; copy is
  `adminCopy.closetListing`. "Add what you paid" lands on `#price-paid`, the
  garment form's field.
  A piece with no photo draws its `primary_hex`, else the `--gc-<family>`
  token for its colour family, else a neutral box. Those
  tokens are the one place raw colour values are allowed (a garment's colour
  is data, the same in both themes). Fixtures for new closet API bodies come
  from the backend's response shape.
  **Closet Week (#562, read only).** `/admin/closet/week` is `AdminClosetWeek`: the
  seven days holding `?day=` from `GET /api/closet/week` (`lib/closetWeek.js` has the
  helpers: `loadWeek`, `shownTiles`, `woreTarget`, `weekPieces`, `honestyLines`).
  "Today" is the server's, never the browser's. The ledger is `WeekDayRow` (an `h2`
  holding the disclosure button, with an empty `actions` slot for #563) over
  `WeekDayDetails` (the shared `WeatherStrip`, `OutfitRows readOnly`, the reason,
  alternatives, "How these were picked" with `FunnelTable`); `WeekPieces` is the
  shut-by-default "This week's pieces" panel (its body is always mounted, `hidden`
  when shut). A worn day shows `entry.worn` (the server's tiles for what was worn),
  never the plan's lead. Only today's row has Wore this (`POST /api/closet/wore`, no
  Undo); it stays off once recorded, and a failed re-read says so. The state words
  are words first, the glyph only repeats them (aria-hidden). Day buttons ring with
  the admin standard `outline-offset-2 outline-ring`. The Closet subnav has five
  segments and a More button (a sheet holding Profile, History, Looks and Trips, #834, #836, #847), so on a
  phone the `AdminShell` strip scrolls sideways and moves the current segment into
  view by setting the strip's `scrollLeft` (no `scrollIntoView`, which would move
  the window). `/admin/closet/history` is `AdminClosetHistory` (past wears, a
  missed day within 14 days, fix or undo a day; copy in `adminCopy.closetHistory`). The
  fixture `src/testing/weekFixture.js` is `backend/tests/fixtures/week_read.json`
  (a vitest compares them; refresh with `WRITE_WEEK_READ_FIXTURE=1`).
  **Closet Looks (#836).** `/admin/closet/looks` is `AdminClosetLooks`: History's row
  (`LOOK_ROW`) with Apply and Edit at the end, last applied first, one status line (with a
  link to the day an apply landed on). Calls and helpers are in `lib/closetLooks.js`
  (`loadLooks`, `createLook`, `updateLook`, `deleteLook`, `applyLook`, `saveBlock`,
  `knownTiles`, `unavailableReason`, `loadApplyDays`); copy is `adminCopy.closetLooks`. Three
  sheets shaped like `HistoryEditorSheet`: `SaveLookSheet` (name, optional occasion, By bike;
  opened by Save this look on Today, worn or not, and on a Week day, open or worn; it saves the
  pieces on screen, what was worn on a worn day), `EditLookSheet` (rename, occasion, By bike,
  and Delete through `ConfirmDelete`) and `ApplyLookSheet` (today to the Week's `edit_until`,
  read from `GET /api/closet/week` a week at a time; a worn or unplanned day is listed but off
  with its reason). A piece that is packed, listed or gone (or no longer in its slot) is a
  dimmed, dashed swatch with its status in words (`LookPieces`), and the look's Apply is
  `aria-disabled` and described by the reason line. A look needs top, bottom and shoes
  (`saveBlock`); a photographed piece not in the closet blocks Save. No undo after an apply:
  the Week's Unpin, swap and Redo this day are the way back.
  **Closet Week editing (#563).** `lib/closetWeekEdit.js` holds the calls (`planDays` with
  `mode`, `pinDay`, `putOverride`/`setOverride`, `swapPiece`, `answerPiece`, `undoAnswer`,
  `tryNow`), `editable(entry, week)` (who can edit what: nothing before today, after
  `edit_until` or when worn; `plan` for an empty day), `weekChanges`, `redoTargets`,
  `redoRuns`, `planBanner`, `runQueue` and `statusText` (every status line, words in
  `adminCopy.closetWeek.edit`). `WeekDayControls` (occasion chips, Bike, Back to the usual,
  Pin, Redo this day, `WeekAnswers`) sits in `WeekDayDetails`; `WeekActions` has Redo the
  week (a `ConfirmDelete`) and the Plan my week banner; `OutfitRows` takes `canLock` (false
  on the Week page: no Build around) and `SwapSheet` takes `day` (that day's candidates).
  **Closet What-if (#564).** `/admin/closet/week?view=whatif` is a second view of the
  Week page: `AdminClosetWeek` switches on `view` between `WeekLedger` and
  `ClosetWhatIf.jsx`. URL params: `on` (the date; `day` stays the week to go back to),
  `occasion`, `bike` (`1`, `0`, absent = the date's own), `low`+`high` (together, -20 to
  110, whole). `lib/closetWhatIf.js` holds `loadWhatIf`, `whatIfParams`/`whatIfSearch`/
  `whatIfQuery`, `checkTemps` (one empty, or low above high, sends nothing; the same check
  runs on temps in the URL at load) and the words (`headline`, `sourceLine`, `usualHint`,
  `statusLine`); copy in `adminCopy.closetWeek.whatIf`. Number fields send 400 ms after
  the last keystroke; each request aborts the one before and a late answer is ignored.
  The ledger's What-if button pushes the entry (`state.whatIfPushed`); edits replace it;
  Back to the week goes back in history when it was pushed, else pushes the week.
  Changing date, occasion or Bike clears the temperature alert. `tempError` is the one
  check for typed and URL temperatures. Blur (not to the other temperature field) and
  Enter send at once; a cleared field whose partner is only the forecast prefill is not
  checked until then. A date outside `first`..`last` is not sent (the client says the
  range). The ledger button sends today for an open day more than 7 days back
  (`whatIfStartDay`). The view is its own `@container`, so the 44px rule follows its
  width (`WEEK_TAP`); `keepChipWhole` scrolls a chip row, never the window, to a focused
  chip. The short lines say the what-if's day and cover every slot the funnel marks
  short. The funnel table is always visible. Fixture: `src/testing/whatIfFixture.js` is
  `backend/tests/fixtures/whatif.json`.
  **One write at a time:** `guarded()` in the page holds `busyRef`, disables the controls
  (and Tomorrow, Back to this week), and passes the page's `AbortController` signal to
  every call, including the chained ones; leaving the page or changing `?day=` aborts, and
  a chain checks `signal.aborted` before each next step. The week is read again after
  every write; the page never patches it. **Redo the week** sends one `redo` call per run
  of the days it counted (the server plans an empty day too), then the **Try now loop**
  (`runQueue`): one `POST /plans/queue/run` per day, at most `MODEL_DAYS_PER_PRESS` (2) and
  never more than `plan_budget`, the week read again after each. It stops, leaving the rest
  waiting for tonight, on an outage (no strike), a 409, another 4xx (`refused`), the end
  of the budget, an unreadable week or an abort; a strike does not stop it.
  **Undo, in short:** pin and unpin post the opposite pin; an override puts the old one back
  (DELETE when there was none) and re-pins a day the override unpinned; a swap swaps the old
  piece back and unpins a day that was not pinned before; an answer deletes the feedback row
  and plans the day again; a failed re-pin says "Undone, but the pin could not be set back";
  Redo and Plan have no Undo. Days the follow-on check moved stay moved and say so.
  `ConfirmDelete` takes `keepLabel` (default "Keep it"), and Escape on either armed button
  keeps (a no-op while the delete is in flight).
  `ConfirmDelete` also takes `into` (an element to draw the armed detail and buttons in, the
  first button staying put and off while armed): Redo the week's box sits between the header
  and the ledger. An override sends `rekeyed: true` with its fill plan when the day's
  effective occasion or Bike changed, so a plan kept under the new key counts as changed for
  the follow-on check. Piece rows and the controls stack on the ledger's 700px container
  (`@max-[700px]` beside the viewport's `max-[700px]`; `data-acts="beside"` puts Swap beside
  the name), and Today's Try now says which later days moved. The fixture `src/testing/weekEditFixture.js`
  is `backend/tests/fixtures/week_edit.json` (refresh with `WRITE_WEEK_EDIT_FIXTURE=1`).

- **Closet Trips (#847).** `/admin/closet/trips` (`AdminClosetTrips`, the list),
  `/admin/closet/trips/new` and `/:id/edit` (`AdminClosetTripForm`) and
  `/admin/closet/trips/:id` (`AdminClosetTrip`: Packing list and Days tabs, over
  `ClosetTripPacking`, `ClosetTripDays` and `ClosetTripSwapSheet`). Calls are in
  `lib/closetTrips.js`; the swap sheet reads its candidates from
  `GET /api/closet/trips/{id}/pool?day=&slot=`. A malformed id is "No such trip" with
  no request, and a 422 on the read counts as a 404. **Ticks are serialized:** the page
  sends `PUT /checked` one at a time in the order made, so a response always carries every
  earlier tick; a response commits only while no newer write (tick, plan, swap) has begun,
  and a failed tick rolls back to the last server-confirmed value only when no newer tick
  for that garment superseded it. Copy is `adminCopy.closetTrips`. **Warnings (#1291):** the
  form has Rain and Snow boxes per day (`days[].wet`/`snow`, following day one like the other
  fields). The Days tab shows the words and each day's `day_plans[].cold` slots; the packing
  list derives its top lines from the same `cold` and marks `items[].needs_washing`. The page
  reads any of those fields as false or empty when missing, so it can deploy before the API.
- **The admin Book page (#334).** `/admin/shelf/comics/:id/:slug`
  (`AdminComicVolume.jsx`, keyed per `id/slug` in `App.jsx`) is the twin of
  the public Book page: breadcrumb Shelf / Comics / title / book, then the
  cover and name with the Comic Vine link (`EditionLinkPicker`, now
  `PUT /api/comics/volumes/{id}/link`), On the shelf (Owned and Read, each a
  `PATCH` that saves at once with a status line and Undo), Facts (one form,
  one `PUT`), Collects (`CollectsEditor.jsx`; every action writes the whole
  list through `PUT`, entries sent back by `id` so an untouched one keeps its
  source; reorder has Undo, Remove asks first; **Read from description**
  (`onParse`, `POST /volumes/{id}/contents/parse`, #327) and a toggled
  "Paste the reprint note" box fill the list on the server, which replaces
  only entries it read before: the page just shows the answer and one status
  line from `content/adminVolume.js` `collects.read`), the neighbouring books,
  Move to another title and Delete. The slug resolves through
  `GET /api/comics/{id}/volumes`, then the page reads
  `GET /api/comics/volumes/{id}`. Every call is in `lib/volumeEdits.js`
  (a refusal is a `VolumeError` whose `fields` come from a 422's `loc`:
  `collects.2.link.to_number`); the words are `content/adminVolume.js`. Delete
  is `ShelfConfirm` given a `source` (the volume's own delete preview and
  words), never `window.confirm`. A private target title carries a Private
  tag. The comic edit page's Editions panel is gone, and nothing in the UI
  reads or writes `items.editions` (the column was dropped in `0025`):
  its **Books** panel (`BooksPanel.jsx`) lists the title's books and adds
  one. Component tests build their bodies from
  `e2e/fixtures/api/admin-volume*.json`, which
  `backend/scripts/export_admin_volume_fixtures.py` writes from the real
  response models.
- **Intake speaks books (story #328).** A comic sitting's Check
  (`intake/ComicBooks.jsx`, words in `content/comicIntake.js`) shows what each
  entry commits from the server's own plan: `adds`, `title_will_be_created`,
  `contents_preview` and `already_held` (a warning, never a block; the label
  links to `/admin/shelf/comics/<title_id>/<slug>`). A collected book has the
  five-kind Format select (`edition_kind`) and a Number in the line
  (`line_number`), saved and refused like the other Check fields. Done
  (`DoneStep.jsx`) lists `volumes_new` and `titles_created`, and the typed
  books a series gained (`series_new[].books`, `series_grew[].books_added`); no intake text
  says "edition". Details' collected-books rows (`BookRows` in `ItemForm.jsx`,
  `bookRows`/`parseBookRows` in `lib/comics.js`) save as the payload's `books`
  and become volumes at commit; a comic that is itself a photographed book
  (`payload.format === 'collected'`) has none, and a sitting typed before the
  rename is read from `editions` and re-saved as `books`. Tests build bodies from `e2e/fixtures/api/intake-comic-*.json`,
  which `backend/scripts/export_intake_comic_fixtures.py` writes from the real
  `SittingOut`, `CommitOut` and `volume_plan` functions.
- **Title pages by kind (#330).** `Item.jsx`'s comic path reads the public
  block's `kind` (`lib/titleKind.js`: `run`, `book_line`, `single_book`,
  `both`; a body without one, as an older API or snapshot sends, is a `run`
  and draws exactly as before). A book line draws `BookWall` (`bookTiles`
  from the block's `slots` and owned `volumes`; `CoverTile` kinds `volume`
  and `vol-gap`), a single book `SingleBookCard`, and `both` draws Books and
  then Issues (the run card and `CoverWall` under "Issues" and "Every issue
  in the run"); only a run or `both` shows What's next and the run count, and
  only a run shows the old Editions card. The admin comic header says the kind
  in words (`kindWord`). Link previews read `kind` from the `comic-issues`
  rows (`comicLead` in `prerender-lib.mjs`). Component and e2e fixtures are
  `e2e/fixtures/api/public-comic-*.json`, which
  `backend/scripts/export_public_comic_fixtures.py` writes from the real
  `PublicItemDetailOut`; the e2e build has one fixture title of each kind.
- **Shelf cards by kind (#331).** `ComicCardRun` (public and admin cards, the
  twin rule) leads with the kind in words (`kindSummary` in `lib/comics.js`,
  words from `spine.comics.kinds`) and, for a title that holds books, which
  volumes are owned: `volumesOwnedText(numbers, volumesOwned, lineSize)`
  ("Vol. 1, 2 and 4", more than 8 numbers collapse runs of 3+ to "1 to 12";
  books with no number add ", and N books with no number", the owned count
  minus the numbered). The line's size is stored nowhere, so "of N" prints
  only when a caller passes `lineSize`; nothing does. Lanes and run text draw
  only for a `run` or `both`; a line of books or a single book draws no
  lanes and no slot pips (a pip row would imply a size). The Books chip is
  `kind` in `book_line`, `single_book`, `both`; Single issues is `run`,
  `both` (a row with no `kind` is a run). Both ride the shelf's one chip
  state (`shelf.public.comics.chip`, `shelf.admin.comics.chip`) and hide at
  a zero count unless pressed (`FilterChips`). The admin rows get `kind`,
  `volumes_owned` and `volume_numbers` from `ItemOut.comic_run`. The public
  shelf fixture is `e2e/fixtures/snapshot/comics.json`, written by the same
  exporter from the real `public_comics._row`; the Comics page tests import it.
- **How a book joins a title.** A collected book shares a series' title page
  only by the backend rule `comics.shares_title`: its title minus volume and
  format words equals the series' name, and at least 60% of its known
  contents (`SHARE_MIN_FRACTION`) are that series' issues; empty contents
  leave the name to decide. The frontend never decides it: Check's preview
  reads `adds` and `title_will_be_created` from the server. Rule and
  thresholds: `backend/comics.py` and `backend/CLAUDE.md` (Comics).

## Design system setup (#526)

Tailwind v4 and shadcn/ui (Base UI flavour, JavaScript) run beside the
hand-written CSS in `src/styles/`: `tokens.css` (the two palettes),
`base.css` (element rules, the page frame, `.skip-link`, `.visually-hidden`,
reduced motion, the search and account-panel keyframes, the admin form-control
defaults and the tab bar's scroll padding), `print.css` (`@page` and `@media print`) and
`utilities.css` (the shared classes as `@utility` rules, below). The old
`src/index.css` held every per-page rule until #536 moved them onto the
components as utilities; it is deleted (#536 slice H). `main.jsx` imports
`src/tailwind.css`, which pulls everything in. Tests that read the CSS as
text go through `src/testing/readCss.js`, which concatenates those files in
cascade order. `e2e/tools/` holds the computed-style dump and diff that prove a
CSS move changed nothing. `src/tailwindSetup.test.js` guards the points below,
and `src/styles/README.md` is the cascade written out.

**Layers.** `@layer theme, base, components, utilities;`. `tailwind.css` imports
Preflight as `base.preflight` and the three hand-written sheets into `base`, in
the order tokens, base, print; `utilities.css` is unlayered and
Tailwind lifts its `@utility` rules into `utilities`. So the order, lowest to
highest, is theme variables, Preflight, the site's rules, Tailwind utilities,
then the unlayered `:root` shadcn tokens. Three things follow.
(1) Everything the site writes by hand must stay in a layer: an unlayered
`* { padding: 0 }` beat every utility in the spike (cards and buttons lost their
padding). The `*` reset is Preflight's now, in `base.preflight`; `base.css` has
none of its own.
(2) A rule written directly in `base` beats the `base.preflight` sublayer
whatever the specificity, so `a { color }`, `h1 { font-size }` and the admin
form-control defaults (zero-specificity `:where()` rules) beat Preflight as
they would in a stylesheet loaded after it. Do not import Preflight into plain
`base`: its `button, input { font: inherit; border-radius: 0 }` (specificity
0,0,1) would then beat those `:where()` rules.
(3) `!important` reverses by layer: a lower layer wins. Preflight's `[hidden]
{ display: none !important }` is the lowest of the site's layers, so nothing
can show an element that has `hidden`: a component must not put `hidden` on
an element it means to show (the intake meter did, and it was always ignored).
The reduced-motion block in `base.css` is `!important` in `base`, so it beats
an `!important` utility.

**Preflight is on (#536 slice H).** `tailwindcss/preflight.css` resets list
markers, form-control fonts, colours and borders, heading sizes, `code` and
`pre` fonts, table borders, `img`/`svg` display and the date field's inner
padding. Until slice H a block of `revert` rules in `base.css` handed each reset
back to the browser (slice C, #585); the slice removed it and put the browser's
value on the markup that relied on it: a utility on the component where a
component draws it, and a small rule in `base.css` only for
markup nobody writes by hand. The
placeholder colour is the one deliberate change: `::placeholder` is
`var(--text-3)` (4.5 or more on `--bg`, `--surface`, `--sunken` in both
themes, `contrast.test.js`), where the browser's grey was 2.4 on a dark field.
Also deliberate and invisible but for a tap: Preflight's `tab-size: 4` and
`-webkit-tap-highlight-color: transparent` on `html`. `tw-animate-css` and
`shadcn/tailwind.css` are imported *unlayered* (they add `@property` blocks and
one `.shimmer` reduced-motion rule that nothing uses, and a `properties` layer
below the rest). A comment in `tailwind.css` carries the plain
`@import "tailwindcss";` text only because the shadcn CLI refuses to run
without it.

**Preflight's loose ends (#598).** A link with no ring of its own takes the
accent ring from one `a:focus-visible` rule in `base.css` (a component's own
ring is a utility and wins: do not add a ring to each prose link). Code
(the Tour's, the catalogue's) is set in `var(--font-mono)`,
JetBrains Mono, which `main.jsx` already loads for the labels. The date and
month fields get Preflight's 1px back on `::-webkit-datetime-edit` only
(`WRAP_DATE`, `PACK_INPUT`) and none on the input, so Firefox, which has no
such part, is not 2px taller. A finished card dims only its `.cover`
(`POSTER_DIMMED`), public and admin alike, so the replay mark and heart over it
keep their contrast. The phone's page links (the admin shell's segments,
What's next's `JumpNav`) are 44px with the label centred. A hovered
`a.cover-tile` is not underlined (`[&:hover]:no-underline`:
a utility beats the global `a:hover`). Quick rate's half-star targets are 9px
wide on a card, under WCAG 2.5.8's 24px; on the phone's action sheet they are
24px wide. That gap is known and kept: closing it needs a bigger star row (#598).

**A site token with a Tailwind theme name is declared twice.** Tailwind writes
its default theme variable into the `theme` layer the moment any CSS uses it.
`--font-sans`, `--font-mono` and `--radius` collide with `tokens.css` `:root`.
When the site's sheet sat below `theme`, every page lost Inter and JetBrains
Mono; now `base` is above `theme` and the site's value wins, but they stay
redeclared in the `@theme` block in `tailwind.css` with the site's values (keep
the two in step). `tailwindSetup.test.js` fails on any new collision.

**Also true.** (a) Tailwind scans the source and emits utilities for ordinary
words (`.hidden`, `.block`, `.grid`, `.table`, `.container`, `.border`,
`.transition`), which sit above `base`: do not give a class of your own one of
those names. (b) Layers reverse `!important`: a `!important` declaration in
`base` beats a `!`-utility. (c) Browser floor: Tailwind v4's
(Safari 16.4, Chrome 111, Firefox 128); `@layer` is required, and the
`min-height:100vh` fallback before `100dvh` is no longer emitted. Accepted.
`shadcn` and `tw-animate-css` are dev dependencies (build-time CSS only), so
the CLI's tree stays out of the production audit gate.

**Four findings from the spike (#520)**

1. Layer the old stylesheet (above).
2. Strip the generated base. The preset writes `@layer base { * {
   border-color } body { background } html { font } }`, which restyles every
   old page; it is not in `tailwind.css`. Its tokens are not copied in
   either: the shadcn semantic tokens are declared once on `:root` in
   `tailwind.css` as aliases of the site's (see "Tokens and theme"), and
   shadcn's `--accent` is held in `--sh-accent`. There is no scope class.
   Re-check `git diff src/tailwind.css` after every `shadcn add` or `init`.
3. Links as buttons. A Base UI `Button` rendered as a link
   (`render={<Link />}`) needs `nativeButton={false}`, or it logs a warning.
   `a { color }` in `base.css` is the site's link colour: a link that should take
   its surroundings' colour says `text-inherit` (it applies when #528 builds the button).
4. Lint. Generated files import an unused `React`. `eslint.config.js` has an
   override for `src/components/ui/**` that ignores `React` in `no-unused-vars`
   only; the rest of the folder is still linted. Run `npm run format` on a
   generated file (it is not written in the repo's Prettier style).

**Add a component.** `cd frontend && npx shadcn add <name>`, then `npm run
format`, `npm run lint`, and check `git diff src/tailwind.css` is empty. Aliases
are in `components.json` (`@/components/ui`, `@/lib/utils`). `@` maps to `src/`
in `vite.config.js` and `jsconfig.json`.

**The components are ours (#528).** `src/components/ui/` (Button, Badge, Input,
Tabs, Separator, Card) was generated, then restyled in place for the Archive
look: flat, 1px outlines, radius 4 to 6px, no shadow, no opacity on text (a disabled control is exempt: Button, Input and
Tabs use `disabled:opacity-55`), a
`chip` button variant for `FilterChips`. Running `shadcn add` again on one of
them overwrites the look. `RecordCard`, `CatalogueNumber` and `StatusMark` sit
on top in `src/components/` and are eager-safe (they join classes with `cx`, below; `RecordCard` takes Card's shell from `ui/cardClasses.js`, shared with `ui/card.jsx`); the rules for using them are in
`docs/design-system.md` → One of each. Tailwind utilities beat the
`base` layer, so a rebuilt component keeps its old class names (tests and other
CSS read them) and sets only the properties it means to change: leave
`min-height` to the phone rules. A component sets its own `display`
(`Button` is `inline-flex`), so a `display` rule in `base` on that element loses.

**The shell (#529).** The masthead, More, the phone sheet and Search use the
shadcn button's look but not its component: they import `buttonVariants` (and
`mastButton`, the bar's size) from `components/ui/button-variants.js`, cva
only, and put the classes on a plain `<button>` or `<a>`, because the Base UI
`Button` and `cn` add 34.6KB raw to the entry chunk, which loads on every page
(`designConsistency.test.js` holds the eager shell files to it). `ui/badge-variants.js` is the same split for the badge (#531): eager pages draw tags, chips and the draft mark with `badgeVariants` (`TagList`), never `Badge`. `shadcn add badge` regenerates `badge.jsx` with its own copy of the cva: re-point it at `badge-variants.js` afterwards, or the two looks drift. The guard bans any `components/ui/*` import from an eager file except the `*-variants.js` and `*Classes.js` ones. `Button` keeps
`variant="quiet"` (the masthead control) and `nav` (a nav trigger); `nav` and
`link` take `size="bare"` (no height or padding of their own), which `Button`
picks by itself. Tailwind sorts same-property utilities by name, not by
order in the class string, so a variant's class never overrides a size's: put
a value on one side only (this is why `border-transparent` sits on `ghost` and
`link`, not on the base). Search is `React.lazy` in `RootLayout`: fetched on
idle and on pointer or focus of the Search button, mounted on first open, and a
failed fetch is caught by `SearchBoundary`, which renders nothing, resets the
lazy import and lets the next open fetch again. It takes `Button` and `Input`
(16px, `md:text-base`). The shell's own look (masthead, nav links, More, the
nav sheet, the search dialog, the footer) is utilities on the components, with
no rule in `index.css` (#536, slice D1): `.mast`, `.brand`, `.mast-row`,
`.mast-menu`, `.more-btn`, `.nav-sheet`, `.search-dialog`, `.search-input`,
`.site-footer` and `.footer-credit` stay as names tests, print and e2e read.
`NavSheet` styles every link inside its `<nav>` (the admin shell's too), so a
sheet's links need no class. Menu hides at 961px and up with
`min-[961px]:hidden`, and Resume under 1101px with `max-[1100px]:hidden`; the
44px phone target is
`max-[700px]:min-h-11`, and on a phone the theme toggle reads Light or Dark
(its `aria-label` stays whole) so the bar fits 320px with equal gutters.

Search stays on the native dialog and its own combobox and listbox; the story's
"search uses shadcn `Command`" is deliberately not met. The native `<dialog>`
(`Sheet`) already gives the focus trap, the inert page, Escape and focus
return, and the hand-built combobox/listbox keeps the roles, ids and
`aria-activedescendant` flow the tests and the a11y run pin; cmdk would add
a dependency without improving any of them. For the same reason the nav sheets
stay native and More stays a disclosure (no `Dialog` or `DropdownMenu`). The
favicon and the opaque `apple-touch-icon.png` are the light tokens.

**`cn`.** The class-name helper is shadcn's own `cn` package
(github.com/shadcn-ui/cn, maintainer shadcn, a clsx + tailwind-merge drop-in,
pinned in `package.json`). shadcn 4.x generates `import { cn } from "cn"`, so
the repo depends on it directly; `src/lib/utils.js` re-exports it for
hand-written code. One source of `cn`: do not add `clsx` or `tailwind-merge`.

**`cx`, for eager code (#530).** `cn` is tailwind-merge: about 30KB raw in the
entry chunk if any eager file imports it. Eager files (the shell, `Home`, the
pages `App.jsx` imports directly, `RecordCard`, `CatalogueNumber`,
`StatusMark`) join classes with `cx` from `lib/cx.js`, a plain join that merges
nothing, so a component using it must not need one class to beat another: put
each property on one side only (this is why `ui/cardClasses.js` splits Card's
shell from its spacing, and why `button-variants.js` has no base background).
Lazy `components/ui` code keeps `cn`. `designConsistency.test.js` forbids `cn`,
`ui/button`, `ui/card` and Base UI imports in the eager files, and
`scripts/check-entry-chunk.mjs` (a CI step after the build) fails if the built
entry chunk contains the tailwind-merge tables, or if a public route chunk
(`PUBLIC_CHUNKS`: every lazy public page in `App.jsx`) or the entry chunk (the eager
pages, `EAGER_PAGES`) reaches an admin class module (`ADMIN_CLASS_CHUNKS`: `adminPageClasses`,
`adminFormClasses`, `comicAdminClasses`, `intakeClasses`, the closet and admin shell ones, ...)
through its static imports (#727, #877). A new public route chunk goes on that list, and
`check-entry-chunk.test.mjs` fails if a lazy or eager page of `App.jsx` is missing from it, if
a class module is in neither `ADMIN_CLASS_CHUNKS` nor the test's `PUBLIC_CLASS_MODULES` (a new
one must be sorted), or if a public page reaches an admin class module in the source (the entry
chunk hides an eager leak: Rollup folds a module shared with a lazy page into it). The source
walk resolves `@/`, extensionless and index imports, fails on one it cannot resolve, and follows
the lazy imports of public files (RootLayout's `SearchDialog`), not `App.jsx`'s. A class string a public page or
a shared component uses lives in a public module (`sharedClasses.js`, `comicClasses.js`,
`detailClasses.js`, `overviewClasses.js`, `tonightClasses.js`, `intakeDemoClasses.js`), never an
admin one. A component used on both sides splits its admin
parts into their own file, as `PlaythroughEditor.jsx` does for `PlaythroughTable.jsx`.

## Tokens and theme (#527)

The look is "Archive catalogue" (`docs/planning/2026-11-20-design-system-spike-design.md`):
warm paper in light, graphite in dark, one accent, serif headings. The
tokens in `src/styles/tokens.css` were repointed, not renamed, so every old page changed at
once (`--bg` is the page, `--surface` the card, `--text` ink).

| Token | Light | Dark |
|---|---|---|
| `--bg` page / `--surface` card | `#f1ede6` / `#fcfbf9` | `#2f2f2e` / `#5a5a59` |
| `--text` ink / `--text-2`, `--text-3` muted | `#231f1a` / `#57534d` | `#fcfbf9` / `#dad9d5` |
| `--sunken` recess (tracks, admin rail, placeholders, map land) | `#e8e3da` | `#232322` (darker than `--bg`, so a recess reads as sunk) |
| `--skeleton` loading block | `#e0dbd1` | `#444443` (visible on `--bg` and `--surface`) |
| `--line`, `--line-strong` (outlines, page rules) | `#8c8579` | `#a6a5a2` |
| `--line-card` (rules inside cards) | `#8c8579` | `#b0afac` |
| `--accent` / `--accent-ink` | `#a8321f` / `#ffffff` | `#f7a391` / `#2b2b2a` |
| `--highlight` / `--highlight-ink` | `#f3dc6b` / `#231f1a` | `#ffd84a` / `#2b2b2a` |

- **Accent as text.** `--accent` is a fill, edge or underline colour (a 3:1
  mark). Anything set as text uses `--accent-text`; coloured text for status
  uses `--ok-text` and `--warn-text` (the badge colour). Dark `--accent` is
  3.49 on the card, so the text tokens are lighter there. Fills, borders and
  outlines keep the plain tokens. A new `color: var(--accent)` is wrong.
- **`--line` vs `--line-card`.** `--line` outlines and page rules; `--line-card`
  is for rules inside cards. `--line-card` is defined but unused until the card
  components land (#528). `--line` is a mid grey now: never put text on it, and
  meter tracks are `--sunken`.
- **Three places.** The palette is written in `:root` (dark), `[data-theme='light']`
  and the `@media print` copy in `src/styles/print.css` (print is light). Change
  all three; `src/contrast.test.js` asserts that print equals light for every
  token both declare, and checks every text, mark and line pair in both themes
  at WCAG 4.5 (text) and 3 (marks). Data colours were moved in lightness only.
  `--hatch-stripe` is the comic "upcoming" stripe, separate from `--run-missing`.
- **Headings** (h1 to h3, `--font-display`) are Source Serif 4 at 500, the only
  weight installed; a serif at 600 or 700 would be synthesised.
  `typeScale.test.js` fails any weight above 500 on a heading selector or beside
  `--font-display`. Body is Inter, labels JetBrains Mono.
- **No opacity on text.** Fading text with `opacity` blends it under 4.5:1
  (`.chip-count`, `.pick-hint`, `.shelfle-hint` did). Disabled controls are exempt.
- **shadcn.** `tailwind.css` aliases `--background`, `--primary` and the rest to
  these tokens, and `@theme inline` exposes them (`--color-accent-text` gives
  `text-accent-text`). shadcn's `--accent` is `--sh-accent` (`--color-accent`);
  its `--chart-1..5` are not declared because `--chart-2` is a site token.

## Feature flags (#710)

A flag's state lives in code, in `src/lib/flags.js` (`FLAGS`), so turning one on is a
reviewed PR and needs no Render setting. Values: `'off'` (never), `'admin'` (a signed-in
session only), `'on'` (everyone).

- `useFlag(name)` returns `'checking' | true | false`. It reads `session` (`'checking' |
  'in' | 'out'`) from RootLayout's outlet context, so it works under any route inside
  RootLayout. An unknown name throws.
- In `npm run dev` only, `?flags=name,other` turns the named flags on for that tab, so
  local work needs no sign-in. A production build drops that branch.
- `components/FlaggedRoute.jsx` wraps a route's page: `'checking'` shows the loading line,
  `false` shows its `fallback` prop (pass `<NotFound />`; a component may not import a page), `true` renders its children in `Suspense`. Pass a `lazy()` page so
  its chunk (and any heavy dependency) is requested only once the flag passes.
- While a flag is `'admin'` or `'off'`, its route gets no `STATIC_PAGES` row, no
  `render.yaml` rewrite, no sitemap, nav or `LayoutToggle` entry and no changelog line;
  those arrive when the flag goes to `'on'`. A route that cannot sit in App.test.jsx's
  `TITLES` (a flagged one needs its own session stub) goes in `TITLED_ELSEWHERE`, with a
  describe block of its own, so "covers every titled route" still counts it.
- Backend: a flagged route under `/shelf/` also needs its name in `item_slugs.RESERVED` and
  `analytics._EXACT_PATHS` (as `3d` has).
- Removing a flag: delete its `FLAGS` entry, replace `FlaggedRoute` with the page in
  `App.jsx`, and drop its tests.
- `FLAGS` is empty today: the `shelf3d` flag (#720) and `shelf3dRoom` (#1036, with the old flat scene and drei) are both gone. The mechanism stays (`useFlag`, `FlaggedRoute`, the dev `?flags=` override), tested with a throwaway flag in `flags.test.jsx` and `FlaggedRoute.test.jsx`. A new flag is an entry in `FLAGS` (start at `'admin'`) and a `FlaggedRoute` around its page; no route uses one now.
- The cards and 3D views are one shelf (#756). `useGamesShelf` reads its state from the URL
  on mount and writes it back with replace (`lib/shelfUrl.js`: `q`, `status`, `platform`,
  `tag`, `want`, `sort`, `dir`, `seed` for Random, `dim`, plus `game` and `at` for the 3D
  page), and it is the one writer of those params; the view links carry the whole query.
  A click on them goes through `lib/viewSwitch.js` (`document.startViewTransition` with
  `flushSync`, since React Router's `viewTransition` needs a data router) and passes
  `location.state.viewSwitch`, which makes `useRouteFocus` restore the toolbar's viewport
  offset instead of scrolling to the top (and announces the view; if the toolbar never
  draws it falls back to the ordinary push). The transition's callback waits for the target
  page's `data-view-page` root to hold its toolbar, since React Router commits in
  `startTransition` and both pages draw one. The hook adopts a URL it did not write (a
  link, Back, Forward) and ignores the ones it wrote that the router delivers late. `dim`
  is written only where it differs from the stored preference (`dim=0` survives). A `game`
  naming a game the filters hide is dropped, not selected. The `LayoutToggle` 3D chip
  is always shown (the `shelf3d` flag was removed, #720).
