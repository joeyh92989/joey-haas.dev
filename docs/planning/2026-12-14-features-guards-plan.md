---
type: plan
status: done
pr: 1133
issue: 1075
epic: 962
kind: refactor
mode: auto
---

# Guards that see `src/features/` (#1075)

Story 2 of the frontend state spike (`docs/planning/2026-12-14-frontend-server-state-spike-findings.md`,
"Implementation stories" 2, and "Feature-folder move" for which guards go blind). No file moves, no app
behaviour change: the guards that would stop seeing a file once it lives under `src/features/` learn to see it,
before any story puts a file there.

## Goal

| Guard | Today | After |
|---|---|---|
| `eslint.config.js` import layers (#1015) | `src/lib` may not import UI; `src/components` may not import pages or layouts | also: `lib` and `components` may not import `features`; a new `src/features/**` block may not import `pages` or `layouts` |
| `adminCopyScan.test.js` | `pages/` and `components/` files named `Admin*.jsx` | also every `.jsx` under `features/*/admin/**`, recursively, whatever its name |
| `adminFeedback.test.js` | `pages/Admin*.jsx` full check; `components/` and `components/intake/` alerts only | also every `.jsx` under `features/*/admin/**`: full `feedbackGaps` and the `window.confirm` check |
| `check-entry-chunk.mjs` | tailwind-merge, three.js, changelog markers in the entry; admin class chunks | also the react-query marker (`No QueryClient set`) in the entry or a `PUBLIC_CHUNKS` chunk, following static imports |
| `check-entry-chunk.test.mjs` source walk | admin class modules unreachable from App.jsx, eager and public pages | also `features/*/admin/**`, `lib/adminQueries.js` and the bare `@tanstack/react-query` unreachable |
| `check-entry-chunk.test.mjs` class-module scan, `classCollisions.test.js` glob | `components/` (and `ui/`) | also `features/**/*Classes.js` |
| `frontend/CLAUDE.md` | no tree | the tree, the layer rules, and the path-keyed lists a move must update |

## Design calls (auto mode, mine)

1. **The copy scan reads `features/*/admin/**`, not all of `features/**`.** The spike says "walks `features/**`
   recursively with no `^Admin` name filter". Scanning public feature files would hold public components to zero
   inline strings, a rule public `components/` files do not have today. Admin pieces live in `features/<area>/admin/`
   by the spike's own tree, so that is the admin scope. The spike's fixture (`features/x/admin/CollectionTable.jsx`)
   is inside it.
2. **The react-query marker is `No QueryClient set`**, from `useQueryClient`'s error. Checked in the published
   `@tanstack/react-query@5.108.7` build (`build/modern`); error strings survive minification. The check follows
   static imports from the entry and from each `PUBLIC_CHUNKS` chunk, because the library would land in a vendor
   chunk, not in the page chunk itself.
3. **The source-walk ban also matches bare specifiers** for `@tanstack/react-query` (today the walk only follows
   relative and `@/` imports).
4. **Missing `src/features/` is normal**: each guard reads it only if it exists, so this PR adds no folder and no
   placeholder file.
5. **Planted fixtures prove each widened guard fails.** For each guard: plant a file, run the guard, record the
   failure in the PR body, delete the file. Where the guard's logic is a pure function (the marker check, the
   chunk walk), a unit test with synthetic input pins it permanently too.

