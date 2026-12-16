---
type: design
status: done
issue: 1110
epic: 961
kind: refactor
mode: auto
pr: 1183
---

# Backend arch: DI for submissions and analytics (#1110)

Story 12 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md) (Recommendation 5), epic #961. Follows [the review router conversion](2026-12-16-review-router-di-design.md), [the session-only conversion](2026-12-16-session-only-di-design.md) and ADR 0012. No schema change, no route change, no migration.

## Problem

`submissions.py` and `analytics_routes.py` are closures over the session factory, the session secret, a clock and per-app state: a `DailyCap`, a signer and a recent-id map in the first; a `SummaryCache`, a rollup lock and the beacon's `DailyCap` in the second. `submissions_admin.py` (the admin half of submissions) was already converted by #1109, so it is out of scope.

## Scope

In: `submissions.py` (public token and submit routes) and the three routers in `analytics_routes.py` (beacon, public site-stats read, admin read and rollup) move to a module-level router plus a `Deps` dataclass and `install(app, deps)`; their test call sites and the `main.py` wiring lines; docs.

Out: every other router; `items.py`, `physical_routes.py` and `intake/routes.py` (open PR #1182); `submissions_admin.py`.

## Solution

These routers hold extras, so they take the `Deps` pattern from ADR 0012, not the session-only one.

- `SubmissionsDeps(secret, now=_utc_now)`, with `cap` (a `DailyCap(DAILY_PER_IP, DAILY_TOTAL)`), `signer` (the `_Signer`) and `recent` (the bounded id map) built per instance. Handlers read the factory from `core.deps.get_session_factory`, and `deps` from `get_deps`. `install(app, deps)` sets `app.state.submissions` and includes the router.
- `AnalyticsDeps(secret, now=_utc_now, cache=SummaryCache())`, with `track_cap` (a `DailyCap()`) and `rollup_lock`. One instance serves all three routers, so one `SummaryCache` and one lock are shared as before; `main.py` keeps `summary_cache = deps.cache` for `items.py`'s `on_visibility_change`.
- The three analytics routers keep their place in `main.py`'s include order (admin read beside the other admin routers, site-stats and beacon in the public block), so `/openapi.json` path order is unchanged. `install(app, deps)` sets `app.state.analytics` and includes the admin router; `site_stats_router` and `track_router` are included by `main.py` where they were.
- Handler docstrings stay verbatim (OpenAPI descriptions); the removed factory docstrings were never on a route.
- The public submit route's body is moved, not changed: same check order, status codes, cap arithmetic, refund paths, log lines.

## Public write path

`POST /api/public/submissions` and `POST /api/track` accept visitor data. Rate limiting (per-IP and site-wide daily caps, memory check before any session), validation, the CSRF origin gate (`core.middleware.origin_check`, outside the router) and the response bodies must be byte-identical. `tests/test_submissions.py` pins the cap, signer, dedupe, 413/422/429/503 and refund behaviour and passes with only its app builder changed; a test is added or confirmed that pins a foreign Origin on the submit route as 403 with nothing stored, and that the caps are per app instance.

## Decisions and tradeoffs

- My call: `Deps` carries `secret` and `now` as well as state, since the handlers need both and the secret is not otherwise on `app.state`.
- My call: no bridge; tests move to `install`.
- Tradeoff: the three analytics routers are not installed by one call, to keep the OpenAPI path order; `install` documents the two companions.

## Behaviour that must not change

`/openapi.json` bytes, the 211-route unauthenticated fingerprint, the DDL dump, `compare_metadata` `[]`; proved with the harness in scratch, before and after.

## Tasks

1. Baseline proofs from `origin/main` into scratch.
2. Convert `submissions.py`, `analytics_routes.py`, `main.py` wiring and the test call sites (`test_submissions.py`, `test_analytics_routes.py`, `test_job_token.py`, `test_public.py`, others the grep finds).
3. Add the origin-gate and per-instance cap tests.
4. After proofs, targeted tests, ruff, pyright; docs (`backend/CLAUDE.md` and `backend/core/README.md` append only).

Acceptance: submission cap, signer and dedupe tests pass unchanged in meaning; suite, `test_migrations.py`, ruff and pyright green; proofs identical.

Ship notes: no migration.

## Smoke check

After deploy: `GET /api/public/submissions/token` returns a token with `no-store`; `GET /api/public/site-stats` returns 200; `GET /api/analytics` unauthenticated is 401.

## Sources

- docs/planning/2026-12-14-backend-packaging-spike-findings.md (Recommendation 5, story 12)
- docs/planning/2026-12-16-review-router-di-design.md, docs/planning/2026-12-16-session-only-di-design.md, docs/adr/0012-di-convention-session-factory-on-app-state-deps-only-for.md
- `backend/core/README.md` (`deps.py`)

## Second opinion

Gate: final review (high-risk B-tier: public write route). Model: gemini-4-neon-high. Conversation id: fb4c33d4-83ac-42b8-b262-61bcdfbe89c0. Verdict: fix first. Branch diff scanned for secrets first: none. Opus whole-branch review (and a re-review of the fix commit): no Critical or Important; its Minor items overlap rows 1 and 6.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `get_session_factory` inside the `try` turns a missing `app.state.session_factory` into a 503 (submit) or silent 204 (track) | Important (verified; only on a misconfigured app) | accepted: resolved before the `try` in both handlers; test added that submit raises |
| 2 | `secret` printed by `repr(deps)` | Important (verified) | accepted: `repr=False` on `secret` and `signer`; repr test added |
| 3 | `analytics.install` couples state with mounting the admin router | Important | rejected: it is what keeps the `/openapi.json` path order identical (proved); documented in the docstring, CLAUDE.md and core/README; test apps already mounted the admin router |
| 4 | Per-app analytics isolation only checked structurally; no miswiring tests for every route | Important | noted: the submissions per-app cap test is behavioural, the analytics state is `default_factory` per instance (Opus read the handlers); the submit miswiring test was added |
| 5 | Deps dataclasses are mutable | Minor | noted: tests rely on constructing and reading them; no code reassigns |
| 6 | `PublicSummaryOut` docstring names the removed factory | Minor | noted: it is an OpenAPI description, so fixing it changes `/openapi.json`; left for a PR that expects that diff |
