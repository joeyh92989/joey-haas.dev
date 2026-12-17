---
type: plan
status: done
issue: 1217
epic: 962
pr: 1227
kind: fix
mode: auto
---

# Fix the flaky AdminLayout reads test (#1217)

## Problem

`src/layouts/AdminLayout.reads.test.jsx > returning to a page` failed twice in CI (runs 50117062694 and
50144896110), in two different tests, each with `expected 2 to be 1` after about 10 s. The frontend tree
was unchanged between a green and a red run, so the cause is timing.

## Root cause

The test's `visit()` returns as soon as the nav renders, while the first `/api/items` read (started by
Home) is still in flight. The next step, `go jobs`, unmounts Home's observer. `readJson` passes the
query's `AbortSignal` to `fetch`, so react-query cancels the in-flight query when its last observer
leaves, and Jobs' mount reads again: the count goes from 1 to 2. The 10 s is `asyncUtilTimeout` in
`src/test-setup.js`: `waitFor(items === 1)` can never succeed once the count is 2.

It is a race between the fetch mock resolving (a microtask) and the click, so it needs a loaded
runner. Evidence: with a 150 ms delay in the mock only inside `visit()`, the same file fails
deterministically (`expected 3 to be 1`, `expected 1 to be 2`). Six CPU burners and 12 runs did not
fail locally (0/12), so the failure needs the CI runner's scheduling.

Not a production bug: cancelling an in-flight read when the page that asked for it unmounts, then
reading again for the next page, is react-query's designed behaviour, and the tests assert the
settled-state contract (a fresh read is reused within 30 s).

## Fix

In `visit()`, after the nav renders, wait for the client to be idle
(`await waitFor(() => expect(client.isFetching()).toBe(0))`) before returning, so the test only
navigates once the first reads have settled. Read counts stay asserted exactly; no timeout changes.

## Verification

- Same file with the 150 ms delay probe (temporary, not committed): fails before, passes after.
- 12 runs under 6 CPU burners: 0/12 before and after.
- Frontend unit tests, lint, typecheck, knip, prettier, build.
