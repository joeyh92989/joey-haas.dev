---
type: design
status: planned
issue: [1344, 1345]
epic: 366
kind: feature
mode: gated
---

# Closet: recovered money, and a sale price that can be corrected (#1344, #1345)

## Problem

Sales now carry a price (#1343), but no page adds them up: Insights reads active garments only. A
mistyped or skipped price can be fixed only with the one-level Undo, and older sales have none, so
a total would stay wrong. The "Sold or donated" tile on Review counts decision rows, so a garment
sold, brought back and sold again counts twice.

The rules come from `2026-12-29-closet-listing-draft-spike-findings.md`, section 6 and story 5.

## Scope

In: a `recovered` block and card on Insights; reading and changing the price of a garment's current
sale, on its page; one counting rule for both and for the Review tile.

Out: charts, a date filter, donations' value, fees, a sales history page, a sale for a garment set
to `gone` by hand, changing the sale date.

## Decisions

Settled by the owner on 2027-01-01: the total is all time; the price can be corrected later; the
tile is fixed in the same work.

My calls:

1. **One rule, one place.** A garment's *current sale* is its latest decision, when that is `sold`
   and the garment is `gone`. Latest is `decided_on`, `created_at`, `id`, all descending. It lives in
   a new `backend/closet/sales.py`, and Insights, the sale routes and the tile all read it.
2. **The tile counts garments, not rows**: `gone`, with a latest decision of `sold` or `donated`
   dated this year. A piece sold and then brought back leaves the count, as it is not gone.
3. **`PATCH` needs the key.** `{}` is a 422, so a body that lost its price cannot clear one.
   `null` clears it.
4. **The price is read by its own request**, only on a `gone` garment's page. The garment list and
   `GarmentOut` stay as they are. A 404 shows nothing, which also covers the minutes when the site
   is live and the API is not.
5. **No migration and no ADR.** `garment_decisions.sold_price` already holds it.

## Solution

```mermaid
flowchart LR
  D[(garment_decisions)] --> C[sales.py: latest decision per garment]
  C --> I["GET /insights: recovered"] --> K[Recovered card]
  C --> T["GET /review: gone_this_year"]
  C --> S["GET and PATCH /garments/{id}/sale"] --> P[Sold garment's page]
```

### API

`GET /api/closet/insights` gains `recovered`:

| Field | Meaning |
|---|---|
| `sales` | Garments with a current sale |
| `unpriced` | Of those, without a price |
| `recovered` | Sum of `sold_price`, `"0.00"` when none |
| `paired` | Sales with a sale price and a price paid (`coalesce(garments.paid, garment_products.price)`, as the page's other blocks) |
| `sold_for`, `paid_for` | Sums over the paired sales; null when `paired` is 0 |

| Call | Answer |
|---|---|
| `GET /garments/{id}/sale` | 200 `{decided_on, sold_price}`, price null when not recorded |
| `PATCH /garments/{id}/sale` `{"sold_price": "12.50"}` or `null` | 200, the same body after the write |
| `PATCH` with `{}`, 0, negative, 1,000,000 or more, over two decimals | 422, nothing written |
| Either, no current sale or no such garment | 404 |
| Either, signed out | 401 |

`PATCH` locks the garment's row before it reads the latest decision, as Mark sold, Undo and the
hand save do. Undo after a correction still deletes the row and its price.

### Screen

Chosen by the owner on 2027-01-01: direction B, `mockups/2027-01-01-recovered-money/b-card.html`
(not in git). Its source is `tools/src/b.js` and `b.css` beside it.

**Insights.** A "Recovered" card, "all time", full width, last on the page. Left, a ledger: Sales,
With a price, With no price (only when above 0), Recovered. Right, when a sale has both prices, one
sentence and two bars, Sold for and Paid, drawn on the scale of the larger. The bars repeat the
sentence and are hidden from a screen reader.

| State | Card |
|---|---|
| No sales | No card |
| Every sale unpriced | "2 sales, none with a price." and "A price can be added on a sold piece’s page." |
| Some priced | The ledger |
| Some with both prices | Adds "4 of 9 sales have both prices: $268.00 back on $540.00 paid." ("All 5 sales have both prices", "This sale has both prices") |
| No active pieces | The page's empty state, with the card under it when there are sales |

**A sold garment's page.** Where "Listed for sale" was, a "Sale" card: Sold on, Price paid, and a
"Sold for" field that always holds the saved price.

- Save price and Cancel appear only while the field differs from what is saved. They are the outline
  and ghost buttons: the form's Save stays the page's one primary. Enter saves the price only.
- Emptying a saved price turns Save price into Clear price and says "Saving now clears the price
  ($45.00)." With nothing saved and nothing typed the line says "No price recorded."
- Escape or Cancel puts the saved price back. Refused amounts, the saving state and a failed save use
  Mark sold's words and keep what was typed. After a save: "Price saved." or "Price cleared." Focus
  stays in the field throughout.
- No current sale: no card. A failed read says so, with Try again. A 404 on a save reads the garment
  and the sale again.

My calls on top of the mockup:

1. Price paid shows what the total uses: the garment's own price, else the product's, then marked
   "(store price)"; "Not set" without either.
2. Right after Mark sold, the Undo toast and the card show together. Saving a price closes the toast,
   whose words would name the old price.
3. The garment form's Save never sends, clears or resets a price typed in the card.

Direction A (`a-line.html`) had one figure under Cost per wear and a "Sold" line that opened into
Mark sold's field. It was more compact; B shows the counts behind the total and needs no edit step.

## Tasks

Sonnet for each, tests first. Tasks 1 and 2 can run together (no shared file); 3 follows 2.

### 1. The rule, the block, the routes and the tile

Files: `backend/closet/sales.py` (new), `insights_routes.py`, `insights_schemas.py`,
`review_routes.py`, `schemas.py`, `backend/closet/README.md`, `backend/CLAUDE.md`, and the tests
`test_closet_insights.py`, `test_closet_review.py`, `test_closet_response_models.py` (route count).

- [ ] `recovered` follows its table, with and without active pieces.
- [ ] Not counted: donated, discarded, `gone` by hand, and sold, returned, then `gone` by hand.
      Sold twice counts once, with the second price. Decisions on one day are ordered by
      `created_at`, then `id`.
- [ ] Every row of the sale table has a test, and a refused price changes nothing.
- [ ] The tile counts a garment sold twice this year once, and leaves out one that was brought back.
      Its tests use fixed dates and cover December 31 and January 1.

### 2. The Recovered card

Files: `pages/AdminClosetInsights.jsx`, `content/closetInsights.js`, their tests.

- [ ] Each row of the state table, singular and plural.
- [ ] A body without `recovered` (the older API, during a deploy) draws the page with no card.

### 3. The sale card, and both pages in the browser

Files: a sale card component with its test, what it can share with `components/MarkSoldForm.jsx`,
`pages/AdminGarment.jsx`, `content/adminCopy.js`, `components/closetReviewClasses.js`, their tests,
`frontend/e2e/closet-mocks.js`, `frontend/e2e/admin-closet.spec.js`, `docs/design-system.md`,
`frontend/CLAUDE.md`, `frontend/changelog.md`.

- [ ] A price can be added, changed and cleared, and Mark sold behaves as before.
- [ ] Clearing is announced before it is saved, and Save price shows only while the field differs.
- [ ] Saving the garment form with an unsaved price in the card keeps that price and sends none of it.
- [ ] Mark sold, a price change, a save of the garment form and Undo work in any order, with no stale
      price shown.
- [ ] Keyboard and focus as the mockup. No sideways scroll and no axe violation at the review widths
      in both themes.
- [ ] Matches the mockup at 400px and 1280px, apart from the calls above.

## Ship notes

- No migration, so no rehearsal. No Gemini pass: no auth, secret, migration or public route changes.
- A real-backend check of the built site before the PR: sell, correct, clear, undo, and the total
  after each.
- Smoke check: the public smoke stays green; no public payload carries a price.
- The Home screenshots may need a refresh if the changelog entry has a new date.
- Rollback: redeploy the previous commit; no data changes shape.

## Risks

- The card shows nothing until the first sale: production had none on 2027-01-01 (read-only count),
  and one garment set to `gone` by hand.
- Deleting a garment removes its sale from the total. Accepted in the spike.
- A price correction has no Undo; the price can be typed again.
- The card puts a second save on the page. Its buttons show only after an edit and are not primary.

## Sources

`2026-12-29-closet-listing-draft-spike-findings.md`; `2026-12-31-sold-price-design.md`;
`backend/closet/insights_routes.py`, `review_routes.py`; `frontend/src/pages/AdminClosetInsights.jsx`,
`AdminGarment.jsx`; `frontend/src/components/MarkSoldForm.jsx`; `docs/design-system.md`.

## Second opinion

Not run (low-risk).
