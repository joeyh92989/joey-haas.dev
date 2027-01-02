---
type: design
status: done
issue: 1343
pr: 1366
epic: 366
kind: feature
mode: gated
---

# Closet: record what a garment sold for (#1343)

## Problem

Mark sold saves the date and nothing else, so what a sale brought back is lost. It is offered only
on Review, whose list leaves out any `listed` garment without a category, so such a garment cannot
be marked sold from any page.

The spike (`2026-12-29-closet-listing-draft-spike-findings.md`, sections 1, 5 and 6) settled the
storage. This plan settles the screen and the build.

## Scope

In: `garment_decisions.sold_price`; an optional price on `POST /garments/{id}/sold`; the price field
on Review and on a `listed` garment's page, each with Undo; every `listed` garment on Review; a
`kept` decision when a hand save brings a `gone` garment back.

Out: fees, shipping, the marketplace's name, a total on Insights (#1344), changing a price later
(#1345), the photo (#1342).

## Decisions

Confirmed by the owner on 2027-01-01:

| # | Decision | Choice |
|---|---|---|
| 1 | Where the price lives | On the sale's own row, `garment_decisions.sold_price`. Undo already deletes that row, and a second sale gets its own |
| 2 | A `gone` garment brought back by hand | Write a `kept` decision, so #1344 does not count the old sale. Side effect: Review does not flag the piece until the next season turn |
| 3 | Screen | Direction A, inline (see Screen) |

My calls:

1. **The answer repeats the price.** The site deploys before the API, and the API's deploy can be
   held for hours. The old route ignores a body, so a typed price would be dropped in silence.
   `/sold` answers with `sold_price`; when a price was sent and the answer lacks it, the page says
   "Marked sold, but the price wasn’t saved. Undo to try again later."
2. **The garment form follows the sale.** A form drawn before Mark sold must not put the piece back
   to `listed`. The form sends `status` only when it differs from what it was filled with (and
   `back_on` only with it, or for a changed month), so a page left open while the piece was sold
   elsewhere does not undo the sale. An `untagged` piece shows as `active` and sends nothing
   either: the route makes it active. When the garment's status changes outside the form, the form
   takes the new status and keeps its other unsaved edits.
3. **The hand save locks its row** before it compares the old status with the new one, as Review's
   writes do, so two saves cannot both write a `kept` row.
4. **Any status counts as brought back**: `gone` to `active`, `packed` or `listed`. Undo does not go
   through the hand save and writes no `kept` row.
5. **No ADR.** One nullable column; the alternative (a column on `garments`) is compared in the
   spike, section 5.

## Solution

```mermaid
flowchart LR
  R[Review: listed row] --> F[Price field, empty]
  G[Garment page, status listed] --> F
  F --> S["POST /garments/{id}/sold {sold_price?}"]
  S --> D[(garment_decisions: sold, date, sold_price)]
  S --> T[Toast with Undo]
  T --> U[POST /undo: deletes the row and its price]
  H[Hand save: gone to another status] --> K[(garment_decisions: kept)]
```

### Data

Migration `0053`, additive, no backfill:

- `garment_decisions.sold_price NUMERIC(8, 2) NULL`
- check `sold_price IS NULL OR (outcome = 'sold' AND sold_price > 0)`; every existing row is NULL

Downgrade drops both, and any recorded prices with them.

### API

| Call | Answer |
|---|---|
| `POST /garments/{id}/sold`, no body, `{}` or `{"sold_price": null}` | 200, `sold_price` null |
| `{"sold_price": "12.50"}` | 200, `sold_price` `"12.50"` |
| 0, negative, 1,000,000 or more, over two decimals | 422, nothing written |
| Not `listed` | 409, as now |

`GET /review` loads `listed` garments with their own query, without the category filter. The deck,
tiles and due-back keep the filter.

### Screen

Chosen mockup: `mockups/2026-12-31-sold-price/a-inline.html` (not in git). The row's buttons, or
the garment page's line, are replaced in place by the field and its own buttons.

- "Sold for (optional)", `$`, an empty number field (`inputmode="decimal"`, no placeholder), an
  outline Mark sold and a ghost Cancel. One row is open at a time.
- Opening focuses the field. Enter or Mark sold confirms; Escape or Cancel closes and returns focus
  to that Mark sold button. Nothing responds twice while saving.
- 0 says "Enter more than 0, or leave it empty." under the field. Other refused amounts get their
  own words there too, and so does a failed save, which keeps the price.
- The toast says "Sold: <name>, $45.00", or "Sold: <name>" without a price.

| After | Focus goes to |
|---|---|
| Sold on Review | Mark sold on the row that took its place, else the row before, else the deck |
| Sold on the garment page | Undo |
| Undo on the garment page | Mark sold |

One change to the mockup, my call: on Review the toast is drawn at the top of the page, out of sight
from the Listed list on a phone. After a sale it is drawn directly above that list instead, and stays
there when the last row has gone. Every other outcome keeps the toast where it is.

The garment page's "Listed for sale" line is a `<p>`; it becomes a `<div>` to hold the form.

The other direction, B (`b-sheet.html`), opens the repo's sheet with the garment's name above the
field. It has more room, but on a phone it opens where the keyboard does, with its buttons under the
field.

## Tasks

Sonnet for each, tests first. Task 1 and task 2 can run together; 3 follows both.

### 1. Column, route and Review's list

Files: `backend/migrations/versions/0053_garment_sold_price.py`, `backend/closet/models.py`,
`backend/closet/schemas.py`, `backend/closet/review_routes.py`,
`backend/closet/wardrobe/garments.py`, `backend/CLAUDE.md`, and the tests
`test_closet_review.py`, `test_closet_models.py`, `test_closet_response_models.py`,
`test_migrations.py`, `test_schema_check.py`, plus the hand-save tests beside the existing ones.

- [x] Every row of the API table has a test, and a refused price leaves the garment `listed`.
- [x] Undo removes the row and its price.
- [x] The check constraint refuses a price on another outcome, and a price of 0.
- [x] A `listed` garment without a category is on Review and can be marked sold, and does not enter
      the deck or the tiles.
- [x] `gone` to each other status by hand writes one `kept` row dated today; a save that leaves the
      garment `gone`, and an undo, write none.
- [x] `0053` passes upgrade, downgrade, upgrade and the Neon rehearsal.

### 2. The form follows the sale

Files: `frontend/src/components/GarmentForm.jsx` and its test.

- [x] A status changed from outside reaches the form, and an unsaved name edit survives it.
- [x] An unsaved status choice survives when the garment's own status has not changed.

### 3. The price field on both pages

Files: a shared component with its test, `components/closetReviewClasses.js`,
`content/adminCopy.js`, `pages/AdminClosetReview.jsx`, `pages/AdminGarment.jsx`, their tests,
`frontend/e2e/closet-mocks.js`, `frontend/e2e/admin-closet.spec.js`, `docs/design-system.md`,
`frontend/CLAUDE.md`, the changelog.

- [x] Mark sold opens an empty field on both pages; the suggested price never appears in it.
- [x] Empty saves; 0 is refused beside the field; a failed save keeps what was typed.
- [x] Both pages offer Undo, and after an undo the garment is `listed` again on both.
- [x] An answer without `sold_price`, when one was sent, shows call 1's words.
- [x] Marking sold on the garment page and then saving the form leaves the garment `gone`.
- [x] Keyboard and focus behave as the chosen mockup does.
- [x] The browser test covers both pages at the review widths and in both themes, with no sideways
      scroll and no axe violation, and covers sold, then undo.
- [x] After a sale on Review the toast is above the Listed list, also when no row is left.
- [x] Matches the chosen mockup at 400px and 1280px.

### 4. Learning

- [x] `docs/learnings.md`: a test of a period rule uses fixed dates and covers the period's last day
      (PR #1360).

## Ship notes

- Migration: `0053`, additive. Rehearsed by the `neon-rehearsal` job, applied by Deploy API.
- Finish review adds the Gemini pass, because the branch has a migration.
- Smoke check: the public smoke must stay green; no public payload carries the price. After the
  deploy, for the owner: mark the next real sale with its price.
- Rollback: redeploy the previous commit. The older code ignores the column, so prices already saved
  stay. Leave the migration in place.

## Risks

- Deleting a garment deletes its sale and price through the foreign key. Accepted in the spike.
- Undo is one level deep, so until #1345 a mistyped price can be fixed only while its undo is the
  latest.

## Sources

`2026-12-29-closet-listing-draft-spike-findings.md`; `backend/closet/review_routes.py`
(`mark_sold`, `undo`, `_load`); `backend/closet/wardrobe/garments.py` and `garment_fields.py`;
`frontend/src/components/GarmentForm.jsx` (`formFrom`, `bodyFrom`);
`frontend/src/pages/AdminGarment.jsx`; `docs/design-system.md`.

## Second opinion

Plan gate not run: no ADR. The storage decision was reviewed in the spike (findings 1, 4 and 9).

Final review (the branch has a migration), `gemini-4-neon-high`, conversation
`4cbe93af-efa6-41a6-ab82-b3a99633c9cd`, 2027-01-01, on `c3fd7d77`. A first run,
`c78ebed6-1dff-4ca2-8b78-04d1671dc874`, ended empty after a denied shell command. Verdict: fix first.
Each claim was checked in the code.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Undoing a sale of a garment deleted elsewhere shows it as listed | Important | Accepted: an answer without the garment's id is "not undone" |
| 2 | A page open since before tagging still sends `active` and can cancel a later sale | Important | Accepted: an untouched status is never sent |
| 3 | No ref guard on the garment page's writes | Important | Rejected: the buttons are disabled before a second click can land |
| 4 | The list's re-read after a sale is not awaited | Important | Rejected: both copies are patched at once and the re-read cancels an older one |
| 5 | Sold, brought back and marked gone by hand, then an old tab's Undo deletes the sale row | Important | Lowered to minor and noted: three hand steps and a stale tab; the sale was already superseded |
| 6 | An empty body with a JSON content type is untested | Minor | Accepted: test added; it works |
| 7 | A thrown error could leave the form on "Saving…" | Minor | Noted: the handlers catch their own failures |
| 8 | Focus after an undo whose re-read failed | Minor | Accepted, already in `1da57f5b`: Try again returns to the row |
| 9 | Focus misses when several rows leave the list at once | Minor | Accepted: the last row left takes it |
| 10 | Listed rows are read twice; a docstring names the wrong route | Minor | Docstring fixed. The second read is one small query and stays |
