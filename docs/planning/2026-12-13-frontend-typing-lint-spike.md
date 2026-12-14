---
type: spike-findings
status: done
issue: 998
epic: 964
kind: spike (decision record, no production code)
issue_note: #998 (epic #964, Engineering standards, static safety, and dead-code cleanup)
---

# Spike: frontend typing strategy, eslint-plugin-jsx-a11y and knip

## Problem

`frontend/` is about 90k lines of plain JS/JSX (486 `.jsx`, 353 `.js` under `src/`,
tests included, no `.ts`/`.tsx`). CI runs `prettier --check`, `eslint .`, `vitest`,
`vite build` and `npm audit` (`.github/workflows/ci.yml`, `frontend-checks`). Nothing
checks types, accessibility markup statically, or dead exports, so the audit found bugs
of exactly those kinds: missing props (`AdminComics` `slug`/`caught_up`, a dead `layout`
prop on `Shelf3D`), unused exports, missing `role="status"`.

Today's setup: `eslint` 10.9.1 with `@eslint/js` recommended and `react-hooks` 7.1.1;
`jsconfig.json` sets `baseUrl` and the `@/*` path alias and nothing else; no
`typescript`, `eslint-plugin-jsx-a11y` or `knip` in `package.json`. a11y is covered at
runtime by `@axe-core/playwright` and `axe-core` in tests, which catches rendered
violations but not markup that is only wrong on an unrendered branch.

## What I measured

A scratch copy of `frontend/` at `a14a6bfa` (the repo checkout was not touched, nothing
committed). Versions resolved from npm on 2026-12-14: `typescript` 7.0.2,
`eslint-plugin-jsx-a11y` 6.10.2, `knip` 6.56.0.

| Check                                                                  | Result                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `eslint-plugin-jsx-a11y` recommended, on `src/` (tests included)       | **38 violations in 24 files**, all `jsx-a11y/*`. `no-redundant-roles` 12, `no-noninteractive-tabindex` 9, `no-interactive-element-to-noninteractive-role` 7, `click-events-have-key-events` 3, `img-redundant-alt` 2, `interactive-supports-focus` 2, `no-noninteractive-element-interactions` 2, `no-static-element-interactions` 1. Lint wall time about 9 s for `src/` with the plugin loaded |
| `knip` default config, `VITE_DAILY_SALT` set                           | 14 unused files, **142 unused exports** (59 in `src/components`, 41 in `src/lib`, the rest in `e2e/` and `scripts/`), 1 unused dependency (`lucide-react`, no import anywhere in `src`, `scripts` or `e2e`), 1 unused devDependency (`sharp`, imported only by `scripts/project-heroes.mjs`, itself reported unused), 1 duplicate export. About 1 s                                              |
| `tsc --noEmit`, `allowJs` + `checkJs`, `strict: false`, tests excluded | `src/lib`: 373 errors in 60 of 110 non-test files. `src/lib` + `components` + `layouts`: 1,224 errors in 186 files. All of `src`: 1,461 errors in 224 files. 0.2 to 0.6 s                                                                                                                                                                                                                        |
| Same, TypeScript 7 defaults (strict on)                                | `src/lib`: 1,934 errors, 1,214 of them `TS7006` implicit-any parameters. All of `src`: 6,990                                                                                                                                                                                                                                                                                                     |

Notes on these numbers:

- The issue quotes 233 unused exports; I get 142 with knip's defaults. The difference is
  configuration (which entry points knip knows: `e2e`, `scripts`, vite plugins, test
  files). Treat both as "needs a config pass"; the real number appears once entries are
  declared. `--production` mode reports 274 exports and 50 files because it ignores
  tests, which is not the right gate for a repo whose tests import helpers.
- `knip` must load `vite.config.js`, which throws without `VITE_DAILY_SALT`. CI and any
  local run need it set (the build step already does).
- Of the `tsc` errors without strict, 1,141 of 1,461 are `TS2339` "property does not exist
  on type `object`": JSDoc written as `@param {object}` or no JSDoc at all. Most of that
  is annotation work, not bugs. I did not triage individual errors, so I cannot say how
  many are real defects; the `BookWall.jsx` `slug` errors are an example of the pattern.
- **Peer dependency conflict:** `eslint-plugin-jsx-a11y@6.10.2` (the latest tag, last
  published 2026-11-16) declares `eslint` peer `^3 || ... || ^9`. This repo is on ESLint 10. `npm i -D eslint-plugin-jsx-a11y` fails with `ERESOLVE`; with `--legacy-peer-deps`
  it installs and the recommended ruleset ran correctly under ESLint 10 in my scratch
  copy. CI runs `npm ci`, so the repo would need either an `overrides` entry for the
  plugin's `eslint` peer or `legacy-peer-deps=true` in `.npmrc` (the second weakens every
  other peer check, so prefer the first). This is an unsupported combination until the
  plugin widens its range; it is a risk to accept knowingly, not a blocker.
