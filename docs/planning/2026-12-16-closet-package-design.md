---
type: design
status: done
issue: 1112
epic: 988
kind: refactor
mode: auto
pr: 1186
---

# Backend arch: closet package move (#1112)

Story 14 of 22 in [the packaging spike](2026-12-14-backend-packaging-spike-findings.md), epic #988 (parent #961). A pure move: no split, no lift, no shims, no migration. Same shape as [the comics move](2026-12-16-comics-package-design.md).

## Moves

| Old | New |
|---|---|
| `closet.py` | `closet/domain.py` (`closet.py` and a `closet/` package cannot coexist) |
| `closet_routes.py`, `closet_today_routes.py`, `closet_review_routes.py`, `closet_fitcheck_routes.py`, `closet_insights_routes.py`, `closet_looks_routes.py`, `closet_trips_routes.py` | `closet/routes.py`, `closet/today_routes.py`, `closet/review_routes.py`, `closet/fitcheck_routes.py`, `closet/insights_routes.py`, `closet/looks_routes.py`, `closet/trips_routes.py` |
| `closet_schemas.py`, `closet_fitcheck_schemas.py`, `closet_insights_schemas.py`, `closet_looks_schemas.py`, `closet_trips_schemas.py` | `closet/schemas.py` and `closet/<name>_schemas.py` |
| `closet_colors`, `_images`, `_opinion`, `_product`, `_rank`, `_resolver`, `_snapshot`, `_tag`, `_trip`, `_week` | `closet/colors.py` ... `closet/week.py` |
| 26 closet enums and ORM classes in `models.py` (`GarmentCategory` through `ClosetSetting`) | `closet/models.py`, re-exported `X as X` from `models.py` |

Each module moved with `backend/scripts/move_module.py`; the ORM classes moved by hand with verbatim bodies. `closet/__init__.py` holds a docstring only. The purity guard (`PURE_MODULES`, `TOP_LEVEL`) now names `closet.domain`, `closet.trip`, `closet.rank`, `closet.opinion`, `closet.colors`; pyright's strict list names `closet/domain.py`. `main.py` edits are import lines only (items.py and shelf/ belong to #1115; expect a rebase on `main.py`).

## Test patch targets

No test used a string patch target. Every test patches module objects through `from closet import x as closet_x`, so `monkeypatch.setattr(closet_routes, "owner_today", ...)` sites are unchanged. Import-path edits only:

- `tests/test_closet_trips_d4.py`: banned-name entry `"closet_review_routes"` -> `"review_routes"`.
- `tests/test_closet_week_call_probe.py`: `__import__("closet_rank")` -> `__import__("closet.rank", fromlist=["numbered"])`.
- `tests/test_closet_colors.py`: subprocess string `closet_colors` -> `closet.colors`.
- `tests/test_closet_images.py`, `tests/test_closet_tag.py`: source-file paths read by the test.

## Logger names

Loggers use `getLogger(__name__)`, so they become `closet.routes`, `closet.today_routes`, `closet.review_routes`, `closet.fitcheck_routes`, `closet.resolver`. Nothing in `config.configure_logging`, `render.yaml` or `scripts/*.sh` (including `render-logs.sh`) filters on the old names. Log message text such as "closet_resolver failed" is unchanged. Three docstrings (`ProductColourOut`, `ProfileOut`, `attach_product`) keep the old module names on purpose, because they are OpenAPI text and `/openapi.json` must stay byte-identical.

## Proof (behaviour identical)

Harness from the #1102-#1106 stories: `/openapi.json`, the 211-route unauthenticated fingerprint and compiled DDL byte-identical before and after; `alembic compare_metadata` returns `[]`, else stop.

## Review

Opus whole-branch review: no Critical. One Important (the D4 test walker no longer caught `from closet.review_routes import X`) fixed in a test-only commit; three Minor addressed (stale docstring, README wording, logger-name change noted in the PR). OpenAPI: the component keys of three same-named classes (`SwapIn` x2, `DecisionIn`) follow the module path (`closet_today_routes__SwapIn` -> `closet__today_routes__SwapIn`, likewise the review and trips ones); the document is otherwise identical and nothing references the keys.

## Second opinion

Second opinion: not run (weekly budget 7%). Pure move: no auth, secrets, migration, public data or infra change.
