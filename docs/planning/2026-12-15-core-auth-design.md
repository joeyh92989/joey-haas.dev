---
type: design
status: done
pr: 1166
issue: 1101
epic: 961
kind: refactor
mode: auto
---

# Backend arch: core/auth.py and the shared item helpers (#1101)

Epic #961, story 3 of 22. Source: spike findings, story 3 and finding 4 (accepted Critical): `require_admin` lives in
`items.py`, and `items.py` imports `comics`, so moving any domain first would make a `shelf`-`comics` cycle.

## Goal

A pure move. No auth decision changes. Two extractions out of `items.py`, each into a new module, with every importer
rewritten (no shims, no re-export left in `items.py`):

| What | From | To |
|---|---|---|
| `JOB_ROUTES`, `_job_route`, `_job_token_route`, `require_admin` | `items.py` | `core/auth.py` |
| `_http_error_for`, `_copy_fields`, `_write_fields`, `_check_disc_format`, `_is_comic`, `_apply_detail`, `_retag_game`, `_backfill_platform`, `_release_date` (and the constants they need, such as `RELEASE_DATE_KEYS`) | `items.py` | `core/item_helpers.py`; importers rewritten: `items.py`, `comics_routes.py`, `recommendations_routes.py`, `intake/commit.py`, `scripts/clear_store_release_dates.py` |

`core/` is a new package (`__init__.py` holding only a docstring). The codemod `scripts/move_module.py` moves whole
files only, so the extraction of a block is by hand (an implementer); the codemod is not needed here and no module
named `core` exists, so the shadowing rule is not hit. `auth.py` (the Google sign-in router, `session_admin`) stays
where it is; `core/auth.py` imports `session_admin` from it.

## What stays the same, and how it is proved

- The function bodies are copied byte for byte. `require_admin` still checks the session first, then the job token
  on `JOB_ROUTES` only, then 401.
- `items.py`, `comics_routes.py` and the 17 other routers import `require_admin` from `core.auth`. The dependency
  list on each router is untouched, so the order is untouched.
- The log line `job token accepted: %s %s` keeps its text. Its logger name changes from `items` to `core.auth`
  (a module logger via `__name__`); `tests/test_job_token.py` names the logger in `caplog.set_level`, the one test
  edit beyond import paths. Flagged in the PR since Render log filters on the old name would miss it.
- Evidence: the `/openapi.json` document with docs enabled is byte-identical before and after; an unauthenticated
  request to every method and path in it returns the same status before and after (211 requests: 187 x 401);
  full backend suite, ruff, pyright; `test_job_token.py` and `test_auth.py` pass untouched apart from the logger name.

## Out of scope

Any change to who may call what; the other Backend arch stories; moving `items.py` itself (story 17).

## Tasks

1. `core/__init__.py`, `core/auth.py`: move the four names; rewrite every importer; update docs that name
   `items.require_admin` in backend/CLAUDE.md and READMEs; the `caplog` logger name in `test_job_token.py`.
2. `core/item_helpers.py`: move the helper group; rewrite `items.py`, `comics_routes.py`, `recommendations_routes.py`, `intake/commit.py` and `scripts/clear_store_release_dates.py`.
3. Add `core/README.md`. Pyright strict list and any import-purity guard lists checked for the new files.

## Verification

Full backend suite 5480 passed, 13 skipped; ruff and pyright clean; `/openapi.json` (docs enabled, migrated scratch
database) byte-identical before and after; an unauthenticated request to all 211 method/path pairs in it gave the
same status before and after (187 x 401). `test_job_token.py` and `test_auth.py` pass.

## Review

Opus whole-branch review: no Critical, no Important. Minor: router count (17 not 12), "one test edit" wording,
`clear_store_release_dates.py` missing from the README: all accepted and fixed.

## Second opinion

Final review (B-tier, auth), gemini-4-neon-high, conversation 427c030e-8e93-4163-b244-c0aacdaba6d7. Verdict: ship as is.

| Finding | Severity | Disposition |
|---|---|---|
| No test guards core's one-way dependency | Minor | noted: follow-up for a later #961 story |
| Moved names still importable from `items` (bound imports) | Minor | rejected: they are `items.py`'s own uses, not a shim; ruff flags unused ones |
| README calls models/sources/auth "pure" | Minor | accepted: reworded |
| backend/README index, caller lists incomplete | Minor | accepted |
| Plan doc counts understated | Minor | accepted |
| `core/auth.py` lacks `from __future__ import annotations` | Minor | accepted: added |
