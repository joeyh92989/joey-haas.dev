---
type: plan
status: done
issue: 836
pr: 1167
epic: 808
kind: UI/UX feature (frontend)
mode: auto
---

# Closet looks: save and apply looks in the admin (#836, epic #808)

Design: `docs/planning/2026-12-10-closet-looks-design.md`, decisions D1, D2 and D5. The
backend (saved looks tables, CRUD, apply) shipped in #835 (PR #1134); the More sheet and
History in #834 (PR #1148). This story is frontend only: no migration, no backend change.
The repo is public, so tests and fixtures use made-up garment names only.

## Goal

The owner can save the outfit on Today or on a Week day as a look, see the saved looks on
a Looks page reached from the Closet More sheet, rename or delete one, and apply one to
today or a chosen day. A look with a piece that is packed, listed or gone shows that piece
greyed with its status and cannot be applied.

## Design

Three directions were mocked in `docs/planning/mockups/2026-12-15-closet-looks-ui/`.
**Direction A, "Ledger and sheets", is the chosen one.** The mockups are local only: the
folder is gitignored and is disposable once the UI exists.

- **Looks page** (`/admin/closet/looks`): History's row pattern (name as the row's `h2`,
  occasion and piece count, swatches and names), with Apply and Edit at the end of the row.
  Reached from the Closet More sheet (Profile, History, Looks, Trips) and the desktop page
  list.
- **Three sheets**, each shaped like `HistoryEditorSheet` (`Sheet`, `swap-sheet` look):
  Save this look (name, optional occasion, by bike), Edit look (the same fields; Delete
  with an inline `ConfirmDelete`, "Delete for good" / "Keep it") and Apply (a day picker).
- **Save this look** sits on Today (beside Wore this, and in the worn line), and on a Week
  day (open day and worn day). It saves the pieces on screen: on a worn day, what was worn.
- **Unavailable piece**: dimmed swatch with a dashed edge and the status in words (Packed,
  Listed, Gone) beside the name. Apply is `aria-disabled` and described by the reason line.
- **After an apply**: a status line, "Applied ... and pinned it", with a link to the day
  (Today, or the Week open on that day).
- **Empty**: "No saved looks yet." / "Save an outfit from Today or a Week day with Save this
  look." / Go to Today.
- No new visual language: existing classes (`closetCard`, `WEEK_*`, `HISTORY_*`,
  `OutfitSwatches`, `btn()`, `chipBtn`) and tokens only. Copy follows `docs/voice.md`: plain,
  sentence case, no exclamation marks, typographic apostrophes; it lives in
  `content/adminCopy.js` (`closetLooks`).

## Decisions

- **No undo after an apply.** The day was replaced and pinned on purpose; the Week's own
  controls (swap, Unpin, Redo this day) are the way back. The apply sheet says the day's
  outfit is replaced, so the owner knows before pressing.
- **A look with a gone (or packed, or listed) piece cannot be applied.** The server refuses
  it with a 422; the UI never offers it. Delete is the way out (and Edit's rename still
  works). Replacing a piece inside a look is out of scope (backend `PATCH` takes `garments`;
  a later story).
- **Day range**: today up to the Week's `edit_until` (today + 14, the route's own window),
  read with `GET /api/closet/week` one week at a time. Past days are not listed. A worn day
  and a day with no plan are listed but disabled, each with its reason; a pinned day is
  allowed and says applying replaces its outfit.
- **Edit sheet fields**: `PATCH /looks/{id}` accepts `name`, `occasion` and `bike`, so the
  sheet edits all three (an explicit null clears the occasion). It never sends `garments`.
- A look's occasion and bike are tags, not limits (backend note): they do not restrict the
  day picker.
- A piece in the wash (`in_wash`) is shown as a note, never blocking in the list. The apply
  route refuses a washed piece unless it is the plan's lock, so that 422 is shown as the
  server's message.
- Today's unsaved photographed piece (`transient`) cannot be in a look: Save this look is
  disabled with the reason until it is saved to the closet.
- A look needs top, bottom and shoes (server rule). Save is disabled with the reason when
  the outfit on screen lacks one.

## Backend

None needed. Everything the UI needs is in `LookOut` (`id`, `name`, `occasion`, `bike`,
`last_applied_on`, `garments[{slot,id,name,status,image,primary_hex,available,in_wash}]`,
`available`). If the build finds a missing field, it is recorded under Review.

## Tasks

1. [x] `lib/closetLooks.js`: calls (`loadLooks`, `createLook`, `updateLook`, `deleteLook`,
       `applyLook`), `lookGarments(tiles)`, `statusWord(piece)`, `unavailable(look)`,
       `unavailableReason(look)`, `applyDays(weeks, today)`, `defaultName(entry)`. Red-first
       vitest.
2. [x] Copy (`adminCopy.closetLooks`) and classes (`LOOK_*` in `closetClasses.js`).
3. [x] `LookPieces` (swatches and names, dimmed and dashed when unavailable) and
       `LookFields` (name, occasion chips, By bike).
4. [x] `SaveLookSheet`, `EditLookSheet`, `ApplyLookSheet` with tests.
5. [x] `AdminClosetLooks` page, route, More sheet entry and desktop page list
       (`adminAreas.js`, `App.jsx`, their tests).
6. [x] Save this look on Today and on Week days.
7. [x] e2e: `STATES` and mocks for Looks, beside the other closet states. Playwright runs
       only where the environment can.
8. [x] Changelog entry, `frontend/CLAUDE.md`, `frontend/README.md` if it lists the pages.
9. [x] Lint, prettier, typecheck, full vitest; docs index; push the branch.

## Test plan

Red first, one behaviour at a time: the lib's pure helpers and the calls (status mapping,
bodies), each sheet (fields, validation, focus, errors, the disabled reasons), the page
(list, empty, load failure, status line, unavailable piece, Apply aria-disabled and
described-by), nav (`adminAreas.test.js`, `AdminShell.test.jsx`, `App.test.jsx`), Today and
Week (button shows, opens the sheet with the right pieces, worn state, transient disabled).
`closetStyle.test.js` pins the new files off the legacy `.btn` classes.

## Ship notes

Changelog: this story adds an entry under the newest heading. No smoke check (admin only).
No migration.

## Review

- Verified: eslint, prettier, typecheck, knip and the full vitest run (6197 tests) pass.
  Playwright was not run here (the admin suite needs a built site, local Postgres and
  browsers); the Looks routes and four sheet states are added to `admin-closet.spec.js`
  and `closet-mocks.js` for CI.
- Backend: nothing missing. `PATCH /looks/{id}` takes `occasion` and `bike`, so Edit
  changes them. `LookOut.garments[].available` and `status` give the unavailable words.
- Uncertain: the apply route refuses a piece in the wash (422), while `LookOut.available`
  does not count the wash. The list shows "(in the wash)" and leaves Apply on; the sheet
  shows the server's reason. A recorded outfit on Today that is not the lead and holds a
  piece the page does not know is saved with a bare slot name for that piece.
- Changelog: added a bullet under the existing 2026-12-15 heading, so Home's date (and its
  visual baselines) do not move.
