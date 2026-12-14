---
type: plan
status: done
kind: feature
mode: auto
---

# Closet laundry: wears-before-wash thresholds (#832)

Story 4 of epic #806. Design and decision D5:
[`2026-12-10-closet-laundry-design.md`](2026-12-10-closet-laundry-design.md) (D2 and D3 say
where "in the hamper" applies).

## Problem

Putting each piece in the hamper by hand is a chore the wear log could do.

## Scope

**In:** `closet_profile.wears_before_wash` and its validation; a derived "dirty" read in every
place the explicit flag counts; the Profile inputs; the garment page hint; a changelog bullet.

**Out:** any stored dirty state, backfills, per-piece thresholds, weights per kind of wear.

## Solution

```mermaid
flowchart LR
  P[closet_profile.wears_before_wash] --> H[derived_dirty]
  W[wears since last_washed_on] --> H
  H --> L[load_pieces / RULES laundry]
  H --> N[names_in_hamper, stale laundry]
  H --> S[swap refusal]
  H --> C[counts.in_hamper, GarmentOut.in_hamper]
  H --> D[POST /laundry, DELETE /hamper]
```

One helper, `closet_routes.derived_dirty(session, rows)`, reads the profile once and the wears
in one grouped query (`wears` joined to the garment's `last_washed_on`), and answers the ids
whose count has reached the category threshold. Every reader calls it; none stores the result.

## Decisions

- **D5 (yours):** dirty is derived at read time, never stored; a category with no threshold
  never goes in by itself; changing a threshold needs no backfill.
- **Strictly after (yours):** "since" means wears dated strictly after `last_washed_on`, so a
  wear on the laundry day counts as washed. With `last_washed_on` NULL, every wear counts.
- **DELETE on a derived piece (yours):** clearing `in_hamper_since` on a piece that would
  still be derived-dirty also sets `last_washed_on = owner_today()`, or the toggle could not
  turn it off.
- **Validation (my call):** keys must be garment categories; values whole numbers 1..30
  (JSON integers: not booleans, floats or strings); `null` drops a key; a missing key means no
  threshold. The stored value holds only the thresholds set, in category order.
- **Status (my call):** only active and packed pieces derive dirty (the `LAUNDRY_STATUSES` the
  explicit flag counts toward `counts.in_hamper`). The explicit flag still shows on any status.
- **`GarmentOut.in_hamper` (yours):** read-only boolean, explicit or derived, beside
  `in_hamper_since`, which stays the explicit stamp. The frontend switches badge, filter and
  the Did laundry count to it.
- **Wears counted (my call):** all wears dated after the last wash, with no upper bound, the
  same `wears` table the planner's history reads. `load_pieces`' `day` does not move it.
- **Laundry route locking (my call):** advisory lock first, as before; derived candidates are
  found, then the rows (explicit plus derived) are locked by id and the derived test is run
  again on the locked rows. No transaction is held across a slow call (#645): all of it is
  database reads and writes.
- **Undo (my call):** the saved record keeps `in_hamper_since: null` for a derived piece;
  restoring puts back NULL and the old `last_washed_on`, so the piece reads dirty again.
- **Review cards (my call):** `GarmentOut` on Review also gets the derived flag.

## Tasks

1. Plan doc (this file). Commit.
2. Migration `0039` and model column; `tests/test_migrations.py` pins it like 0038.
3. `ProfileOut` / `ProfileFields` / `apply_profile_fields` / `profile_out`; tests: round trip,
   default `{}`, unknown key 422, 0, 31, 2.5, "3", true are 422, null drops the key.
4. `derived_dirty` and its use in `load_pieces`, `names_in_hamper`, swap, `garment_out` /
   `_one_out` / list / review, `counts.in_hamper`. Tests: N-1 clean, N dirty, NULL
   `last_washed_on`, same-day wear after a wash, no threshold, a planner that skips it, Week
   `stale: "laundry"`, Today unpin, swap 422, counts, `in_hamper` on GarmentOut.
5. `POST /laundry`, undo, `DELETE /hamper`. Tests: derived pieces washed and restored, DELETE
   on a derived piece, DELETE on an explicit-only piece leaves `last_washed_on` alone.
6. Response-model and route tests where affected.
7. Frontend: badge, filter and Did laundry count read `in_hamper`; Profile inputs per category;
   garment page hint. Tests for each; changelog bullet under `## 2026-12-11`.
8. `backend/CLAUDE.md` Laundry routes and any paragraph the rule changes.
9. Checks, plan `status: done`, push to `832-laundry-thresholds`.

## Ship notes

Migration 0039, additive: one column (`closet_profile.wears_before_wash`, JSONB, NOT NULL,
server default `'{}'`). No rewrite, no backfill; old code never reads or writes it. Until a
threshold is set nothing changes: every category reads "no threshold". Admin-only routes, so
smoke's private-key check is unaffected.

**First-threshold rollout.** `last_washed_on` is NULL on every existing garment, so the first
threshold counts every wear a piece has ever had and most pieces of that category read as in the
wash at once (D5 rules out storing a baseline). The Profile help says so, and after a save that
sets a threshold on a category that had none the page shows "N pieces now count as in the wash"
(`counts.in_hamper`) with a link to the Closet, where one tap on Did laundry stamps them all
(Undo is there too). Do that straight after setting the first numbers: until then the week's
projected rows naming those pieces read stale and today's pinned row is unpinned.

**Follow-ups from review.** `GarmentOut.wears_since_wash` (null without a threshold) feeds the
confirm that precedes taking a derived-only piece out of the wash on the garment page ("Mark it
washed today? It has N wears since its last wash."); a piece with an explicit stamp keeps the plain
toggle. Today's Needs wash on a piece already in the wash makes no hamper write.
