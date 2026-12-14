---
type: design
status: done
kind: feature (admin read routes + admin page), additive migration
mode: gated
---

# Closet insights, cost-per-wear and gap finder (epic #810, spike #811)

Decisions from spike #811. Line numbers are from `main` at `ef17ed80`. The repo is public:
no real garment names, prices or store names in this doc, tests or fixtures beyond the
recorded fixtures already in the repo.

## Problem

Closet stores what each piece cost (for linked products), every wear, and each plan's
funnel, and answers none of "what earns its keep" or "where is the closet thin".

## What the audit found (corrects the epic's assumptions)

- **Price is already numeric.** `garment_products.price` is `Numeric(8,2)` dollars
  (`models.py:1114`), parsed at write time (`closet_product.py:152-160`). Recorded
  fixtures are all USD. No string backfill is needed.
- **But most garments have no price.** A product row exists only for link intake
  (`closet_product.py:281`); photographed or manual garments have none. Non-USD prices are
  dropped to NULL silently. The stored price is never shown anywhere.
- **The funnel's shape differs from the epic's wording.** Per slot,
  `body.funnel[slot]` has `total`, `stages`, `relaxed` (list of steps), `pool` and
  `short` (boolean: pool below `MIN_POOL = 3`). There is no top-level `funnel.short`; the
  body's `short` (slot → count) appears only when a slot is short.
- **Plan rows overwrite** per (day, occasion, bike) (`store()` upserts), so no dedupe of
  re-plans is needed. Rows are never pruned, so history goes back to the first plan. Plans
  stored before #553 have no `funnel` and are skipped.
- `wears` has no index on `worn_on` alone (only `(garment_id, worn_on)`).

## Decisions

### D1. A manual "price paid" on the garment, product price as fallback

`garments.paid Numeric(8,2) NULL`, editable on the garment form. Cost uses `paid`, else
the product's `price`, else the garment counts as unpriced. Additive migration. Not a
`price_cents` rewrite of `garment_products`: that column is already correct; the gap is
coverage.

Cost: two price sources to explain; the form shows the product price as the placeholder
so the owner sees what will be used.

### D2. Metrics (all admin-only, one `GET /api/closet/insights?window=30|90`)

| Metric | Definition |
|---|---|
| Cost per wear | price ÷ all-time wears, for priced pieces with ≥1 wear; leaderboards best and worst |
| Rotation | distinct active garments worn in the window ÷ active garments |
| Distribution | active garments by category and by primary colour |
| Most / least worn | wears in 365 days (the `list_garments` count) |
| Unworn value | sum of price over active pieces with 0 wears in 365 days, plus the unpriced count |

One query per block, grouped in SQL, no per-garment reads. Add an index on
`wears(worn_on)` in the same migration as D1 (additive).

### D3. Gap Finder: short slots over stored plans, grouped by band

Over `outfit_plans` in the last 90 days with a `funnel` key and a real forecast
(`body.weather.forecast` true): for each slot where `funnel[slot].short` is true, count
one gap keyed by (slot, `body.occasion`, morning band from `body.weather.low`). Bands match
`LAYER_RULES` (`closet.py:109-113`): under 35 °F, 35-49, 50-61, 62 and up. Show the top
gaps with the stage that removed the most pieces (from `stages`), so "few warm-enough
bottoms" reads differently from "all bottoms were worn recently". Relaxed steps are a
secondary count. The page says plainly that a gap means few pieces passed the rules, not
that something must be bought.

### D4. Insights is its own page under Closet, reached from Review

`/admin/closet/insights` (static route above `closet/:id`, `App.jsx:254-268`), linked from
Review's "Closet figures" tiles. It is not a seventh strip segment; the saved-looks epic
(#808) puts a More sheet on the strip and Insights joins it then. Reuses `StatTiles`,
`BarList`, `SectionCard`, `RangeControl` (as `AdminAnalytics.jsx` does).

## Stories (sub-issues of #810, in build order)

1. **Closet insights: price paid and the wears index** — migration (`garments.paid`,
   `wears(worn_on)` index), garment form field with the product price as placeholder,
   `garment_out` carries both. Changelog entry.
2. **Closet insights: insights route** — `closet_insights_routes.py` with `require_admin`,
   the D2 metrics and the D3 gap query; tests over seeded wears and plans (including a
   pre-#553 plan with no funnel and a NORMALS plan, both skipped); a 401 line in
   `smoke.sh`. Waits on 1.
3. **Closet insights: Insights page** — the page, linked from Review, 30/90 toggle, empty
   states for "no priced pieces" and "no plans yet". Changelog entry. Waits on 2.

## Ship notes

One additive migration (story 1). Closet epics #806 and #808 also add migrations; take the
next free number at build time. Story 2 changes `smoke.sh` (a new 401 check): name it in
that PR's plan.

## Smoke check

`GET /api/closet/insights` unauthenticated returns 401 (story 2 adds it).
