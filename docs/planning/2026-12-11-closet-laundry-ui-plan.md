---
type: plan
status: done
kind: UI / UX
mode: auto
---

# Closet laundry: admin UI (#831)

Story 3 of epic #806. Design and decisions D3, D4, D6:
[`2026-12-10-closet-laundry-design.md`](2026-12-10-closet-laundry-design.md).

## Problem

The hamper and laundry-day routes exist (#830) and the planner skips hamper pieces (#829),
but nothing in the admin can put a piece in the hamper, show what is in it, or run a
laundry day. Week also hides "Wore this" on a day that is stale only because a piece is in
the wash, and has no words for `stale: "laundry"`.

## Scope

**In (frontend only):**
- "Needs wash" on each Today slot row, beside "Not today", and on the garment page (POST
  `/api/closet/garments/{id}/hamper` to set, DELETE to clear).
- A hamper badge on Closet tiles (and a note in the list view) and a hamper filter chip.
- "Did laundry (N)" on the Closet page, N = `counts.in_hamper`, with an Undo that posts
  `{ids, token}`.
- Week: "A piece is in the wash" on a stale day; Wore this stays on a today row whose only
  staleness is `laundry` (D4); a softer hint when a day's Build-around piece is in the hamper.
- A changelog bullet.

**Out:** thresholds and derived dirty (story 4), any backend change, the public site.

## Solution

```mermaid
flowchart LR
  Row[Today slot row] -->|Needs wash| H[POST hamper]
  H --> R[replan] --> S[row says what swapped, Undo]
  Garment[Garment page toggle] -->|POST / DELETE| H
  Closet[Closet page] -->|Did laundry N| L[POST laundry]
  L -->|token| T[toast: Undo]
  T -->|ids + token| U[POST laundry/undo]
```

## Decisions (my call)

- **Today's Needs wash saves, then plans again**, as the four answers do, so the row shows
  what replaced the piece. Undo deletes the hamper flag and plans again. It is a hamper
  write, not a feedback row, so it has no `feedbackId`; the status line's Undo is shown for
  either. It reuses the answer status line instead of a second control.
- **Needs wash is a fifth chip in the answer group**, second in order (right after Not
  today). The group's grid keeps its columns; the chip wraps to the next row where needed.
- **Garment page:** a pressed-state chip ("Needs wash", `aria-pressed`) above the form with a
  status line ("In the hamper since Dec 9" / "Last washed Dec 4"). Offered only for an
  active or packed piece, since the route 409s otherwise.
- **Closet tile badge** is a text pill ("In the wash") in the photo's bottom-left, repeated in
  the link's accessible name, so colour never carries it alone. The list view says "in the
  wash" in the trailing cell.
- **Filter:** an "In the hamper: N" chip in the extra toggles, shown while N > 0 or while
  pressed. It clears the status chip (it spans active and packed pieces) like Needs details.
- **Did laundry (N)** shows while N > 0, one tap, no confirm (D6, and lint bans
  `window.confirm`). The result is the Review-style toast with Undo and Dismiss, and the
  list is read again. No Undo is drawn when `token` is null.
- **A 409 on Undo** shows the route's `detail` as the page's own text (not `errorMessage`'s
  catalogue-lock wording) and drops the toast, as Review does. The helper lives in
  `lib/closetLaundry.js` and is shared by the garment toggle.
- **Week stale words:** "Out of date: a piece in it is in the wash." plus a pointer to wash
  it in time or swap. On a pinned day this line is the whole warning (the day stays pinned).
- **Locked piece in the hamper** (not stale, by design): Week reads the garments list once,
  quietly (a failure draws nothing), and a day whose `plan.lock` is in the hamper gets a
  softer note: "The piece you built this around is in the wash." No backend change needed.

## Tasks

1. `lib/closetLaundry.js` (+ test): `laundryRefusal(response)`, `washedWords(n)`,
   `undoneWords(restored, skipped)`, `hamperSince` line helpers. Tests: 409 detail wording,
   non-JSON 409 fallback, pluralised words.
2. `lib/closet.js` (+ test): `in_hamper` filter in `DEFAULT_FILTER`, `filterGarments`,
   `settleFilter`, `HAMPER_FILTER`, `hamperLabel`. Tests: only active/packed hamper pieces
   match; a status chip press clears it.
3. `GarmentTile` / `GarmentTable` (+ tests): badge, accessible name, list-view note.
4. `AdminCloset` (+ test): chip, Did laundry (N), toast, Undo, no Undo on null token, 409
   shown as the route's words, count follows a re-read.
5. `AdminGarment` toggle (+ test): POST sets, DELETE clears, hidden for listed/gone, a 409
   shows the route's words.
6. `AdminClosetToday` (+ test): Needs wash posts the hamper then plans again, the line says
   what swapped, Undo deletes and plans again, locked piece kept.
7. `closetWeek.js` / `AdminClosetWeek` (+ tests): `staleLine` for `laundry`; `woreTarget`
   keeps Wore this for `laundry` only, still hides it for the other stale labels; the locked
   hint.
8. Copy in `adminCopy.js`, classes in `closetClasses.js`, changelog bullet, Closet e2e mocks
   if a spec lists the garment shape.

## Ship notes

No migration. No backend change (routes, counts and `stale: "laundry"` are on main from
#829 and #830). The changelog bullet moves Home's visual baselines; those are updated
separately in CI/by the owner, not in this branch. Checks: lint, prettier, `npm test`,
production build. The admin e2e suite is not run here (it needs ports another session may
use).
