---
type: design
status: done
pr: 1161
issue: 1100
epic: 961
kind: feature
mode: auto
---

# Backend arch: global #645 transaction guard in conftest.py (#1100)

Epic #961, story 2 of 22. Refines #986 (first criterion). Source: spike findings, story 2. Independent of
packaging. Branched from the #1099 branch (PR #1159 was not merged yet); rebase onto `main` once it lands.

## Goal

Today each #645 test (`test_no_transaction_across_slow_calls*.py`) wraps its own session factory. A route
added tomorrow that forgets `release_transaction` stays green. Make the rule global: any test in which a
session is `in_transaction()` while a stubbed HTTP or model call runs fails.

## Design

- An autouse fixture in `tests/conftest.py` records every `AsyncSession` created during the test (a
  `WeakSet`, via a patched `AsyncSession.__init__` or session-maker wrapper) and wraps the call seams the
  suite stubs: the model providers' `complete*` entry points and the outbound HTTP chokepoint
  (`http_pool` clients / `httpx.AsyncClient.send`), at the lowest layer the stubs still pass through. The
  implementer must verify, per seam, that the existing fakes reach it; where a fake replaces the whole layer
  the guard also exposes a `check_no_open_transaction()` helper those fakes can call (used by the
  existing probes, replacing their private `Recorder`).
- Only sessions opened by app code count: a session the test itself holds open while it calls a route is the
  test's business (decided by who created the session, not by the session's state alone).
- Violation raises `AssertionError` naming the call and the session's creation site.
- Opt-out by marker `@pytest.mark.allow_open_transaction` (registered in `pyproject.toml`), for unit tests
  only; the plan records each use.
- Not in scope: removing the per-test probes, converting jobs to short sessions (stories 9 and 18).

## Tests (TDD)

- Unit tests of the guard itself (open transaction + stubbed call fails; released passes; marker opts out;
  a test-owned session is ignored).
- Acceptance proof: temporarily remove one `release_transaction` call in app code, show a test fails with the
  guard's message, restore it (recorded in the PR body, not committed).
- Full suite passes.

## Second opinion

Plan gate: not run (weekly budget 12%, no ADR). Final review: not run (weekly budget 12%; test tooling only,
not high-risk).

Opus whole-branch review: approve with fixes. Accepted and fixed: ContextVar session ownership (gather children),
fixed `sys.monitoring` tool id with a warning, idempotent install, ASGI mount exemption, single report on
failure, narrowed docs. Not done (follow-up, listed in the PR): 12 of 19 `release_transaction` sites sit behind
fakes that replace the source or client layer, so only the per-test `Recorder` probes cover them; wiring
`check_no_open_transaction` into those fakes is a separate story. An out-of-tree mutation run (all 19 releases
no-oped) failed 65 tests and errored 54, 193 with the guard's message.
