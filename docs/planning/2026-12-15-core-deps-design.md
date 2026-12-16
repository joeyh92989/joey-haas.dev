---
type: design
status: done
pr: 1170
issue: 1103
epic: 961
kind: refactor
mode: auto
---

# Backend arch: shared session, lock, settings and clock primitives (#1103)

Epic #961, story 5 of 22. Branched from #1102's branch (`core/` leaf modules); rebases onto `main` once #1169 lands.

## Goal

Four small shared primitives in `core/`, and every duplicate in the routers rewritten to use them. No route, status
code, detail text or SQL changes, with one flagged exception below.

| Module | Holds | Replaces |
|---|---|---|
| `core/deps.py` | `get_session_factory(request)`, `get_session(request)` (both read `request.app.state.session_factory`), `make_get_session(factory)`, `require_lock(lock, detail=...)`, `put_setting(session, model, key, value)` | 21 local `async def get_session` closures in 20 files; 17 `if lock.locked(): raise HTTPException(409, ...)` sites; 10 `ClosetSetting`/`IntakeSetting` upserts |
| `core/clocks.py` | `owner_today()` and `OWNER_TZ` (moved here from `public.py`, which re-exports it so `from public import OWNER_TZ` still works; core never imports a route module) | the definition in `closet_routes.py` |

- `make_get_session(factory)` is for the routers still built on closures: each local copy becomes
  `get_session = make_get_session(factory)`. The returned function takes no parameters, so the OpenAPI document does not
  change. `main.py` also sets `app.state.session_factory`, so the DI form is ready for the later router stories.
- `require_lock(lock, detail=...)` raises `HTTPException(409, detail)` when `lock.locked()`. Each caller passes its own
  text: "A refresh is already running" (4), "Planning is already running" (11 incl. two re-checks inside `wore_lock`),
  "Tagging is already running" (2), "Opinions are already running" (1), "The intake nightly is already running" (1). The fit-check 429 counter is not a lock and stays.
  The `wore_lock` re-checks inside the lock keep their position.
- `put_setting` is `insert(model).values(key=, value=).on_conflict_do_update(index_elements=[model.key],
  set_={"value": value, "updated_at": func.now()})`. Seven of the ten sites already set `updated_at`; three do not
  (`closet_routes` laundry undo, `intake/seed_import` not-owned and summary). Those three would now refresh
  `updated_at`: the only behaviour delta. It is accepted only if nothing reads `updated_at` of those rows (checked in
  the plan's verification), and it is called out in the PR.
- `owner_today`: `closet_routes.py` keeps the name importable (`from core.clocks import owner_today as owner_today`),
  so `monkeypatch.setattr(closet_routes, "owner_today", ...)` (three tests) still lands on the global its call-time
  reads use. The default-argument copies in `closet_today_routes`, `closet_review_routes` and `closet_fitcheck_routes`
  are bound at import, as before: not changed. `tests/test_clock_helpers_and_models.py` allowlists the one clock call
  by file name; it points at `core/clocks.py` instead.
- The `intake/seed_import.py` read-modify-write (`select ... FOR UPDATE`, then upsert) keeps its lock and merge; only
  its upsert becomes `put_setting`.

## Out of scope

Converting any router to module-level DI (later stories); `get_session` variants that are not the plain factory
shape; other Backend arch stories. Another lane (closet saved looks) may touch closet modules: edits there are the
mechanical replacements above only.

## Proof

OpenAPI byte-identical and the unauthenticated 211-route status fingerprint identical (harness in the session
scratchpad `proof/`); full backend suite (`nice -n 10`), ruff, pyright 0, `test_migrations.py`; a test file for
`core/deps.py` and `core/clocks.py` (each helper, and that each 409 text is the one the router had); grep shows no
remaining local `get_session` closure, `.locked()` + 409 pair, or settings upsert outside the helpers.

## Verification

Suite 5496 passed, 13 skipped; ruff and pyright clean. OpenAPI byte-identical (348366 bytes), 211-route fingerprint
identical, DDL identical. Opus review: no Critical. One Important (`core.clocks` importing `public`) fixed by moving
`OWNER_TZ` into `core/clocks.py`. Gemini not run (weekly budget 9%). No auth, secrets, migrations, public data or infra
touched.
