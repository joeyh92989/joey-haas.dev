---
type: design
status: done
issue: 1341
pr: 1359
epic: 366
kind: feature
mode: gated
---

# Closet: draft a listing for a listed garment (#1341)

## Problem

Marking a garment `listed` records that it is for sale, and nothing after that helps to sell it. The
Sell checklist copies five lines before the garment is listed; a listed garment has no title, no
description to paste and no price to start from.

The spike (`2026-12-29-closet-listing-draft-spike-findings.md`, sections 1 to 3) settled the
content. This plan settles the screen and the build.

## Scope

In: the Draft listing panel, opened from each listed row on Review and from the page of a `listed`
garment; `sizes` on `GET /api/closet/review`.

Out: the photo (#1342), the sold price (#1343) and what follows it (#1344, #1345), stored drafts,
text written by a model, posting to a marketplace, resale lookups.

## Decisions

Confirmed by the owner on 2026-12-30:

| Decision | Choice |
|---|---|
| Screen | Direction C, the listing preview |
| Suggested price | 35% of the price paid, else of the store price; at least $5, never more than that price |
| Store wording | The product record's title and the store price stay out of the text |
| Private notes | They fill the Condition line, shown and editable before copying |

My calls:

1. **A check line for the notes.** When the Condition line comes from `notes`, "Check before you
   post" also says "Condition is your own note: read it first". The mockup has no such line. Notes
   may say more than a buyer should read, and in a preview they look like finished text.
2. **Missing facts named:** brand, colour, size, material and notes. A missing pattern is not named:
   most garments have none worth stating.
3. **"Add what you paid" from Review** links to `/admin/closet/<id>#price-paid`, and the garment
   page focuses that field once the garment has loaded. On the garment page it closes the sheet and
   focuses the field.
4. **The draft reads the saved garment.** Unsaved edits in the garment form are not in it.
5. **Closing the sheet drops the draft's edits and ticks**, as the spike says. Nothing is stored.
6. **Whole cents in the price sum**, so 35% never rounds the wrong way on a binary fraction.
7. **No ADR.** One additive response field, no new route, no schema change.

## Solution

Mockup: `mockups/2026-12-30-listing-draft/c-listing-preview.html` (not in git).

```mermaid
flowchart LR
  R[GET /closet/review: listed, sizes] --> S[ListingDraftSheet]
  P[GET /closet/profile: sizes] --> G[Garment page, status listed] --> S
  L[lib/listing.js: facts, draft, price] --> S
  L --> C[Sell checklist lines, unchanged]
  S --> B[Clipboard]
```

### Content: `frontend/src/lib/listing.js`

`// @ts-check`, pure, no React.

| Export | Returns |
|---|---|
| `listingFacts(garment, size)` | `{name, brand, color, size, material, pattern, notes}`, each a string or null |
| `listingDraft(garment, size)` | `{title, description, missing}`; `missing` lists the absent facts in a fixed order |
| `suggestedPrice(garment)` | `{kind: 'price', amount, source, basis}`, `{kind: 'ask'}` or null |

`RATE_PERCENT = 35` and `FLOOR_DOLLARS = 5` are named constants. `listingLines` in
`SellChecklistSheet.jsx` formats from `listingFacts` and keeps its fallback words, so its output is
the same as today.

Price table, which is also the unit test:

| `paid` | `product_price` | Result |
|---|---|---|
| `40.00` | any | 14, "35% of what you paid" |
| null | `180.00` | 63, "35% of the store price" |
| `10.00` | null | 5, "From what you paid" (floor) |
| `4.00` | null | 4, "From what you paid" (cap) |
| `50.00` | null | 18 (17.50 rounds up) |
| `0.00` | `180.00` | No price and no prompt: a recorded zero is kept |
| null | null | "Add what you paid" |

### Screen: `frontend/src/components/ListingDraftSheet.jsx`

- `Sheet` with a wider maximum on desktop (52rem); full height on a phone. The head and the copy
  tray stay put and the middle scrolls.
- Photo or colour swatch, title, price with its label, description as plain text. Edit on the title
  and the description swaps in the standard textarea with a label and Done.
- "Check before you post" lists what is missing, and the notes line from call 1.
- The tray has Copy title, Copy description, Copy price. The next one not yet copied is the only
  primary. A copied one keeps a tick; editing that part clears it. A `role="status"` line says
  "Title copied. Next: description."
- Copying while a part is being edited commits the edit first.
- Refused clipboard: "Couldn’t copy. Select the text instead.", and the text is selected.
- The photo button of #1342 goes under the photo, not in the tray.

| State | Panel |
|---|---|
| No name and no subtype | No title and no Copy title; "No name: add one to get a title" |
| No price known | "Add what you paid"; no Copy price |
| Base under $1 | No price line and no Copy price |
| Garment page, profile still loading, no size of its own | "Loading your sizes…" in place of the draft |
| Garment page, profile failed, no size of its own | Draft without a size; "Your sizes couldn’t be read" |
| No size for the category | Draft without a size; "No size" |

Accessibility: 44px targets on a phone, focus lands on the next Copy button, ticks are also in the
button's name, focus returns to the button that opened the sheet (`Sheet` does this).

### API

`ReviewOut` gains `sizes: dict[str, str]`, from the profile the route already reads
(`backend/closet/review_routes.py`, `sizes = profile.get("sizes") or {}`). No new query. The page
treats a missing `sizes` as `{}`, because the site and the API deploy separately.

## Tasks

Sonnet for each, tests first.

### 1. Listing content

Files: `frontend/src/lib/listing.js`, `listing.test.js`, `components/SellChecklistSheet.jsx` and its
test.

- [x] Title and description follow the spike's section 2, including the invented Northfold example,
      word for word.
- [x] Brand or colour is left out of the title when the name already contains it, ignoring case.
- [x] The category value never appears in the text.
- [x] The price table above passes row by row.
- [x] A test pins the Sell checklist's full output, written against the old code before the change.

### 2. Sizes on the review response

Files: `backend/closet/schemas.py`, `backend/closet/review_routes.py`,
`backend/tests/test_closet_review.py`, `backend/tests/test_closet_response_models.py`,
`frontend/e2e/closet-mocks.js`.

- [x] `sizes` carries the profile's sizes, and `{}` when there are none.
- [x] The response keys test includes it.

### 3. The panel and its two entries

Depends on 1 and 2. Files: `components/ListingDraftSheet.jsx` and its test,
`components/closetReviewClasses.js`, `content/adminCopy.js`, `pages/AdminClosetReview.jsx`,
`pages/AdminGarment.jsx`, `components/GarmentForm.jsx` (the id on Price paid), the page tests,
`frontend/e2e/admin-closet.spec.js`, `frontend/changelog.md`, `docs/design-system.md`,
`frontend/CLAUDE.md`.

- [x] Draft listing opens from each listed row, and from a garment's page only while it is `listed`.
- [x] Every state in the table above has a test, and so does a refused clipboard.
- [x] A test covers copy order, ticks, and an edit clearing its tick.
- [x] Copied text equals what is shown, after an edit too. Copy price copies the number alone.
- [x] `#price-paid` focuses the field, from Review and on the garment page.
- [x] The admin browser test opens the sheet at each review width in both themes with no sideways
      scroll and no axe violation, and reads the clipboard once.
- [x] Matches `c-listing-preview.html` at 400px and 1280px, apart from call 1.
- [x] Changelog entry added.

## Ship notes

- Migration: none.
- Smoke check: the public smoke is unaffected; the review route's keys are covered by the backend
  test. After the deploy, for the owner: draft one listing on a phone and paste it.
- A changelog entry under a new date heading moves the Home visual baselines by a few pixels. If
  `e2e-shard (rest)` fails on them alone, run `update-visual-baselines.yml` on the branch.
- Rollback: redeploy the previous commit; nothing is stored.

## Rejected directions

- **A, bottom sheet:** the cheapest, but on a phone its Copy buttons sit high and it forgets what
  was copied.
- **B, inline in the row:** pushes the page down by about a screen, and gives the garment page two
  sets of fields.

## Risks

- A phone browser may reload the tab after a switch to another app. The draft is then rebuilt from
  the garment, and edits and ticks are lost. Accepted for this story.
- Not proven until tried: the sheet on a real phone.

## Sources

`2026-12-29-closet-listing-draft-spike-findings.md`; `docs/design-system.md` (one primary button per
view, `Sheet`, phone targets); `frontend/src/components/Sheet.jsx`;
`frontend/src/pages/AdminClosetReview.jsx`; `frontend/src/pages/AdminGarment.jsx`;
`backend/closet/review_routes.py`.

## Second opinion

Not run (low-risk): admin only, no migration, no public payload, no ADR.
