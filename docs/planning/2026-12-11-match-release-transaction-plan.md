---
type: plan
status: done
kind: fix
mode: auto
---

# Match this releases its transaction before the tag call (#841)

Story of epic #812. Design: [`2026-12-10-closet-fit-check-design.md`](2026-12-10-closet-fit-check-design.md).

## Problem

`POST /api/closet/match` (`backend/closet_today_routes.py`, `@router.post("/match")`)
reads the profile and the day override, then makes the `closet_tag` model call with the
transaction still open. `backend/CLAUDE.md` "Slow external calls hold no transaction
(#645)" forbids that: a slow model call would pin a pooled connection and any row locks.

## Scope

**In:** release the transaction (`db.release_transaction(session)`) after the reads and
before the tag call; a probe in `backend/tests/test_no_transaction_across_slow_calls.py`.
**Out:** any other change to Match this (the fit-check stories #842-#844 come later).

## Decisions (my call, auto mode)

- Follow the existing pattern other routes in that probe file use; no new helper.
- Anything read before the release and used after it must be plain values (profile_out,
  override fields), not ORM instances that would lazy-load on a closed transaction.

## Tasks

1. **Probe first (TDD).** Add a `/match` case to
   `test_no_transaction_across_slow_calls.py` mirroring an existing route's probe; run it
   and see it fail on `main`'s code.
   Accept: the new test fails before the fix.
2. **Fix.** Call `release_transaction` between the reads and the tag call in `/match`.
   Accept: the probe passes; `tests/test_closet_*match*` (whatever exercises `/match`;
   find with `grep -l '/match' backend/tests`) pass unchanged.
3. **Preflight.** `cd backend && ./.venv/bin/pytest tests/test_no_transaction_across_slow_calls.py <match tests>`,
   ruff as CI runs it.

## Ship notes

No migration. Admin-only route: no smoke change, no changelog entry (internal fix).

## Smoke check

None.
