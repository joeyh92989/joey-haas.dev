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

Proposed mockup: `mockups/2027-01-01-recovered-money/a-line.html` (not in git).

**Insights.** A full-width "Recovered" card, "all time", directly under Cost per wear.

| State | Card |
|---|---|
| No sales | No card |
| Every sale unpriced | "2 sales, none with a price", and "A price can be added on a sold piece’s page." |
| Some priced | The sum as the large figure, then "from 7 sales; 2 more with no price" |
| Some with both prices | Adds "$268.00 back on $540.00 paid" and "Counts only the 4 sales with both a sale price and a price paid." |
| No active pieces | The page's empty state, with the card under it when there are sales |

**A sold garment's page.** Where "Listed for sale" was, a "Sold" line: "Dec 28, 2026 for $45.00" with
Change price, or "Dec 28, 2026, no price recorded" with Add price. The button opens Mark sold's field
in place, filled with the current price and selected.

- Emptying a saved price turns Save price into Clear price and says "Saving now clears the price
  ($45.00)."
- Refused amounts, Enter, Escape, the saving state and a failed save work as in Mark sold. After a
  save the line shows the new price, says "Price saved." or "Price cleared.", and its button has
  focus.
- No current sale: no line. A failed read says so, with Try again. A 404 on a save reads the garment
  and the sale again.

Changes to the mockup, my calls:

1. It read "from 9 sales; 2 with no price". The total comes from the 7 priced ones, and Unworn value
   already counts that way ("11 priced pieces not worn; 3 more with no price").
2. Right after Mark sold, the Undo toast and the line show together. Saving a price closes the toast,
   whose words would name the old price.

Direction B (`b-card.html`) has a ledger with two bars as the last card, and a Sale card whose price
field is always open. It shows the counts more clearly, but puts a second live field and save button
above the garment form's own, and the card is far down on a phone.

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

### 3. The sale line, and both pages in the browser

Files: `components/MarkSoldForm.jsx` or a shared field taken from it, a sale line component,
`pages/AdminGarment.jsx`, `content/adminCopy.js`, `components/closetReviewClasses.js`, their tests,
`frontend/e2e/closet-mocks.js`, `frontend/e2e/admin-closet.spec.js`, `docs/design-system.md`,
`frontend/CLAUDE.md`, `frontend/changelog.md`.

- [ ] A price can be added, changed and cleared, and Mark sold behaves as before.
- [ ] Clearing is announced before it is saved.
- [ ] Mark sold, a price change, a save of the garment form and Undo work in any order, with no stale
      price shown.
- [ ] Keyboard and focus as the mockup. No sideways scroll and no axe violation at the review widths
      in both themes.
- [ ] Matches the mockup at 400px and 1280px, apart from the two changes above.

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
- A price correction has no Undo; the field can be opened again.

## Sources

`2026-12-29-closet-listing-draft-spike-findings.md`; `2026-12-31-sold-price-design.md`;
`backend/closet/insights_routes.py`, `review_routes.py`; `frontend/src/pages/AdminClosetInsights.jsx`,
`AdminGarment.jsx`; `frontend/src/components/MarkSoldForm.jsx`; `docs/design-system.md`.

## Second opinion

Not run (low-risk).
