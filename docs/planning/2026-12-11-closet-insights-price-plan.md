---
type: plan
status: done
kind: feature (additive migration + admin form field)
mode: auto
---

# Closet insights: price paid and the wears index (#838, epic #810)

Design: [`2026-12-10-closet-insights-design.md`](2026-12-10-closet-insights-design.md) D1, D2.

## Problem

Most garments have no price: only link intake stores one (`garment_products.price`), and
non-USD prices become NULL. Cost per wear (#839) needs a price on far more pieces, and the
insights queries need `wears` indexed by `worn_on`.

## Scope

In: migration 0040 (`garments.paid`, index on `wears(worn_on)`), `Garment.paid` on the
model, `paid` on create/patch schemas and on `GarmentOut` together with the product price,
a "Price paid" field on the garment form, changelog entry.

Out: any metric or route that reads the price (#839), the insights page (#840), currency
handling (USD only, as today).

## Decisions

- **D1 (binding, from the design):** `garments.paid Numeric(8,2) NULL`. Effective price is
  `paid`, else the product's `price`, else unpriced. `garment_products.price` is unchanged.
- **Index:** `ix_wears_worn_on` on `wears(worn_on)`, plain btree, same migration. On Neon
  the table is small; a non-concurrent `CREATE INDEX` is fine inside Alembic's transaction.
- **GarmentOut (my call):** two fields, `paid: Decimal | None` and
  `product_price: Decimal | None` (from the garment's product row, if any). The read routes
  must not add a per-garment query: load the product price in the same query the list
  already runs (join or the existing product relationship; check how `list_garments` loads
  related rows and follow it).
- **Validation (my call):** `paid` ≥ 0 and < 1,000,000 (fits Numeric(8,2)), at most two
  decimals; `null` clears it. Serialised as a string like the product price already is
  (match `AttachedProductOut.price`'s JSON form so the frontend reads both the same way).
- **Form (my call):** "Price paid" number input (inputMode decimal, `$` prefix text, step
  0.01), placeholder is the product price when there is one, else empty. Empty input sends
  `null`. Help text: one short line saying the product price is used when this is blank.
  Copy goes in `adminCopy.js` if the form already takes copy from there.
- **Public outputs:** `paid` is admin-only. Confirm no public serializer exposes garments
  (`test_public_outputs.py` must stay green); do not add it to any public payload.

## Tasks

1. **Migration 0040** `0040_garment_paid_and_wears_index.py`: add column, create index;
   downgrade drops both. Model fields on `Garment` and `Wear` (`index=True` or
   `Index(...)`, matching how the model declares other indexes so autogenerate diff is
   empty). Test: the existing migration/model-drift test (find it) passes.
2. **Schemas and routes:** `paid` on the create and patch schemas with the validation
   above; `paid` and `product_price` on `GarmentOut`; tests in a new
   `backend/tests/test_closet_paid.py`: create with paid, patch to a value, patch to null,
   reject negative / three decimals / too large (422), list and detail return both fields,
   `product_price` comes from the product row, a garment with no product has
   `product_price: null`, the list issues no extra query per garment (use the repo's query
   counter if one exists, else skip that assertion and say so).
3. **Frontend form:** `GarmentForm.jsx` field, `GarmentForm.test.jsx` cases (placeholder
   shows product price, blank sends null, value sends the string). Fixtures that pin
   `GarmentOut` gain the two fields.
4. **Changelog** entry (admin Closet: price paid).

## Ship notes

Migration 0040 is **additive** (one nullable column, one index). Rehearse on a Neon branch
before merge as with 0038/0039. No smoke change.
