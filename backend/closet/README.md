# closet

The closet domain, moved out of the flat `backend/` layout (#1112, epic #961). A pure move: no behaviour change, no migration.

| Old module | Now | Role |
|---|---|---|
| `closet.py` | `domain.py` | Pure rules: the day's read, the filter, the funnel, the cull and the outfit without a model. Held to the purity guard and pyright strict. |
| (in `models.py`) | `models.py` | The ORM classes (`Garment`, `Outfit`, `Look`, `ClosetTrip`, `Wear`, `OutfitPlan`, `ClosetProfile`, `ClosetSetting`, ...). `models.py` re-exports them, so Alembic and old imports still work. |
| `closet_routes.py` | `wardrobe/` (package, #1114) + `routes.py` | Admin routes: garments, photos, tag job, laundry, thresholds, product links. `routes.py` is `ROUTERS` and `install(app, deps)` only. See `wardrobe/README.md`. |
| `closet_today_routes.py` | `today/` (package, #1113) | Today, the week planner, plans, swaps, feedback, follow-ons. See `today/README.md`. |
| `closet_review_routes.py` | `review_routes.py` | Review deck, counts, the Sunday opinion, undo. |
| `closet_fitcheck_routes.py` | `fitcheck_routes.py` | Fit check: does this link go with what I own. |
| `closet_insights_routes.py` | `insights_routes.py` | Read-only insights. |
| `closet_looks_routes.py` | `looks_routes.py` | Saved looks. |
| `closet_trips_routes.py` | `trips_routes.py` | Saved packing trips. |
| `closet_schemas.py` | `schemas.py` | Response bodies of `wardrobe/`, `today/`, `review_routes.py`. |
| `closet_fitcheck_schemas.py`, `closet_insights_schemas.py`, `closet_looks_schemas.py`, `closet_trips_schemas.py` | `fitcheck_schemas.py`, `insights_schemas.py`, `looks_schemas.py`, `trips_schemas.py` | Bodies of the matching routes module. |
| `closet_colors.py` | `colors.py` | Pure: store colour wording to a colour family. Held to the purity guard. |
| `closet_images.py` | `images.py` | Garment thumbnails and reading copies. |
| `closet_opinion.py` | `opinion.py` | Pure: the Sunday opinion's prompt and validation. Held to the purity guard. |
| `closet_product.py` | `product.py` | Reads a product link and attaches it to a garment. |
| `closet_rank.py` | `rank.py` | Pure: the ranking prompt, indices and top-up. Held to the purity guard. |
| `closet_resolver.py` | `resolver.py` | Reads a store link into a product. |
| `closet_snapshot.py` | `snapshot.py` | The week planner's data load (`load_snapshot`). |
| `closet_tag.py` | `tag.py` | The tagging prompt and its checks. |
| `closet_trip.py` | `trip.py` | Pure capsule solver for trip packing. Held to the purity guard. |
| (new, #1344) | `sales.py` | Which decision still stands for a `gone` garment: the one rule behind the current sale, Insights' recovered money and Review's "Sold or donated" tile. |
| (new, #826) | `forecast_replay.py` | Pure replay of recorded forecasts against the re-plan threshold; `scripts/replay_forecast_history.py` feeds it. Held to the purity guard. |
| `closet_week.py` | `week.py` | The week call's prompt, schema and per-day validation. |
| (new, #1298) | `sandbox.py` | Pure: the public sandbox's invented wardrobe and every answer the rules give for it. Held to the purity guard. |

## Sandbox answers file

`sandbox.py` builds `frontend/src/content/closet-sandbox.json` from `domain.py`, for the public
page at `/shelf/closet`. After any change to a closet rule or to `sandbox.WARDROBE`, run
`./.venv/bin/python scripts/record_closet_sandbox.py` from `backend/` and commit the file;
`tests/test_closet_sandbox.py` fails until you do. The wardrobe is invented: the repo is public.

## Rules

- `__init__.py` is a docstring only. Import a submodule (`from closet import rank`), never a name from the package.
- Dependency direction: `domain`, `trip`, `rank`, `opinion` and `colors` are pure and import no web or database layer (guarded in `PURE_MODULES`); `tag` is pure today, not guarded. `snapshot` must not import `today`. `wardrobe` must not import `today`.
- Logger names follow the module: `closet.wardrobe.<module>` and `closet.today.<module>` (one per module of the `wardrobe/` and `today/` packages), `closet.review_routes`, `closet.fitcheck_routes` and `closet.resolver` (was `closet_routes` and so on).

Rules and history: `backend/CLAUDE.md` (closet sections).
