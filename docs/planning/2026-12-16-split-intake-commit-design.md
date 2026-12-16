---
type: design
status: done
issue: 1119
epic: 988
kind: refactor
mode: auto
pr: 1188
---

# Backend arch: split `intake/commit.py` (#1119)

Story 21 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md), epic #988 (parent #961). A pure refactor: the same writes in the same order inside the one transaction, the same errors and messages, the same commit points (`commit_sitting` still never commits; the caller does). `/openapi.json`, the 211-route unauthenticated fingerprint and the compiled DDL stay byte-identical, and `compare_metadata` stays `[]`. No migration.

## Problem

`intake/commit.py` is 1,371 lines, over the spike's 800-line ceiling for any module, and `commit_sitting` alone is 377 lines of four phases run together.

## Shape

`intake/commit.py` becomes the package `intake/commit/`. No module over 800 lines; each name is defined once and the package `__init__` re-exports the public ones, so `intake.routes`, the tests and the READMEs keep `from intake.commit import ...`.

| Module | Holds |
|---|---|
| `types.py` | state sets (`S`, `WRITTEN`, `KEPT`, `WAITING_PHOTOS`), the messages, `SittingGone`, `NothingToAdd`, `PhotosStillWaiting`, `Refusal`, `SeriesGrew`, `SittingCommit` |
| `rows.py` | `shelf_row`, `_key`, `_placed`, the validation refusals, `_shelf_item`, `_typed_garment`, seed garments (`is_seed`, `_seed_record`, `_seed_garment`, `SeedGarment`) |
| `comics.py` | `_Series`, `_Loose`, the typed-book and volume planners, `_write_volumes`, `_series_on_shelf`, `series_on_shelf_for`, `comic_adds_for`, `_with_issues`, `_made_titles` |
| `single.py` | `SingleAdd`, `commit_one` |
| `sitting.py` | `commit_sitting` as a short driver over phase functions: load and count, classify entries, plan series, write, clean up |

The phases keep the order of the original statements, passing a small plan dataclass instead of the function's locals. A refusal still returns before any write, at the same two points.

## Rules

- One way only: later modules import earlier ones (`types` <- `rows` <- `comics` <- `single`, `sitting`). No cycles.
- Docstrings and messages move byte for byte; the module docstring (the commit spec) moves to `__init__.py`.
- Tests that monkeypatch `intake.commit.existing_volumes` are retargeted to the module that reads it.
- `closet/` and `main.py` are not touched (lane C17 edits them).

## Characterization first

Before the split, `tests/test_intake_commit_order.py` pins the statement sequence (verb and table, in order) `commit_sitting` issues for a mixed sitting (new item, existing series, comic, disc, owned, kept), plus the refusal and not-owned/gone paths, together with the existing 60-odd tests in `test_intake_commit.py` and `test_intake_volumes.py`. They pass on the old code and stay green unchanged after the split.

## Proof (behaviour identical)

Harness from the #1102-#1110 stories, run on the final head against `origin/main` (47781847): `/openapi.json`, the fingerprint and the DDL dump byte for byte; `compare_metadata` `[]`, else stop. The transaction guard (`tests/transaction_guard_support.py`) covers intake's `release_transaction` sites in `routes.py`, `isbn_route.py` and `link_import.py`, none of which move; `test_transaction_guard.py` and the `test_no_transaction_across_slow_calls*` suites stay green. Targeted tests locally; the full suite is CI's.

## Layout as built

`types.py` 179, `rows.py` 260, `comics.py` 370, `single.py` 214, `sitting.py` 580, `__init__.py` 81 lines; all under 800. Proof on head c792ba4a: `/openapi.json`, the 211-route fingerprint and the DDL byte-identical to `origin/main` (47781847); `compare_metadata` `[]`.

## Review

Opus whole-branch review (HEAD c792ba4a): no Critical, no Important. Three Minor, left as is: a stale `intake/commit.py` in the commit route's docstring (it feeds OpenAPI, so changing it would change `/openapi.json`), a doc table repeated in two READMEs, and a comprehension variable named like a parameter (moved unchanged).

## Out of scope

The other Backend arch stories; closet files.

## Second opinion

Second opinion: not run (weekly budget 7%). A pure split with byte-identical proofs; no auth, secret, migration or infra change.
