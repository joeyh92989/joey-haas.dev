---
type: design
status: done
kind: fix
mode: auto
---

# Keep closetClasses out of the public Next chunk, 2026-12-04

## Problem

#729: the built `Next-*.js` chunk (public What's next page) statically loads
`closetClasses-*.js` through `WrapUpSheet` (and `RecommendationCard` and `SwapSheet` share the
pattern, for `PlayNext`). They import `btn` / `chipBtn` from `components/closetClasses.js`. The
#727 build guard (`frontend/scripts/check-entry-chunk.mjs`) lists `Next: ['closetClasses']` as
its one known exception.

## Scope

**In:** #729: the `btn`/`chipBtn` helpers' home, the three sheets' imports, the guard's
exception. **Out:** the ~30 closet components that import from `closetClasses` (unchanged).

## Solution

- `btn` and `chipBtn` (and their `TAP` and `VARIANTS`) are plain strings over the public
  `ui/button-variants.js`. Move them to a public module (e.g. `components/ui/button-looks.js`);
  `closetClasses.js` re-exports them so its importers do not change.
- `WrapUpSheet.jsx`, `RecommendationCard.jsx`, `SwapSheet.jsx` import `btn`/`chipBtn` from the
  public module. If any of them needs something else from `closetClasses`, report it.
- `EXCEPTIONS` in `check-entry-chunk.mjs` becomes empty; add `PlayNext` to `PUBLIC_CHUNKS` if it
  is a public route.

## Decisions (my calls, auto mode)

- **Move and re-export**, not rewrite every importer: one source of the look, smallest diff.
- No changelog entry: nothing a visitor sees changes.

## Smoke check

None.

# Plan

## Task 1

- Files: `frontend/src/components/closetClasses.js`, new public module, `WrapUpSheet.jsx`,
  `RecommendationCard.jsx`, `SwapSheet.jsx`, `frontend/scripts/check-entry-chunk.mjs`, tests.
- Acceptance: class strings identical (a test compares the re-export and the new module);
  `EXCEPTIONS` is empty and `node scripts/check-entry-chunk.mjs` passes after a build; it fails
  if a sheet's import is pointed back at `closetClasses`.

## Ship notes

No migration. Frontend only.