- TypeScript 7.0.2 is the current release. It removes `baseUrl` (error `TS5102`), and
  `jsconfig.json` sets it. Any `tsconfig` must use `paths` only, and `jsconfig.json`
  should drop `baseUrl` (check that the editor and Vite alias still resolve, since Vite
  has its own alias in `vite.config.js`).

## Options

### Typing

**A. `// @ts-check` + JSDoc on an allowlist, `tsc --noEmit` in CI.** Add a `typecheck`
`tsconfig` with `allowJs`, `checkJs: false` globally, and opt files in with `// @ts-check`
(or list them under `include`). Start with the files that already pass: about 50 of the
110 non-test files in `src/lib` have zero errors in the non-strict run. Ratchet by adding
files, never by editing existing code in bulk.

- Cost: one dev dependency (`typescript`), a `tsconfig.check.json`, one CI step of well
  under a second to a few seconds on this scope. No build or test change; Vite and Vitest
  ignore it.
- Catches: wrong argument shapes, nullable use, misspelled properties in `lib/` logic.
  Does not help component props unless a component gets a JSDoc `@typedef` for its props,
  which is verbose and weakly enforced for JSX.
- Reversible: delete the config.

**B. Incremental TypeScript.** `tsconfig.json` with `allowJs: true`, `strict: true`; new
and refactored files become `.ts`/`.tsx`; `.jsx` pages are not converted in bulk.

- Cost: `typescript` plus `@types/react`, `@types/node`, a `tsc` CI step, Vite/Vitest
  already handle `.ts`/`.tsx`. ESLint needs `typescript-eslint` to parse `.ts` (a second
  new dependency, with its own ESLint 10 peer range to verify). Conventions (`strict`,
  no `any`, return types on exports) match `typescript.md`.
- Catches: component props, which is where the audit's missing-prop bugs were.
- Risk: two languages in one tree for as long as the migration lasts; with `allowJs` and
  `strict` together, a `.ts` file importing an untyped `.js` module sees it as `any`
  unless JSDoc exists, so B's benefit depends on A's groundwork anyway.

**C. Do nothing but lint and dead-code gates.** Cheapest, but leaves the largest class
of the audit's bugs (shape and prop mistakes) uncaught.

## Recommendation

Do A now, B for new files only, and neither as a migration.

1. Turn on `eslint-plugin-jsx-a11y` (recommended) as an error and fix the 38 violations
   in the same story: small enough that a warn-level phase would only delay the gate.
   Re-measure at implementation; if the count is more than about 100 by then, ship at
   `warn` and flip.
