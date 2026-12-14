---
type: plan
status: done
kind: fix (test only)
mode: auto
---

# Plan job deadline test is timing-sensitive (#885, epic #366)

## Problem

`test_a_plan_job_call_is_cut_off_at_the_deadline` failed once on CI with
`assert 0 == 1` (`len(provider.calls)`): the call never started.

## Cause (confirmed by reading the code, not reproduced)

The test sets `JOB_DEADLINE_S = 0.2` and `MIN_CALL_SECONDS = 0`. `_plan_tomorrow` takes
`deadline = time.monotonic() + 0.2` before it loads the profile and plans the first chip.
`rank`'s `out_of_time()` skips the call when `deadline - time.monotonic() < 0`, so if the
reads between the two take over 0.2 s on a loaded runner, the call is skipped and
`provider.calls` stays empty. That is the observed failure exactly.

## Fix (my call)

Freeze the clock the deadline arithmetic reads, not the event loop: monkeypatch
`closet_today_routes.time` with an object whose `monotonic()` returns a constant
(`time` is used in that module only for `monotonic`; check before relying on it). Then
`out_of_time()` is always false and `left` is always exactly `JOB_DEADLINE_S`, so the call
always starts and `asyncio.wait_for(..., timeout=0.2)` (the loop's real clock) cuts the
5 s sleep off. The assertions stay as they are. No production code changes.

Alternatives rejected: a longer deadline (still a race, only rarer, and slower); injecting
a clock into the router factory (production change for a test).

## Tasks

1. Change the test as above, with a one-line comment saying why the clock is frozen.
2. Prove it: temporarily add `await asyncio.sleep(0.3)` at the start of `_plan_tomorrow`
   locally (do not commit), show the OLD test fails and the NEW one passes, then remove it.
3. Run `tests/test_closet_today.py` (with `-n 4` as CI does), ruff format/check.

## Ship notes

Test only; no migration, no smoke change.
