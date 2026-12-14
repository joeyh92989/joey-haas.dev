---
type: design
status: done
kind: fix
mode: auto
---

# Keep admin class modules out of public route chunks, 2026-12-04

## Problem

#727: the built public item page chunk (`Item-*.js`, `/shelf/<slug>/`) statically imports
`adminDataClasses`, `closetClasses` and `adminShelfClasses`, so every visitor to an item page
downloads admin-only styling modules. Found while verifying #706, the same leak in `NowPlaying`.

Traced (2026-12-04): `Item.jsx` → `components/PlaythroughTable.jsx` → `adminDataClasses.js` →
`closetClasses.js` + `adminShelfClasses.js`. `Item.jsx` renders the table read-only;
only `AdminItem.jsx` passes `editable`, and the classes from `adminDataClasses` are used by the
editing parts (`EditableRow`, `AddPast`). `Item.jsx`'s other admin-named imports
(`adminFormClasses.js`, `adminPageClasses.js`) import nothing.

## Scope

**In:** #727: the item page chunk, and a build guard for public route chunks.

**Out:** the visual or behavioural design of the playthrough table; other admin chunks.

## Solution

```mermaid
flowchart LR
  Item[Item.jsx public] --> PT[PlaythroughTable.jsx read view]
  AdminItem[AdminItem.jsx] --> PE[PlaythroughEditor.jsx edit rows + add form]
  PE --> PT
  PE --> ADC[adminDataClasses.js] --> CC[closetClasses.js]
```

- Split the editing parts out of `PlaythroughTable.jsx` into an admin-side module (for
  example `PlaythroughEditor.jsx`, imported only by `AdminItem.jsx`). The public table imports
  nothing that reaches `adminDataClasses`, `closetClasses` or `adminShelfClasses`. How the
  editor reuses the table (slots/render props, or wrapping) is the implementer's call; the
  markup both pages render stays the same.
- Build guard: extend `frontend/scripts/check-entry-chunk.mjs` (already a CI step after the
  build) or add a sibling script wired into the same CI step, which fails when a public route
  chunk statically imports an admin class chunk. Public route chunks: at least `Item`, `Games`,
  `Comics`, `Home`, `Next`, `MonthInReview`. Admin class chunks: `closetClasses`,
  `adminDataClasses`, `adminShelfClasses`. Unit-test the parsing function like the existing
  script's exports are tested. Show it failing on today's `main` build.

## Decisions and tradeoffs (my calls, auto mode)

- **Split the component, do not move the class strings.** The strings are built from
  `btn()` and `ACTION`, which live in the admin modules; copying them into a public module would
  fork the admin look.
- **A built-chunk check, not only a source grep.** The leak was two hops away from the page;
  only the chunk graph sees that. If a listed public chunk legitimately needs one of them (for
  example `Next`), the check reports it and this PR either fixes it the same way or lists it as
  a known exception with an issue, never silently.
- No changelog entry: nothing a visitor sees changes.

## Sources

- #727, #706 (PR #724).
- `frontend/scripts/check-entry-chunk.mjs`, `.github/workflows/ci.yml:242`.
- `docs/learnings.md` 2026-11-18: a guard must be shown failing with the guard removed.

## Smoke check

None: no titles, headers or routes change.

# Plan

## Task 1: split the playthrough editor

- Files: `frontend/src/components/PlaythroughTable.jsx`, new `PlaythroughEditor.jsx` (name is
  the implementer's), `frontend/src/pages/AdminItem.jsx`, their tests.
- Acceptance: `PlaythroughTable.jsx` imports nothing that imports `adminDataClasses`;
  `AdminItem`'s add/edit/delete playthrough behaviour and tests are unchanged; the public item
  page renders the same table.

## Task 2: public chunk guard

- Files: `frontend/scripts/check-entry-chunk.mjs` (or a sibling + `ci.yml`), its test.
- Acceptance: fails on a build of `main` before task 1 (record the output), passes after; covers
  the chunks listed above; exceptions, if any, are named with an issue number.

## Ship notes

No migration. Frontend only.