2. Turn on `knip` in two steps: first gate only `files` and `dependencies` (about 16
   findings, many e2e/tool files that need entry declarations rather than deletion);
   gate `exports` after the dead-code story of the same epic (#996) has run and a
   `knip` config exists, then keep a count baseline so it can only go down.
3. Add `typescript`, a `tsconfig.check.json` with `checkJs: false` and an explicit
   `// @ts-check` allowlist starting in `src/lib`, run as `npm run typecheck` in
   `frontend-checks`. Permit new `.ts`/`.tsx` files under the same config with `strict`
   on for those files only; do not require them.
4. Revisit B as a general strategy after the allowlist covers `src/lib` and one
   component directory, using the real error triage then, not the raw counts above.

This is the smallest step that puts static checking in CI, costs seconds, and can be
abandoned file by file. It matches the epic's stated out-of-scope ("no big-bang
rewrite").

## Decisions the acceptance criteria require

1. **checkJs + JSDoc vs incremental TypeScript, and CI runtime.** A first (allowlisted
   `@ts-check`), with B permitted for new files. `tsc` on `src/lib` took 0.2 s and on all
   of `src` 0.6 s locally with TypeScript 7; budget about 5 s in CI including
   `npm ci` growth. Measure the real figure in the story and record it in the PR.
2. **Size of the jsx-a11y and knip cleanup.** jsx-a11y: 38 violations, 24 files,
   about a day of edits; some are real (`no-noninteractive-tabindex` on scroll regions
   may be intentional and need a documented disable or `tabIndex` rationale, which should
   be checked against the existing axe e2e). knip: 14 files, 142 exports, 1 dependency,
   1 devDependency before configuration; most of the cost is declaring entries
   (`e2e/**`, `scripts/**`, `playwright*.config.js`, vite plugins) and deleting the dead
   exports, which overlaps the dead-code story. The `jsx-a11y` plugin only knows DOM
   elements and does not know that `<Button>` or `<Link>` render buttons and anchors
   unless `settings['jsx-a11y'].components` maps them, so its coverage of this
   component-heavy codebase is partial by default; a mapping for the shadcn/base-ui
   wrappers is part of the story.
3. **Replacing brittle regex guards.** Yes, selectively.
   - `App.test.jsx` "covers every titled route" (`src/App.test.jsx:304`) reads `App.jsx`
     as text and counts lines matching `<Route (?:path=|index)` while excluding lines ending
     in `}>`, `Navigate` or `Redirect`. It breaks on a `<Route` split across lines or a
     reformat by Prettier. Replace it by parsing `App.jsx` with `espree` (the parser ESLint
     already ships, with `ecmaFeatures: { jsx: true }`) and counting `JSXElement`s named
     `Route` with a `path` or `index` and no children, so the guard reads the syntax tree.
     This needs no new rule engine. Declare `espree` as an explicit devDependency
     rather than relying on ESLint's transitive copy.
   - Import boundaries: `no-restricted-imports` (built in, no plugin) with patterns can
     forbid `src/lib/**` importing from `components/` or `pages/`, and `components/**`
     importing from `pages/`. Current violations: `lib/intake.js` imports
     `FORMAT_OPTIONS, PLATFORM_OPTIONS` from `components/ItemForm.jsx`, and
     `components/FlaggedRoute.jsx` imports `pages/NotFound.jsx`. Two real violations to fix
     or allow explicitly; that makes the rule enforceable from day one.
   - Not replaced: the 24 `readFileSync` tests that scan CSS and source for style rules
     (`shelfStyles.test.js`, `designConsistency.test.js`, and so on). They check text and
     CSS, not JS syntax, so an AST gives nothing; leave them.
4. **Implementation stories** are proposed below, not filed.

## Risks

| Risk                                                                               | Mitigation                                                                                                                                                           |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| jsx-a11y peer range excludes ESLint 10                                             | `overrides` for the plugin's peer, pin the version, note it in the README; revisit when the plugin updates or if `typescript-eslint`-style ESLint 10 support appears |
| a11y "fixes" change behavior or break e2e axe runs                                 | Fix per rule in separate commits, run `npm test` and the e2e a11y spec; where `tabIndex` on a scroll region is deliberate, disable that line with a reason           |
| knip false positives (dynamic imports, prerender scripts, Vite plugins)            | Declare entries in `knip.json`; review each deletion; gate files and deps before exports                                                                             |
| The `typecheck` allowlist stalls and gives a false sense of coverage               | Report the checked-file count in the CI step output; the story for growing it is separate                                                                            |
| TypeScript 7 differs from tooling expectations (`baseUrl` removed, strict default) | Use `paths` only, set options explicitly in `tsconfig.check.json` rather than relying on defaults                                                                    |
| `typescript-eslint` ESLint 10 support unverified                                   | Not needed for A; verify before approving the option-B story                                                                                                         |
| `knip` needs `VITE_DAILY_SALT`                                                     | Set it in the CI step as the build step does                                                                                                                         |

I did not verify `typescript-eslint`'s ESLint 10 peer range or the plugin's behavior on
every file; the 38 count is one run of the recommended preset on `src/` only (not `e2e/`
or `scripts/`).

## References

- TypeScript, type checking JavaScript files and `// @ts-check`:
  https://www.typescriptlang.org/docs/handbook/type-checking-javascript-files.html
- TypeScript `checkJs` option: https://www.typescriptlang.org/tsconfig/#checkJs
- TypeScript `allowJs` option: https://www.typescriptlang.org/tsconfig/#allowJs
- eslint-plugin-jsx-a11y (rules, flat config `flatConfigs.recommended`, `settings` for
  custom components): https://github.com/jsx-eslint/eslint-plugin-jsx-a11y
- knip documentation (configuration, entry files, `--production`, reporters):
  https://knip.dev
- ESLint `no-restricted-imports`: https://eslint.org/docs/latest/rules/no-restricted-imports

I did not fetch these pages during the spike (offline docs lookup was not part of the
measurement); the behavior described was observed by running the tools. Re-check the
option names against the pages when implementing.

## Proposed follow-up stories

All sub-issues of #964; labels `code-hygiene`.

### 1. Code hygiene: Add eslint-plugin-jsx-a11y recommended to the frontend lint gate

**Problem.** No static accessibility check; 38 existing violations in 24 files.

**Acceptance criteria**

- [ ] `eslint-plugin-jsx-a11y` pinned, with an `overrides` entry for its ESLint peer range;
      `npm ci` succeeds clean.
- [ ] `jsxA11y.flatConfigs.recommended` applied to `src/**/*.{js,jsx}`, with
      `settings['jsx-a11y'].components` mapping the shared `Button`/`Link` wrappers.
- [ ] All violations fixed, or disabled on the line with a stated reason; `npm run lint`,
      `npm test` and the e2e a11y spec pass.
- [ ] Re-measured count recorded in the PR; if above about 100, ships at `warn` with a
      follow-up to flip.

**Out of scope.** Redesigning components, adding axe tests, other ESLint plugins.

**Files.** `frontend/package.json`, `frontend/package-lock.json`, `frontend/eslint.config.js`,
the 24 files the plugin reports.

### 2. Code hygiene: Add knip to the frontend CI (files and dependencies first)

**Problem.** No dead-file or unused-dependency detection; `lucide-react`, `sharp` and 14
files are unused today.

**Acceptance criteria**

- [ ] `knip` pinned, `knip.json` declares the entries (`e2e/**`, `scripts/**`, Playwright
      configs, vite plugins, test files) so reported items are real.
- [ ] `npm run knip` runs with `VITE_DAILY_SALT` set; CI step added to `frontend-checks`.
- [ ] Gates `files`, `dependencies` and `devDependencies`; unused `lucide-react` and
      `sharp` removed or justified in config.
- [ ] `exports` reported but not failing, with the current count in the output.

**Out of scope.** Deleting the 142 unused exports (the dead-code story #996 owns that),
Python tooling.

**Files.** `frontend/package.json`, `frontend/package-lock.json`, `frontend/knip.json`,
`.github/workflows/ci.yml`, `frontend/README.md` (or the commands section of
`frontend/CLAUDE.md`).

### 3. Code hygiene: Gate unused frontend exports in knip

**Problem.** Once dead exports are removed, nothing stops them returning.

**Acceptance criteria**

- [ ] After #996 lands, `knip` fails on unused exports, or on any count above a recorded
      baseline that can only decrease.
- [ ] Intentional exports (public test helpers) are marked in config, not ignored globally.

**Out of scope.** Removing the exports themselves.

**Files.** `frontend/knip.json`, `frontend/package.json`, `.github/workflows/ci.yml`.
Blocked by story 2 and #996.

### 4. Code hygiene: Add an allowlisted `@ts-check` typecheck for src/lib

**Problem.** No type checking; plain JS logic in `src/lib` can pass wrong shapes
unnoticed.

**Acceptance criteria**

- [ ] `typescript` added; `frontend/tsconfig.check.json` with `allowJs`, `checkJs: false`,
      `noEmit`, `paths` for `@/*` (no `baseUrl`; `jsconfig.json` `baseUrl` removed and the
      editor/Vite alias confirmed), explicit options not defaults.
- [ ] The files in `src/lib` that have zero errors (about 50) carry `// @ts-check`;
      `npm run typecheck` passes and prints the checked-file count.
- [ ] `typecheck` step added to `frontend-checks`; its CI duration recorded in the PR.
- [ ] README or `frontend/CLAUDE.md` states the rule: new `src/lib` files start with
      `// @ts-check`, and new `.ts`/`.tsx` files use `strict`.

**Out of scope.** Fixing the remaining errors, converting any file to `.ts`, component
props, `typescript-eslint`.

**Files.** `frontend/package.json`, `frontend/package-lock.json`,
`frontend/tsconfig.check.json`, `frontend/jsconfig.json`, selected `frontend/src/lib/*.js`,
`.github/workflows/ci.yml`, `frontend/CLAUDE.md`.

### 5. Code hygiene: Enforce import boundaries with no-restricted-imports and replace the Route-count regex

**Problem.** `App.test.jsx` counts routes by regex over source text; layering rules
(`lib` must not import UI) are unenforced and already broken twice.

**Acceptance criteria**

- [ ] ESLint `no-restricted-imports` patterns forbid `src/lib/**` importing `components/`
      or `pages/`, and `src/components/**` importing `pages/`; the two current violations
      (`lib/intake.js`, `components/FlaggedRoute.jsx`) are fixed or listed as explicit
      exceptions with a reason.
- [ ] "covers every titled route" parses `App.jsx` with `espree` (declared devDependency)
      and counts `Route` JSX elements; fails when a route is added without a title row,
      passes when a `<Route>` is reformatted over several lines (a test proves both).
- [ ] The other `readFileSync` style-scan tests are unchanged.

**Out of scope.** Rewriting the CSS scan tests, a custom ESLint plugin.

**Files.** `frontend/eslint.config.js`, `frontend/src/App.test.jsx`,
`frontend/src/lib/intake.js`, `frontend/src/components/FlaggedRoute.jsx`,
`frontend/package.json`.
