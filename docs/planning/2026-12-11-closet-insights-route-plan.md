---
type: plan
status: done
kind: feature (admin read route)
mode: auto
---

# Closet insights: insights route (#839, epic #810)

Design: [`2026-12-10-closet-insights-design.md`](2026-12-10-closet-insights-design.md) D2, D3.
Builds on #838 (`garments.paid`, `ix_wears_worn_on`, `closet_routes.product_prices`).

## Problem

Nothing answers which pieces earn their keep or where the closet is thin.

## Scope

In: `backend/closet_insights_routes.py` (router factory like the other closet routers,
`require_admin`, mounted in `main.py`), `GET /api/closet/insights?window=30|90`, response
models in `closet_schemas.py` (or a new `closet_insights_schemas.py` if that file is
crowded), tests, a 401 line in `scripts/smoke.sh`, a `backend/CLAUDE.md` Closet bullet.

Out: the page (#840), any write, any model call, caching.

## Decisions

- **Price (D1, binding):** effective price = `paid`, else the product's `price`, else
  unpriced. One SQL expression (`coalesce(garments.paid, garment_products.price)` over an
  outer join), used by every block that needs a price.
- **Which garments:** "active" means `status = active` (decide whether `packed` counts as
  active for rotation and distribution by reading how `counts`/`list_garments` treat
  packed; follow them and say which). Cost per wear uses all-time wears; most/least worn
  and unworn value use 365 days (`owner_today()` from `closet_routes`, read at call time,
  frozen in tests the way test_closet_laundry.py does).
- **`window`:** a `Literal[30, 90]` query param, default 30; anything else 422. Only
  rotation reads it (D2's table); the gap finder is always 90 days (D3). Echo `window` in
  the answer.
- **Response shape (my call):**
  ```
  {
    window, as_of,
    cost_per_wear: { best: [Row], worst: [Row], priced: n, unpriced: n },
        Row = { id, name, category, primary_color, price, wears, per_wear }  (top 5 each;
        priced pieces with >= 1 wear; best = lowest per_wear; ties by wears desc, name)
    rotation: { worn: n, active: n, ratio },     (distinct active garments worn in window)
    distribution: { by_category: [{key, count}], by_color: [{key, count}] },
    worn: { most: [Row'], least: [Row'] },        (Row' = id, name, category, wears_365;
                                                   least includes 0-wear pieces, top 5)
    unworn: { value, priced: n, unpriced: n },     (active, 0 wears in 365 days)
    gaps: { plans_read: n, plans_skipped: n, rows: [Gap] }
        Gap = { slot, occasion, band, count, top_stage: {rule, removed} | null,
                relaxed: n }   (top 10 by count)
  }
  ```
  Money as two-decimal strings (as `GarmentOut.paid`), `per_wear` rounded half-up to cents,
  ratio as a float rounded to 3 places.
- **One grouped query per block (D2, binding):** no per-garment reads. Gap finder: one
  select of the 90-day plan rows (`day`, `occasion`, `body`), processed in Python (the
  body is JSONB; a SQL JSON walk is not worth it at this size).
- **Gap finder (D3, binding):** rows in the last 90 days (day <= today) whose body has a
  `funnel` and `weather.forecast` true; others count in `plans_skipped` (pre-#553 plans
  and NORMALS plans). For each slot with `funnel[slot].short` true and no `fixed`, one gap
  keyed (slot, `body.occasion` or the row's occasion, band of `weather.low`). Bands from
  `closet.LAYER_RULES` thresholds: `under 35`, `35-49`, `50-61`, `62+` (derive the edges
  from the constant, not literals). `top_stage` = the stage with the largest drop from the
  previous count (read the Stage dataclass in closet.py for its fields); `relaxed` = count
  of gaps where `relaxed` was non-empty.
- **Smoke (named, per the agents rule):** `smoke.sh` gains `GET /api/closet/insights
  unauthenticated is 401`.

## Tasks

1. Router, schemas, empty-closet answer (all zeros/empty lists) with tests.
2. Cost per wear, rotation, distribution, most/least worn, unworn value, each with a
   seeded test checking hand-computed numbers (synthetic garments only, no real names),
   including `paid` beating the product price, unpriced pieces counted, packed handling,
   a wear outside the window.
3. Gap finder with tests: a short slot counted under the right band and occasion, a fixed
   slot ignored, a pre-#553 plan (no funnel) and a NORMALS plan (forecast false) both
   skipped and counted in `plans_skipped`, a plan older than 90 days ignored, top_stage
   picked correctly.
4. Query count test: the statement count does not grow with the number of garments.
5. 401 test, `test_job_token.py` unchanged and green (not a job route), smoke line,
   CLAUDE.md bullet. ruff format/check.

## Ship notes

No migration. Smoke gains one 401 check.
