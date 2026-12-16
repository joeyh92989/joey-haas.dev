---
type: design
status: done
issue: 1108
epic: 988
kind: refactor
mode: auto
pr: 1178
---

# Backend arch: comics store split and volume-slot allocator (#1108)

Story 10 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md), epic #988 (parent #961). No schema change, no route change, no migration.

## Goal

1. `comics/domain.py` is pure in fact: its async queries move to `comics/store.py`, so no function in it imports SQLAlchemy or `models`.
2. One volume-slot allocator replaces `routes._free_slug` / `routes._next_position` (closures in the router factory) and `intake/volume_plan._next_slot`.

## Moves (domain.py -> store.py)

`issues_read_many`, `_linked_range`, `load_holds_many`, `load_holds`, `sync_marks` (with `MarksResult` staying in domain if pure), `read_numbers_many`, `run_for_items`. Pure helpers they call stay in `domain.py`. Every caller (`public*.py`, `items.py`, `picker_routes.py`, `intake/commit.py`, `comics/routes.py`, `scripts/export_picker_fixture.py`, tests) imports from `comics.store`. No shims: `domain.py` does not re-export.

## Allocator

`comics.store.free_slug(session, item_id)` (smallest unused `vol-<n>`, n from 1), `next_position(session, item_id)` (max+1, 0 when none) and `next_slot(session, item_id)` returning both. The route handlers and `volume_plan.write_volume` call these; the three private copies go. `shelf_lists._free_slug` is a different thing (list slugs, `-2` suffixes) and stays.

## Safety

- Characterization tests first (`tests/test_comic_volume_slots.py`) pin the slugs, positions and slots the current code produces: empty title, contiguous, gaps in slugs, gaps in positions, non-`vol-` slugs, another title's volumes, collisions after a delete, through both the routes and `_next_slot`. They stay green after the unification; only the import of `next_slot` changed (the private `_next_slot` name is gone).
- Proof: `/openapi.json`, the 211-route unauthenticated fingerprint and compiled DDL identical before and after; `alembic compare_metadata` is `[]`. A non-empty diff stops the story.
- Targeted tests locally; the full suite is CI's.

## Out of scope

`errors.py`, `public_cache.py`, `origin_check.py`, `main.py` (#1105). Other Backend arch stories.

## Second opinion

Second opinion: not run (weekly budget 9%). No auth, secrets, migration, public data or infra change.
