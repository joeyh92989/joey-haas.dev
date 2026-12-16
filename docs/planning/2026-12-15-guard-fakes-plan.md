---
type: plan
status: done
pr: 1171
issue: 1164
epic: 961
kind: test
mode: auto
---

# Backend arch: wire the #645 guard into the source and client fakes (#1164)

Epic #961. Follow-up to the global guard (#1100, PR #1161, `2026-12-15-transaction-guard-design.md`).

## Goal

12 of the 19 `release_transaction` sites run only behind test fakes that replace the source or client
layer, so the global guard never sees an outbound call there. Make those fakes call
`check_no_open_transaction` at their outbound-call point, prove it by mutation, and widen the narrowed note
in `backend/CLAUDE.md`.

## Scope

Test-only. No production code, no change to `tests/transaction_guard_support.py` unless a fake cannot call it.

| Group | Sites | Production lines |
|---|---|---|
| closet_routes | 1 | `closet_routes.py` photo upload decode |
| comics_routes | 4 | `_create` (2), refresh (2) |
| items | 3 | enrich batch, refresh-all, single refresh |
| intake | 4 | `isbn_route`, `link_import`, `seed_import`, `routes` photo decode |

## Tasks

1. Find the fake each site's tests use; add `check_no_open_transaction("<name>")` at its outbound point.
2. Mutation run: per site, no-op the `release_transaction` call locally; a test must fail with the guard
   message; revert. Results recorded below.
3. Widen the note in `backend/CLAUDE.md` once all 19 sites are covered.

## Mutation results

All 12 sites: `release_transaction` no-oped locally, targeted tests run, then reverted (never committed).
Every site fails at least one test with the guard message. Sites 3, 5 and 10 swallow the error in the
route or task, so the guard's message shows as teardown errors from the autouse fixture.

| # | Site | Result |
|---|---|---|
| 1 | closet_routes photo decode | 3 failed (convert_upload) |
| 2 | comics `_create`, before fetch | 3 failed (FakeComicVine.fetch) |
| 3 | comics `_create`, before sync | 3 teardown errors (fetch_issue_page) |
| 4 | comics refresh, before fetch | 1 failed |
| 5 | comics refresh, before sync | 1 teardown error |
| 6 | items enrich batch | 3 failed |
| 7 | items refresh-all | 7 failed |
| 8 | items single refresh | 1 failed |
| 9 | intake isbn_route | 7 failed |
| 10 | intake link_import | 12 failed, 9 errors |
| 11 | intake seed_import | 11 failed |
| 12 | intake routes photo decode | 8 failed |

## Second opinion

Second opinion: not run (weekly budget 11%). Test-only, not high-risk.
