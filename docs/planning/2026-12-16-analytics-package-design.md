---
type: design
status: done
issue: 1118
pr: 1199
epic: 961
kind: refactor
mode: auto
---

# Backend arch: analytics package (#1118)

Story 20 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md), epic #961 (arch epic #988). Follows [DI for submissions and analytics](2026-12-16-di-submissions-analytics-design.md) (#1110), which already lifted the routers onto `AnalyticsDeps`, and [the public package](2026-12-16-public-package-design.md) (#1117). A move PR: no lift, no split, no route change, no migration.

## Problem

`analytics.py` (the pure core, 457 lines) and `analytics_routes.py` (the beacon, the public site-stats read, the admin read and the rollup, 406 lines) sit at the backend root. The first is imported by `submissions.py` and by the routes; the second by `main.py` and four test modules. The beacon (`POST /api/track`) and site-stats read are public.

## Scope

In: `git mv` the two modules into an `analytics/` package, every importer, test retargets, the guards that name the old paths, docs.

Out: any logic, route, query or docstring change; `submissions.py` and `daily_cap.py`; splitting (both files are under the 800-line ceiling).

## Solution

| Old | New |
|---|---|
| `analytics.py` | `analytics/domain.py` (pure rules, as the spike's package layout names them) |
| `analytics_routes.py` | `analytics/routes.py` |
| (new) | `analytics/__init__.py` (docstring only), `analytics/README.md` |

`main.py` keeps its include order and mounts beacon and site-stats at their original lines, so `/openapi.json` path order is unchanged. No shim at an old path (a package and a module cannot share the name `analytics`). The moves are done with `scripts/move_module.py` where it can, else by hand; either way `domain.py` is a 100% rename; `routes.py` changes only its `from analytics.domain import` line. `public/outputs.py` and any handler or model docstring that reaches `/openapi.json` stays byte for byte, even where it names the old path, so the OpenAPI document does not change.

## Decisions and tradeoffs

- `routes.py` stays one module: 406 lines, one dependency set, and the three routers share one `AnalyticsDeps`. Splitting would only add a deps module for 40 lines.
- Test retargets change import paths and patch strings only (`analytics.json.loads` becomes `analytics.domain.json.loads`; the purity test reads `analytics/domain.py`). Anything else listed under Result.
- Never drop a route dependency: the admin router keeps `require_admin`; the beacon and site-stats keep none, as before.

## Behaviour that must not change

212-route unauthenticated fingerprint, DDL dump, `/openapi.json` bytes, `compare_metadata` `[]`. Because the beacon and site-stats are public, a second harness diffs status, body and headers of: `GET /api/public/site-stats` (empty and seeded DB, ETag/Cache-Control), `POST /api/track` (foreign Origin 403, valid shape 204, bad shape 204, oversized body, opt-out, automated user agent, per-IP cap behaviour past the limit) before and after on a seeded scratch database, and the stored `page_views` rows.

## Tasks

1. Baseline proofs from `origin/main` into scratch (done before any change).
2. One Sonnet implementer: move, importers, test retargets, guard fixes, docs (`backend/CLAUDE.md`, `backend/core/README.md`, root README path mentions, `analytics/README.md`).
3. One Sonnet implementer (parallel, scratch only): the beacon and site-stats before/after body harness.
4. Proofs on the final head, ruff, pyright, targeted tests; Opus whole-branch review; second opinion owed (quota).

Ship notes: no migration.

## Result

`analytics/` holds `domain` (457 lines), `routes` (406), `__init__` and a README. No file split, no behaviour change.

- Proofs on the final head: `/openapi.json`, the 212-route fingerprint and the DDL dump are byte-identical, `compare_metadata` is `[]`. A scratch-DB harness of 5,271 requests (site-stats empty and seeded with its 304, 29 beacon shapes, foreign Origin 403 with nothing stored, per-IP cap 100 of 105 stored, site-wide cap 5000 of 5001, unauthenticated admin 401, stored `page_views` rows) is byte-identical before and after. OpenAPI component keys: none renamed.
- Test retargets (imports, patch strings and paths only): `test_analytics.py` (`analytics.domain`, patch string `analytics.domain.json.loads`, purity guard reads `analytics/domain.py`), `test_analytics_routes.py`, `test_job_token.py`, `test_item_slugs.py`, `test_public.py`, `test_submissions.py`. No guard glob needed a change.
- Review: Opus whole-branch review found no Critical or Important findings. Minor, left as is on purpose: stale `analytics_routes` wording in two moved docstrings, one runtime error string and `public/outputs.py` (kept so the renames stay 100% and the OpenAPI bytes do not move); the logger name is now `analytics.routes`; `frontend/CLAUDE.md:375` still says `backend/analytics.py` (frontend is another lane's).

## Second opinion

Gate: final review (high-risk B-tier: public beacon). Second opinion: skipped (quota weekly, resets 2026-12-21). Owed: Gemini final on this PR (recorded in `~/.claude/docs/planning/gemini-owed.md`).

| Finding | Severity | Disposition |
|---|---|---|
| none (review did not run) | - | - |

### Catch-up review, 2026-12-21

Gate: final review (catch-up 2026-12-21, PR #1199 merged as 56a53272). Model: gemini-4-neon-high. Conversation: 36eb2749-8bde-4e36-b42e-914f4f35b4fd (batched: PRs #1197, #1199). Verdict: fix first. No denied actions. Findings checked against main; nothing was changed.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `public_path_filter` checks item pages only, so `/shelf/lists/<slug>` and `/kitchen/<slug>` reach the public top pages whatever their visibility (pre-existing, a move-only PR) | Important | accepted: confirmed in `analytics/routes.py` and `analytics/domain.py`; bug issue #1280 |
| 2 | `get_deps` names the deleted `analytics_routes.install` | Important (Gemini); Minor (verified: an error string) | noted |
| 3 | The domain purity test checks direct imports only | Important (Gemini); Minor (verified) | noted |
| 4 | `client_ip` trusts `CF-Connecting-IP` and `True-Client-IP` unverified | Important (Gemini); Minor (verified: the docstring states the assumption; a bypass only lifts a per-IP cap that a 5,000 a day site cap still bounds) | noted: worth one check of Render's edge headers when next there |
| 5 | `track()` needs `SessionMiddleware` and the cache layer is untested in the committed suite | Important (Gemini); Minor (verified) | noted |
| 6 | `install()` mounts the admin router only, so public test apps mount admin routes | Minor | noted |
| 7 | Unused re-export; `rollup_day` is test-only; not in pyright strict | Minor | noted |
| 8 | Stale docstrings and logger name | Minor | noted |

Bugs filed: #1280 (finding 1).
