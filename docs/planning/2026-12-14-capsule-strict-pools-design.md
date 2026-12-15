---
type: plan
status: done
issue: 1143
pr: 1145
epic: 814
kind: fix
mode: auto
---

# Capsule cover uses strict pools, relaxes only an empty day (#1143, epic #814)

Amends rules 3 and 4 and D1 of [`2026-12-14-closet-capsule-solver-plan.md`](2026-12-14-closet-capsule-solver-plan.md)
(#845) and D1 of [`2026-12-10-closet-packing-design.md`](2026-12-10-closet-packing-design.md).

## Problem

`closet_trip._build_day` takes each slot's pool from `closet.slot_pool`, which relaxes rules until
the pool holds `MIN_POOL` (3) pieces. Set cover then runs over those relaxed pools, so a capsule
can pick a piece that fits a day only after relaxation, even when a piece that fits that day
strictly is in the closet. Repro (from the issue): one event day plus several weekend days; the closet holds one formal and one
casual pair of shoes, and the solver packs only the casual pair for the event day. Relaxation widens a
short pool, so a pair can enter a day's pool only after relaxation and win the cover. The exact formality
values that reproduce it are pinned in Task 1 (the result depends on the occasion bands). Seen in the PR #1141 finish
review.

## Scope

- In: `backend/closet_trip.py` (pool choice), a `min_pool` parameter on `closet.slot_pool` and `_relax`, tests,
  the #845 plan doc, `backend/CLAUDE.md`.
- Out: `make_plan`, `candidates`, `slot_fallback` and the Swap sheet (they keep relax-to-3); routes (#846).

## Solution

For the set-cover slots (bottom, shoes, mid, outer) per day: take `closet.slot_pool` with a new
`min_pool` argument set to 1. A non-empty strict pool is returned as is, with no steps; an empty one
relaxes one step at a time and stops at the first step that yields a piece. Ranking and the
`DayPlan.relaxed` record are unchanged, so a relaxed day is marked, and only a day with no strict fit
is relaxed. Tops keep today's relax-to-`MIN_POOL` pool (see D3).

```mermaid
flowchart LR
  S["slot_pool(min_pool=1)"] -->|strict pool non-empty| R[rank, cover]
  S -->|empty: relax to first piece| R
  S -->|steps| M[DayPlan.relaxed]
```

## Decisions (my call, auto)

- **D1 (amended):** strict pools first, relax only an empty strict pool (option a from the issue).
  Option b (keep relax-to-3, document) rejected: it packs pieces wrong for the day the trip is
  planned around.
- **D2:** `closet.slot_pool(..., min_pool=MIN_POOL)` gains a `min_pool` parameter (also on `_relax`),
  default unchanged, so `candidates`, `slot_fallback` and the Swap sheet keep relax-to-3. The solver
  passes 1. Why not a separate strict helper plus `slot_pool` on empty: that relaxes an empty day all
  the way to 3 pieces and admits more pieces than the day needs (Gemini plan gate, finding 3).
- **D3:** only the set-cover slots use `min_pool=1`. Tops are chosen one per day from distinct pieces
  (`_tops`), so a one-piece strict top pool would force re-wearing a dirty top where relaxing to 3
  gives a fresh one. Tops are out of scope for the issue (Gemini finding 4).
- **D4:** a piece whose formality sits in both occasions' bands (every band includes 3, so `weekend`
  1-3 and `event` 3-5 overlap at 3) fits both strictly and may cover both; that is the rules working,
  not a bug. The test uses shoes at formality 2 and 4, none at 3 (Gemini finding 2).
- Tie-break unchanged: most uncovered days, tagged, summed score, `name.lower()`, id.
- Consequence: `DayPlan.relaxed[slot]` for a cover slot appears only when its strict pool was empty
  (before, also when the pool held 1 or 2). Capsules may grow slightly where rules are tight; that is
  the intended trade.

## Tasks

1. **Failing test first** (`backend/tests/test_closet_trip.py`): `occasion="event"` for one day and
   `"weekend"` for three; shoes at `formality=2` (casual) and `formality=4` (formal), no formality-3
   shoes (check `closet.OCCASION_FORMALITY` for the bands and confirm the test is RED on today's code for
   the right reason, packing only one pair). Assert both pairs pack, the event day wears the formal pair
   and is not relaxed, the weekend days wear the casual pair, and `CapsuleItem.days` splits 1 / 3.
2. Add `min_pool` to `_relax` and `slot_pool` (default `MIN_POOL`); in `_build_day` pass `min_pool=1`
   for slots in `COVER_SLOTS`. More tests: an empty-strict-pool day is relaxed, marked in `relaxed`, and
   relaxed only as far as the first piece; a top slot still relaxes to 3; `slot_pool(min_pool=1)` unit
   test in `test_closet.py` (or `test_closet_funnel.py`) that a non-empty strict pool returns no steps. Re-check
   `test_a_tagged_piece_goes_first_on_a_tie` (was `..._with_a_better_summed_score`) still exercises the tagged tie-break
   (Gemini finding 5) and fix the setup if it went vacuous. Update `slot_pool` and `plan_trip` docstrings.
3. Docs: rule 3 and 4 wording (plus a short amendment note, status stays done) in the #845 plan doc, D1 in
   the design doc, and the `backend/CLAUDE.md` "Trip capsule solver" bullet.

Acceptance: the event-day test passes; `pytest backend/tests/test_closet_trip.py backend/tests/test_closet.py
backend/tests/test_closet_funnel.py backend/tests/test_physical_imports.py` green; `ruff check` and
`ruff format --check` clean; pyright clean on the touched files.

Ship notes: no migration; pure code, no route uses the solver yet. Smoke check: none (no deployed surface).

## Second opinion

Plan gate, `gemini-4-carbon-medium`, conversation `2f4bef6e-d6f3-42d4-b11c-2e4436ae26aa`. Verdict: fix first.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Repro prose and test setup underspecified (occasion name, formality values) | Critical | accepted: Problem reworded, Task 1 pins `event`/`weekend` and formality 2 and 4, must be seen RED |
| 2 | A formality-3 piece is strict for both occasions | Critical | accepted as documented behavior (D4); not a code change |
| 3 | Relax-to-3 on an empty day over-relaxes; strict helper is extra API | Important | accepted: D2, `min_pool=1` replaces `strict_slot_pool` |
| 4 | Strict top pools force dirty-top repeats | Important | accepted: D3, tops keep relax-to-3 |
| 5 | Tagged tie-break test may go vacuous | Important | accepted: Task 2 re-checks it |
| 6 | No direct unit test of the new pool API | Minor | accepted: Task 2 adds one |
| 7 | Wrong rule number, missing docstrings | Minor | accepted: rules 3 and 4, docstrings in Task 2 |
| 8 | Acceptance pytest glob too wide, omits purity gate | Minor | accepted: explicit file list |

## Final review

Opus whole-branch review (dispatched from Sonnet). Verdict: ready to merge, no Critical or Important findings.

1. "First piece" wording was inaccurate: accepted, reworded to "only until it holds a piece (the first relax step that adds one)".
2. Stale test name `test_a_tagged_piece_beats_an_untagged_one_with_a_better_summed_score`: accepted, renamed to `test_a_tagged_piece_goes_first_on_a_tie`.
3. Stale scope line ("one new public helper"): accepted, fixed.
4. The top-slot test could also assert the pool size reached `MIN_POOL`: noted. The test already fails if tops get `min_pool=1` (mutation-checked).

Gemini final review: skipped, the branch is not B-tier (2 code files, no auth, secrets or infra).

## Sources

Issue #1143; PR #1141 body ("Left for a design call"); `backend/closet.py` `slot_pool`, `_relax`.
