---
type: design
status: done
issue: 1213
epic: 961
kind: refactor
mode: auto
pr: 1221
---

# Backend arch: DI for the auth router (#1213, PR 3: auth.py)

Last PR of [#1213](https://github.com/joeyh92989/joey-haas.dev/issues/1213), epic #961; it says `Closes #1213`. Follows the closet routers (#1215), the watch routes (#1218), the #1120 series and ADR 0012. No schema change, no route change, no migration. Second opinion: skipped (quota weekly, resets 2026-12-21).

This is the Google sign-in code. Behaviour must not change: no cookie, redirect URL, scope or error text moves.

## Problem

`auth.py` still builds its router in `create_auth_router(config)`, a closure outside ADR 0012. It holds two things: the `Config` and one Authlib `OAuth` client registered for Google.

## Scope

In: `backend/auth.py`; callers `main.py`, `tests/test_auth.py`; `core/deps.py` and `tests/test_core_deps.py` (`make_get_session`, below); `core/README.md` and `backend/CLAUDE.md` where they name it. Out: `core/auth.py` (`require_admin`, the job token) stays untouched; `session_admin`, `is_allowed`, `admin_identity`, `e2e_login.py`.

## Solution

- `AuthDeps(config)`: a dataclass holding `config` and the `OAuth` object. `__post_init__` builds `OAuth()` and calls `register("google", ...)` with the same client id, secret, `GOOGLE_METADATA_URL` and `client_kwargs={"scope": "openid profile email"}`. Scope of that state is unchanged: one OAuth per `create_auth_router(config)` call became one per `AuthDeps(config)`, and `main.py` builds one per app. Handlers still call `oauth.create_client("google")` per request, as today.
- `get_deps(request)` reads `app.state.auth` through `core.deps.state_of`; `install(app, deps)` sets it and includes the module-level `router` (prefix `/api/auth`, tag `auth`) at the position `main.py` included the factory's router.
- Handlers `login` and `callback` take `deps: AuthDeps = Depends(get_deps)`; `me` and `logout` never used the closure and stay unchanged. Handler bodies, docstrings, route names (`callback`), `response_model` values and order (login, callback, me, logout) stay. `denied` is `f"{deps.config.frontend_url}/admin?error=access_denied"` computed in the callback: the same string.
- `make_get_session(factory)` was kept for "the last closure caller". Its only production caller was none (the closet and watch PRs removed the rest); only `tests/test_core_deps.py` exercises it. It is removed with its test, and the `deps.py` docstring and `core/README.md` row stop naming it.

## Decisions and tradeoffs

- `AuthDeps` builds the OAuth client eagerly, not lazily, so a bad config still fails at startup as the factory did, and the per-app count stays one.
- No bridge: one `main.py` call, a handful of test call sites.
- Monkeypatch retargets: tests patch `auth.OAuth.create_client`, a class attribute that does not move. None.
- Characterization tests land first, on the unchanged code, in their own commit: `/login` redirect target and params; `/callback` rejecting an unverified email, a wrong email, a wrong pinned sub, a missing userinfo and an `OAuthError`; success setting the session user and redirect; `/me` 200 shape vs 401; logout clearing the session; one OAuth registered per app, not per request. Already pinned in `test_auth.py`: `is_allowed` rules, wrong email via the callback, success, `/me` and `quiet`, cookie flags, logout, no token in the cookie, allowlist drift.

## Behaviour that must not change

`/openapi.json` bytes, the 212-route fingerprint (302 for `/login`, the auth routes' statuses, and the `accounts.google.com` DNS attempt line), the DDL dump, `compare_metadata` `[]`. An in-process before/after diff of `/login` and `/me` (status, `Location`, `Set-Cookie` attributes) with a fake config. Baselines from `origin/main`; re-run on the final head.

## Tasks

1. Baseline proofs from `origin/main`.
2. Characterization tests, committed alone, green on unchanged code.
3. Convert `auth.py`, `main.py`, `test_auth.py`; remove `make_get_session`; docs.
4. Proofs on the final head; backend suite, `test_migrations.py`, ruff, pyright; Opus final review.

Acceptance: no `create_*_router` in `auth.py`; backend suite, `test_migrations.py`, ruff, pyright green; characterization tests pass before and after; proofs identical.

## Smoke check

After deploy, `GET /api/auth/me` unauthenticated is 401 and `GET /api/auth/login` redirects to `accounts.google.com`.

## Sources

- docs/planning/2026-12-14-backend-packaging-spike-findings.md
- docs/adr/0012-di-convention-session-factory-on-app-state-deps-only-for.md; `backend/core/README.md`

## Result

Commits in order: plan; characterization tests (f82c98e3, green on unchanged code); conversion (05983945); one more pin for the session clear on a rejected sign-in (Opus Minor); merge of `origin/main` (frontend only). No `create_*_router` left in `auth.py`. `make_get_session` removed: no production caller, only its own test (removed with it). OAuth scope before and after: one `OAuth` per app (per `create_auth_router(config)` call before, per `AuthDeps(config)` now; `main.py` builds one). No OpenAPI renames, no monkeypatch retargets. Proofs on the final head: /openapi.json, 212-route fingerprint (302 for `/login`, `accounts.google.com` DNS line unchanged), DDL, `/login`, `/callback`, `/me`, `/logout` response diff identical; `compare_metadata` `[]`. Backend suite 5826 passed 13 skipped, ruff and pyright clean. Opus whole-branch review: no Critical or Important findings.

## Second opinion

Gate: final review (catch-up 2026-12-21, PR #1221 merged as 1fcd9cc3). Model: gemini-4-neon-high. Conversation: 1e8079ba-d4e4-43a9-8a4b-aebc2d5cddce. Verdict: fix first. No denied actions. Findings checked against main; nothing was changed.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `AuthDeps` holds the whole `Config`, whose secrets use the default dataclass repr | Important (Gemini); Minor (verified) | noted: true, but no repr sink exists (no Sentry, no locals in tracebacks); hardening only |
| 2 | `session_admin` fails open when `app.state.admin_identity` is unset | Important | rejected: documented in its docstring, unchanged by this PR, and `main.py:118` always sets it |
| 3 | `callback` catches `OAuthError` only; `JoseError` or an httpx error answers 500 | Important (Gemini); Minor (verified) | noted: true and pre-existing (the old code caught only `OAuthError`); it fails closed, no session is set |
| 4 | Missing `sub` raises `KeyError` when `ADMIN_GOOGLE_SUB` is unset | Important | rejected: Google's ID token always carries `sub`; pre-existing |
| 5 | Two-app isolation, `get_deps` error and `OAuth.register` kwargs are untested | Important (Gemini); Minor (verified) | noted |
| 6 | The plan's "eager register fails at startup" is wrong; `oauth` is not injectable | Important (Gemini); Minor (verified) | noted |
| 7 | Session tests do not check the full session or decode the cookie | Minor | noted |
| 8 | Acceptance proofs are out of repo; `backend/CLAUDE.md` omits `AuthDeps` | Minor | noted |
| 9 | Two duplicate tests | Minor | noted |

Bugs filed: none.
