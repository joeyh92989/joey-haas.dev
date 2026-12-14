---
type: design
status: done
kind: fix
mode: auto
---

# Gap finder counts one plan per day (#901)

## Problem

The Insights gap finder (`read_gaps`, `backend/closet_insights_routes.py`) counts every
`outfit_plans` row in its 90-day window. A day can hold several rows (`OutfitPlan` key is
`(day, occasion, bike)`), so one day counts more than once.

Research (2026-12-13) found two sources, both by design:
- **Override rows.** `PUT /days/{day}` that changes the occasion or bike leaves the old-key row
  (`_set_override`, `closet_today_routes.py`), on purpose: lifting the override puts it back
  (`_current` docstring, #680).
- **Chip rows.** The nightly job plans every weekly chip for tomorrow and `POST /plan` with another
  chip stores its own row; Today paints whichever chip is pressed from a stored row.

So rows are not pruned; the read picks one per day.

## Scope

In: `read_gaps` and its tests. Out: pruning or changing any writer; other readers (week, Today,
queue already pick by key); the rest of Insights.

## Solution

Per day in the window keep exactly one row:

1. the row whose `state` is WORN, if any (latest `planned_at` if more than one);
2. else the row whose `(occasion, bike)` equals `effective(profile, override, day)`
   (`closet_today_routes.py`, the rule the week view and Today use);
3. else the row with the latest `planned_at`.

Overrides for the window load in one extra query and the profile in another, so the statement count
stays constant (the existing statement-count test is updated by the new constant, not removed).

```mermaid
flowchart LR
  rows[rows for day] --> w{any WORN?}
  w -- yes --> keepW[keep latest WORN]
  w -- no --> e{row at effective key?}
  e -- yes --> keepE[keep it]
  e -- no --> keepL[keep latest planned_at]
```

## Decisions and tradeoffs

- **Joey's call (2026-12-13):** worn, else effective, else latest. A worn row is what really
  happened; the effective key matches every other reader; the last fallback keeps a day from
  vanishing when the weekly pattern changed since (the profile is current, not historical).
- De-duplicate in the read, not prune on write: pruning would break override undo and chip
  switching, and nothing else needs the extra rows gone.
- Reuse `effective` / `load_override` rather than re-deriving defaults, so the rule cannot drift.
  If importing from `closet_today_routes` creates a cycle, move the pure helper to a shared module
  rather than copying it.

## Sources

- `backend/closet_insights_routes.py` (`read_gaps`, `GAP_DAYS`)
- `backend/closet_today_routes.py` (`effective`, `defaults_for`, `load_override`, `_current`,
  `_set_override`, `store`)
- `backend/models.py` (`OutfitPlan`, `OutfitPlanState`)
- `backend/tests/test_closet_insights.py` gap-finder section

## Open questions

None.

## Smoke check

`smoke.sh` checks `GET /api/closet/insights` unauthenticated → 401 only; unaffected.

## Plan

### Task 1: one plan per day in read_gaps

Files: `backend/closet_insights_routes.py`, `backend/tests/test_closet_insights.py` (and a shared
helper module only if an import cycle forces it).

Acceptance criteria (each new test seen failing on the old code first):
- Two rows for one day (an override flipped `bike`), neither worn: only the effective-key row
  counts.
- Two chip rows for one day, one WORN: only the worn row counts.
- Rows for a day where none matches the effective key and none is worn: the latest `planned_at`
  counts, once.
- Existing gap-finder tests still pass; the statement-count test passes with its constant updated
  by at most one query.
- `./.venv/bin/pytest tests/test_closet_insights.py` (one run per checkout),
  `ruff check .` and `ruff format --check .` from `backend/` pass.

## Ship notes

No migration.