Out of scope: moving any file; the query-client stories (#1076 and later).

## Tasks (one implementer, me)

All in `frontend/`.

1. **ESLint layers.** Add `**/features/**`, `@/features/**` to the `lib` and `components` groups; new block for
   `src/features/**/*.{js,jsx}` (tests exempt) banning `pages` and `layouts`. Plant: `src/features/x/admin/Bad.jsx`
   importing `../../../pages/About.jsx`, and `src/lib/badFeature.js` importing `../features/x/thing.js`.
2. **`adminCopyScan.test.js`**: `adminFiles()` adds a recursive walk of `features/*/admin/**` `.jsx` (non-test).
   The walk lives in a small Node helper, `src/featureFiles.js` (`featureAdminFiles(src)`, unit-tested against a
   temp tree, empty folder included), because two test files share it and a test file must not import another.
   Plant `features/x/admin/CollectionTable.jsx` with an inline string.
3. **`adminFeedback.test.js`**: `FEATURE_ADMIN` files, full `feedbackGaps` and the `confirm` check. Plant a bare
   `role="alert"` and a `window.confirm(`.
4. **`check-entry-chunk.mjs`**: `QUERY_MARKERS`, `markerLeaks(file, read, markers)` (static-import walk), wired for
   the entry and `PUBLIC_CHUNKS`. Unit tests with synthetic chunks (direct, via another chunk, dynamic import
   ignored). An entry leak is reported once, not again through every route chunk that imports the entry. Plant:
   the marker string at the top of a lazy public page (Kitchen) and of an eager one (Home), build, run the check.
5. **`check-entry-chunk.test.mjs`**: source walk flags `features/*/admin/**`, `lib/adminQueries.js`, bare
   `@tanstack/react-query`; class-module scan reads `features/**`. Plant: an eager-reachable import of a
   `features/x/admin/` file and a `features/x/xClasses.js` that is in neither list.
6. **`classCollisions.test.js`** glob adds `./features/**/*Classes.js`. Plant a colliding class module there.
7. **Docs:** `frontend/CLAUDE.md` section: the tree, the rules, the lists keyed by path (`classSpacing` baseline,
   `closetStyle.test.js`, `designConsistency` `H1_ALLOWED` and eager lists, `adminCopyBaseline.json`,
   `ADMIN_CLASS_CHUNKS` / `PUBLIC_CLASS_MODULES`, `PUBLIC_CHUNKS` keys on file basenames so a route file never
   moves). `python3 scripts/docs-index.py write`.

## Accept

`npm run format:check`, `npm run lint`, `npm run typecheck`, `VITE_DAILY_SALT=local npm run knip`, full
`npm test`, `VITE_DAILY_SALT=local npm run build`, `node scripts/check-entry-chunk.mjs`,
`python3 scripts/docs-index.py check`. Every planted fixture fails its guard, and the PR body shows each failure
line; no fixture is committed (`git status` clean of `src/features/` before each commit). No route, title or
header change, so no smoke-check change.

## Risks

| Risk | Mitigation |
|---|---|
| A widened guard silently matches nothing | Each is shown failing on a planted file; the walks are tested against an empty or missing folder |
| The marker string changes in a later react-query | The marker test reads the installed package once #1076 adds it (noted for that story); for now it is checked against the published 5.108.7 build |
| Lint rule blocks a legitimate import later | The rules are the spike's agreed layers; a story that needs an exception changes the rule in review |

## Second opinion

Gemini plan gate (verdict "fix first", 10 findings); dispositions:

| # | Finding | Disposition |
|---|---|---|
| 1 | The built-chunk check had no planted fixture | Done: the marker planted in a lazy page (Kitchen) and an eager one (Home), real build, check fails; shown in the PR |
| 2 | `No QueryClient set` misses a bare `new QueryClient()` with no hook | Accepted: second marker `offlineFirst`, a literal in query-core's `QueryClient` class (`defaultQueryOptions`), checked in the 5.108.7 build and absent from today's dist |
| 3 | `adminDataStyle.test.js` and adminFeedback's named-file checks not listed | Accepted for the docs list; widening `closetStyle.test.js` stays out (it pins named files, the list says to update it on a move) |
| 4 | Bare-specifier ban misses dynamic, subpath, query-core | Dynamic and subpath already matched; `@tanstack/query-core` added. All three bans shown failing on fixtures |
| 5 | No fixture for components -> features | Done: third ESLint fixture; the components block has its own message for features |
| 6 | Walkers untested once fixtures go | Accepted: `src/featureFiles.js` unit-tested on a temp tree (missing folder, depth, exclusions) |
| 7 | `features/*/admin/**` misses a misfiled `Admin*.jsx` | Accepted: any `Admin*.jsx` under `features/` is included too |
| 8 | Class modules are not meant to move; simpler to forbid them | Rejected: the spike's story 2 widens the scans; supporting them costs one glob and one readdir |
| 9 | The confirm regex duplicates the ESLint ban | Rejected: kept for parity with the page check, which already does the same |
| 10 | Docs wording, `@` alias in vitest | Wording fixed (basenames), README and the Import layers line updated. The vitest `@` alias is pre-existing and out of scope |

## Finish review

- **Opus:** one Critical, fixed: the entry-leak dedupe compared chunk names, and Rollup names other chunks `index`
  too, so a vendor `index-*` chunk holding the query client would have been skipped. Now compared by file, with a
  unit case. Important, fixed: a non-admin component moved into `features/` keeps the component alert check
  (`featureFiles`). Minor, fixed: `adminOnlySource` counts a misfiled `features/**/Admin*` as admin; ESLint also
  bans the bare `features` barrel. Accepted as is: `QUERY_PACKAGE` reads raw text, so a comment naming the package
  is a (named, easy) false positive.
- **/code-review high:** five nits, all fixed (EXCEPTIONS wording, the Admin* definition, a misplaced JSDoc, README
  and comment wrapping).
- **Gemini final:** skipped, exit 5 (five-hour quota at 3%).
