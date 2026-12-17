---
type: design
status: done
issue: 1120
epic: 988
kind: refactor
mode: auto
pr: 1211
---

# Backend arch: DI for the comics router (#1120, PR f of six, closes the story)

Story 22 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md), epic #988. Follows [intake](2026-12-17-di-intake-design.md) (#1209), [physical](2026-12-17-di-physical-design.md) (#1205), [recommendations](2026-12-17-di-recommendations-design.md) (#1203), [weather](2026-12-17-di-weather-design.md) (#1202), the closet bridge ([#1184](2026-12-16-closet-today-bridge-design.md)) and ADR 0012. No schema change, no route change, no migration. Second opinion: skipped (quota weekly, resets 2026-12-21).

Issue #1120 series: (a) weather #1202, (b) picker already session-only (no PR), (c) recommendations #1203, (d) physical #1205, (e) intake #1209, (f) this one. This PR says `Closes #1120`.

## Problem

`comics/routes.py` is one closure, `create_comics_router(factory, registry, lock, provider_factory, metron)`, about 1,700 lines of handlers and helpers over five closure variables. Nine test files and `main.py` build it that way, so the story's own advice applies: lift behind a bridge first, then move the call sites, then delete the bridge.

## Scope

In: `backend/comics/routes.py`; callers `main.py`, `tests/test_comic_issues_sync.py`, `test_comic_contents_route.py`, `test_items_comics.py`, `test_job_token.py` (its comics half), `test_comic_volume_admin.py`, `test_comic_job_runs.py`, `test_comic_tags_job.py`, `test_comic_metron_route.py`, `test_comics_routes.py`; `backend/CLAUDE.md`, `backend/core/README.md`, `backend/comics/README.md` pointers only if needed.

Out: the other routers, `public/comics.py` and `public/issues.py` (read, not changed), the frontend, `comics/domain.py` and the other comics modules.

## Solution

Three commits, each independently green.

```mermaid
flowchart LR
  T[tests / main.py] -->|create_comics_router args| B[bridge: builds ComicsDeps]
  B --> W[wrapper APIRouter<br/>dependency: bind -> request.state]
  W --> R[module-level router]
  R -->|Depends get_deps| D[ComicsDeps]
  A[install app, deps] -.target form.-> R
```

1. **Lift behind a bridge.** `ComicsDeps(registry, lock, provider_factory, metron, factory)` (`lock` defaults to a per-instance `asyncio.Lock`, `factory` is bridge-only and `None` in the target form). A module-level `router` (same prefix, tags, `require_admin` dependency), `get_deps` (request state set by the bridge first, then `app.state.comics` via `core.deps.state_of`), `install(app, deps)`. Closure helpers become module functions taking `session`/`deps` explicitly; handlers take `Depends(get_session)` and `deps: ComicsDeps = Depends(get_deps)`. `create_comics_router(...)` stays as a thin bridge: builds `ComicsDeps`, returns a wrapper `APIRouter` whose dependency binds the deps on the request. No test edits.
2. **Move the call sites.** `main.py` and the nine test files use `install(app, ComicsDeps(...))` with `app.state.session_factory` set; retargets listed in the PR body.
3. **Delete the bridge** and `ComicsDeps.factory`.

- Routes stay in their original order (OpenAPI path order), including the `/{item_id}/...` versus `/volumes/...` ordering.
- Every route dependency stays, even an unused one (#1182 lesson).
- The refresh lock (`exclusive`) moves into `ComicsDeps.lock`; nothing else shares it, unlike the catalogue lock, so it does not go on `app.state` alone. The 409 text `A refresh is already running` stays in `comics/routes.py` with `require_lock(` (`test_core_deps`).
- `_sync_quietly` and the tag job open their own sessions: they take the factory from `get_session_factory` (target form) or `deps.factory` (bridge form).

## Decisions and tradeoffs

- My call: bridge as in #1184 (request-state binding) rather than editing nine test files in the lift commit: the lift diff stays reviewable with `git diff -w` and each commit is green.
- My call: `Deps` + `install`, lock inside the Deps (as intake's nightly lock).
- My call: characterisation tests are not added; the lift is a pure move and the existing 9 test files plus the fingerprint prove it. If a handler's logic must change, a characterisation test comes first.
- Monkeypatch retargets: module attributes (`sync_series`, `_monotonic`, `_today`, `comic_contents.parse_contents`) stay module-level names, so none expected; any that moves is listed in the PR body.

## Behaviour that must not change

`/openapi.json` bytes (any operationId or schema key rename recorded in the PR), the 212-route unauthenticated fingerprint, the DDL dump, `compare_metadata` `[]` (baselines from `origin/main` before the change, re-run on the final head after any main merge). The public comics routes (`/api/public/comics`, `/api/public/comic-issues`) are diffed, status and body, on a seeded scratch DB before and after.

## Tasks

1. Baseline proofs and the public-route diff harness from `origin/main` into scratch.
2. Commit 1: lift behind the bridge; no test edits. Acceptance: the nine test files, ruff, pyright.
3. Commit 2: move `main.py` and the test call sites.
4. Commit 3: delete the bridge. Acceptance: no `create_*_router` left in `comics/routes.py`.
5. Docs pointers; proofs on the final head; backend suite, `test_migrations.py`, ruff, pyright; Opus final review; fix Critical and Important findings.

Ship notes: no migration. Risk: medium (public comics routes read the same tables); Gemini review owed.

## Smoke check

After deploy, `POST /api/comics/refresh` unauthenticated is still 401, `GET /api/public/comics` still answers 200, and the admin comics page loads its pull list.

## Sources

- docs/planning/2026-12-14-backend-packaging-spike-findings.md (stories 9, 11, 22)
- docs/planning/2026-12-16-closet-today-bridge-design.md (the bridge form), 2026-12-17-di-{weather,recommendations,physical,intake}-design.md
- docs/adr/0012-di-convention-session-factory-on-app-state-deps-only-for.md; `backend/core/README.md`

## Result

Three commits: lift behind the bridge (11ee84cd), move `main.py` and nine test files to `install` (4940db4e), delete the bridge (425693f5). No `create_*_router` left in `comics/routes.py`. No monkeypatch retargets. Proofs on the final head: `/openapi.json` bytes, 212-route fingerprint, DDL and the public comics routes (113 requests, status and body, seeded scratch DB) identical to `origin/main`; `compare_metadata` `[]`. Backend suite 5817 passed, ruff and pyright clean. Opus whole-branch review: no Critical or Important findings.
