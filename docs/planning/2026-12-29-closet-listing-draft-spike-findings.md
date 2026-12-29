---
type: spike-findings
status: done
issue: 1296
epic: 366
kind: spike
mode: auto
---

# Closet listing draft and sold price: spike findings (#1296)

Card: `2026-12-29-closet-listing-draft-spike-card.md`. Brief:
`2026-12-22-shelf-closet-backlog-brief.md`, section 2c. Line numbers are as of `934fccbe`.

## Recommendation in one table

| Question | Recommendation | Joey to confirm |
|---|---|---|
| Reuse of `listingLines` | A shared facts helper in `frontend/src/lib/` that both the checklist and the draft format | No |
| Draft fields | An editable title and description, and a suggested price. A missing fact is left out of the copied text | Yes (wording) |
| Suggested price | 35% of price paid, else product price, at least $5, never more than that price | Yes |
| Photo download | Converted to JPEG on white in the browser, then shared or saved. No new route | Yes (JPEG, 800px) |
| `sold_price` | Nullable column on `garment_decisions`, above zero; undo deletes the row and the price | Yes (stored data) |
| Recovered money | A card on Closet insights, all time, for `gone` garments whose latest decision is `sold` | Yes |

## 1. Reusing `listingLines`

`listingLines(garment, size)` (`frontend/src/components/SellChecklistSheet.jsx:27-35`) returns five
label and value pairs: Item, Brand, Size, Condition, Material. Its size rule is tested
(`frontend/src/components/SellChecklistSheet.test.jsx:7-16`). It cannot be reused as it stands,
because the fallback words are built in (`SellChecklistSheet.jsx:29-33`), and `garmentTitle` adds
"Unnamed" (`frontend/src/lib/closet.js:125-129`).

Recommendation:

- Add `frontend/src/lib/listing.js`, starting with `// @ts-check` (`frontend/CLAUDE.md:43-44`). A
  `listingFacts(garment, size)` helper returns each fact or null. `listingLines` and the draft both
  format from it, and the checklist's output does not change.
- One panel component, used on the Review page's listed rows and on the page of a `listed` garment.

The listed rows carry no profile size. They are plain `GarmentOut` objects
(`backend/closet/review_routes.py:376`); only deck cards get the fallback (`:369-371`). The route
already holds the sizes (`:350`), so `ReviewOut` (`backend/closet/schemas.py:517-527`) should
return them as `sizes`. No new query and no second request.

The garment page reads `/api/closet/profile` in an effect that keeps only the wash thresholds and
ignores failure (`frontend/src/pages/AdminGarment.jsx:82-93`). There, an unread profile must not
look like a missing size:

| State, garment has no size of its own | Panel |
|---|---|
| Profile still loading | Waits before building the draft |
| Profile read failed | Builds without a size and says "Your sizes couldn't be read" |
| Profile read, no size for the category | Builds without a size and says "No size" |

A `listed` garment with no category is missing from Review today: the list is built from garments
that have one (`review_routes.py:213`, `:376`), while a hand save can set `listed` on any garment
(`backend/closet/wardrobe/base.py:51-56`). Review should load listed garments with their own query,
without the category filter. The deck keeps the filter. Mark sold already works without a category
(`review_routes.py:488-504`).

## 2. Draft fields and template

All the facts are already on `GarmentOut` (`backend/closet/schemas.py:35-87`). No new column and no
model call.

**Title**: these phrases joined with spaces, each only if present.

1. `brand`
2. `name`, else `subtype`
3. `color_name` (the store's wording), else `primary_color`
4. `Size ` and the size

Brand or colour is skipped when the name already contains that whole phrase, ignoring case. Phrases
are never cut into words, so a two-word colour stays whole. With no `name` and no `subtype` there
is no title and the panel asks for a name. The category value (`mid`, `outer`) is the planner's
slot and is never written into a listing.

**Description**: one line per fact, a blank line, then condition.

```text
Brand: <brand>
Color: <color_name, else primary_color>
Size: <garment.size, else the profile's size>
Material: <material>
Pattern: <pattern, unless "solid">

Condition: <notes>
```

A line with no fact is left out. With no notes the panel says "No notes: look it over" beside the
box, and no condition line is written.

An invented example:

```text
Title:       Northfold Oxford shirt Heather Navy Size M

Description: Brand: Northfold
             Color: Heather Navy
             Size: M
             Material: Cotton

             Condition: Small mark on the left cuff.

Price:       14
```

| Button | Copies |
|---|---|
| Copy title | The title box |
| Copy description | The description box, condition included |
| Copy price | The number alone, shown only when there is a suggestion |

The two boxes are editable. `notes` is private free text that may hold more than condition, so it
is read in the box before it is pasted anywhere. Nothing is stored; edits last until the panel
closes. The product record's title and the store price are left out of the text (for Joey to
confirm): the title is the store's wording and the price may have been a sale price.

The Sell checklist copies its fallbacks today (`SellChecklistSheet.jsx:29-33`, `:86`). That suits a
checklist and stays as it is.

## 3. Suggested price

The effective price is `paid`, else the product's price
(`backend/closet/insights_routes.py:58-59`, `backend/closet/schemas.py:83-87`). Both reach the page
as decimal strings, on Review's listed rows too (`review_routes.py:311`, `:321`).

For Joey to confirm:

- `base = paid ?? product_price`. `??`, so a recorded `0.00` is not replaced by the store price.
- Suggestion: 35% of the base in whole dollars, raised to $5, then capped at the base rounded down.

| Base | Panel |
|---|---|
| None | "Add what you paid" |
| Under $1, including 0 | No figure and no prompt |
| $1 to under $15 | The floor or the base applies, for example $4.00 gives 4; labelled "From what you paid" |
| $15 and over | "35% of what you paid" |

With a store price the label says "store price" in place of "what you paid". Condition, wears and
brand do not change the figure, as there is no resale data to base that on. The 35% and the $5 are
taste, drawn from no market source; keep them as named constants.

## 4. Photo download

What is stored:

- One WebP per garment, long edge at most 800px; the original is never kept
  (`backend/closet/models.py:218-221`, `backend/closet/images.py:180-183`).
- An optional cutout, WebP with alpha, the same size as the photo
  (`backend/closet/wardrobe/cutout_jobs.py:196-203`). The image URL asks for it only while
  `cutout_state` is `ready` (`backend/closet/wardrobe/garment_out.py:55-61`).

Review's payload never reads the cutout state (`review_routes.py:303`, `:313-322`), so a listed
row's `image` is always the stored photo. It should read `image_states`
(`garment_out.py:149-166`), which is one query and loads no image bytes, and pass the state to
`garment_out`. Review's thumbnails then show cutouts too.

Recommendation, converted in the browser:

- `apiFetch(garment.image)` sends the session (`frontend/src/lib/api.js:15-17`), and the API allows
  credentialed reads from the site (`backend/main.py:153-159`).
- Draw the image on a canvas filled white and export `image/jpeg` at quality 0.9. The cutout is
  chosen when `ready`, and `rejected`, `off` and `none` fall to the stored photo, because
  `garment.image` already points at the right one.
- Prepare the file when the panel opens. Offer it with `navigator.share` where `canShare` accepts
  files, else save it through an object URL as `SaveCardButton` does
  (`frontend/src/components/SaveCardButton.jsx:9-17`). Preparing first keeps the share call
  directly on the tap.
- A failed read stays in the panel as a message, and the draft's edits are kept.
- A garment with no photo (`image` is null) shows no photo button.

`SaveCardButton` covers the save half. Sharing is new: the repository has no `navigator.share` call.
One risk to test while building: the same URL may already be cached from an `<img>` request without
CORS headers, so the fetch should pass `cache: 'reload'`.

A server route was the other option. It was dropped because a plain link to it replaces the page
with a JSON error on an expired session (`backend/core/auth.py:84-90`), a missing photo or a failed
cold start, losing the draft.

A throwaway trial on a generated 600x800 image (Pillow, not the browser's encoder) gave these
sizes, which are only indicative:

| Source | WebP stored | JPEG q90 on white | PNG |
|---|---|---|---|
| Photo | 130 KB | 190 KB | 755 KB |
| Cutout with alpha | 70 KB | 118 KB | 487 KB |

JPEG over PNG, for Joey to confirm: it is about a quarter of the size in the trial, and the white
ground removes the need for alpha. The brief said "cutout PNG".

Two limits:

- The download is at most 800px. Larger would need the original kept at upload, a separate storage
  decision that helps only new photos. For Joey to confirm that 800px is enough.
- A garment imported without a photo gets the store's product photo
  (`backend/closet/product.py:234-235`), and nothing records where a photo came from. Such a file
  does not show the item's condition and may not be allowed on a resale site. The panel says to
  check the photo is Joey's own.

Not tested: what the phone does with a shared or saved file.

## 5. Where `sold_price` lives

For Joey to confirm: `garment_decisions.sold_price`, `Numeric(8, 2)`, nullable.

| | `garment_decisions` | `garments` |
|---|---|---|
| Meaning | A fact about one sale, beside its date (`backend/closet/models.py:561-579`) | A fact about the piece that is only true while it is gone |
| Undo | Already correct: undo deletes the decision rows it wrote (`review_routes.py:606-613`) | `_remember` stores only status and `back_on` (`review_routes.py:397-406`), so it would have to learn the column |
| Sold twice | Two rows, each with its price | The second overwrites the first |
| Hand status change | Price stays with its sale | A stale price sits on an active piece |

- Migration, additive: add the column, and a check constraint
  `sold_price IS NULL OR (outcome = 'sold' AND sold_price > 0)`. Existing rows are all NULL, so it
  holds with no backfill. Take the next free revision number when the story is built (`0051` is the
  latest now).
- `POST /garments/{id}/sold` takes an optional body `{"sold_price": "12.50"}`: above 0, under
  1,000,000, two decimals. Zero is refused; a giveaway is a donation. No body still works, so an
  old page and the existing test (`backend/tests/test_closet_review.py:509`) are unaffected.
- Mark sold opens an inline price field, empty, with a confirm button. It is not prefilled, so an
  unedited suggestion is never saved as a sale.
- Mark sold is offered on Review and on the page of a `listed` garment, each with Undo.
- **Undo** removes the row and its price. If the garment was changed by hand in between, undo
  leaves it and keeps the row, as now (`review_routes.py:596-602`).
- **Deleting** a garment removes its decisions through the foreign key
  (`backend/closet/models.py:117-123`, `:572`), so its money leaves the total. Accepted.
- Admin only. No public payload carries it.

Undo is one level deep, and sales made before this ships have no price. The last story adds a way
to fill one in.

## 6. Recovered money in Closet insights

Every existing block filters on `status = active`
(`backend/closet/insights_routes.py:57`), so sold garments are in none of them.

**Which garments count:** status `gone`, and the latest decision of any kind is `sold`. Latest is
`decided_on`, then `created_at`, then `id`, all descending (`decided_on` is a date, so two
decisions on one day need the other two). A donation also ends `gone`
(`review_routes.py:114`), and its `donated` row is then the latest.

**Returned by hand:** a hand save can move a sold garment back and later set it `gone` again
(`backend/closet/wardrobe/garment_fields.py:77-80`), writing no decision, so the old `sold` row
would still be latest. The smallest fix: when a hand save moves a garment from `gone` to any other
status (`backend/closet/wardrobe/garments.py:55-67`), write a `kept` decision. It needs no new
column or outcome. Its one side effect is that the piece stays out of the Review deck until the
next season turn (`review_routes.py:246-252`), which suits a piece deliberately brought back. For
Joey to confirm, as it writes a row.

The block returns:

| Field | Meaning |
|---|---|
| `sales` | Garments that count |
| `unpriced` | Of those, sales with no price |
| `recovered` | Sum of `sold_price` |
| `paired` | Sales with both a sale price and an effective price |
| `sold_for`, `paid_for` | Sums over the paired sales; null when `paired` is 0 |

| State | Card |
|---|---|
| `sales` is 0 | No card |
| All sales unpriced | "N sales, none with a price" |
| Some priced | "Recovered $X from N sales", plus "M with no price" when M is above 0 |
| `paired` above 0 | Adds "$A back on $B paid" |

All time, for Joey to confirm. The card sits outside the page's "no active pieces" gate
(`frontend/src/pages/AdminClosetInsights.jsx:307-314`) and outside the no-prices empty state. With
no sales an empty closet still shows its one empty state
(`frontend/src/pages/AdminClosetInsights.test.jsx:392-397`).

## Proposed stories

In dependency order. Not filed: the main session files them as sub-issues of #366. Stories 1 and 3
can run in parallel. Story 3 carries the only migration.

### 1. Draft a listing for a listed garment

**Problem:** The checklist copies a few lines before a garment is listed. A listed garment has no
draft and no suggested price.

**Acceptance criteria:**

- [ ] A Draft listing panel opens from each listed row on Review and from a `listed` garment's page.
- [ ] Title and description follow the template in section 2, with the three Copy buttons.
- [ ] A missing fact is absent from the copied text, and the panel names what is missing.
- [ ] `ReviewOut` returns `sizes`. The garment page's three size states follow section 1.
- [ ] The suggested price follows section 3.
- [ ] A refused clipboard leaves the text selectable.
- [ ] The Sell checklist's lines and copied text are unchanged.
- [ ] Vitest covers the facts helper, the template, the price table and the size states. The review
      response keys test is updated.

**Out of scope:** storing drafts, model-written text, marketplace posting, resale lookups, the photo.

### 2. Get the listing photo as a JPEG

Depends on story 1 for its place in the panel.

**Problem:** Stored photos are WebP, the original is not kept, and there is no download.

**Acceptance criteria:**

- [ ] Review's payload carries each garment's cutout state and points `image` at a `ready` cutout.
- [ ] The panel makes a JPEG on white from `garment.image`, then shares it, or saves it where files
      cannot be shared.
- [ ] No photo means no button. A failed read shows a message and keeps the draft.
- [ ] The panel says to check the photo is Joey's own and not the store's.
- [ ] Vitest covers share, the save fallback, no photo and a failed read, with the canvas stubbed.
      A Playwright test saves the file and checks that it is a JPEG with a white corner.
- [ ] A backend test covers `ready`, `rejected` and `off` in the review payload.

**After deploy, for Joey (does not block the merge):** on the phone, save or share one photo and
attach it to a listing.

**Out of scope:** a server conversion route, keeping originals, larger sizes, PNG, several photos.

### 3. Record what a garment sold for

**Problem:** Mark sold records the date only, and a listed garment with no category cannot be
marked sold from any page.

**Acceptance criteria:**

- [ ] An additive migration adds `garment_decisions.sold_price` and the check constraint.
- [ ] `POST /garments/{id}/sold` accepts an optional price above 0.
- [ ] Mark sold, on Review and on a `listed` garment's page, offers an empty price field. Leaving it
      empty still marks the garment sold. Both places offer Undo.
- [ ] Review lists every `listed` garment, with or without a category.
- [ ] A hand save that moves a garment out of `gone` writes a `kept` decision.
- [ ] Backend tests cover with a price, without, zero, undo, the uncategorised row and the hand
      return. The migration passes upgrade, downgrade, upgrade and the Neon rehearsal.

**Out of scope:** fees, shipping, marketplace name, editing a price later.

### 4. Show recovered money in Closet insights

Depends on story 3.

**Problem:** Insights counts active garments only, so what sales brought back is invisible.

**Acceptance criteria:**

- [ ] `GET /api/closet/insights` returns the block in section 6.
- [ ] Not counted: donated, marked gone by hand, and sold then returned by hand then gone by hand.
      A garment sold twice counts once.
- [ ] The card follows the four states in section 6, including with zero active pieces.
- [ ] A changelog entry is added.
- [ ] Backend and page tests cover the cases above.

**Out of scope:** charts, a date filter, donations, changing the other blocks.

### 5. Add or correct a sale price later

Depends on story 3. For Joey to confirm that it is wanted.

**Problem:** A mistyped or skipped price can only be fixed by the one-level undo, and earlier sales
have none.

**Contract:**

| Call | Answer |
|---|---|
| `GET /api/closet/garments/{id}/sale` | `{decided_on, sold_price}`, price null when not recorded |
| `PATCH /api/closet/garments/{id}/sale` with `{"sold_price": "12.50"}` or `null` | The same body after the write |
| Either, on a garment that does not count under section 6 | 404 |
| Either, signed out | 401 |

**Acceptance criteria:**

- [ ] Both routes follow the contract, with a response model. The price has story 3's limits.
- [ ] A `gone` garment's page reads the route and shows the sale date and price; on 404 it shows
      nothing. The garment list and `GarmentOut` are unchanged.
- [ ] The price can be set, changed or cleared.
- [ ] Backend and page tests cover each row of the contract. The route count in
      `backend/tests/test_closet_response_models.py:94` is updated.

**Out of scope:** creating a sale for a garment marked gone by hand, and a sales history page.

## Sources

The files and lines cited above, all in this repository. No outside source was used, and no claim
here rests on a marketplace's rules.

## Second opinion

Spike findings gate, `gemini-4-carbon-medium`, conversation
`8583a5b8-6556-4c28-a526-b9c8eeb93ae6`, 2026-12-29. Verdict: fix first. Each claim was checked in
the code before the change above.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Insights would count a donated or discarded piece that had an earlier `sold` row | Critical | Accepted: latest decision overall, ordered; a hand return writes `kept` |
| 2 | A plain link to a server photo route fails onto a JSON page | Critical | Accepted: converted in the browser, no route; Review reads cutout state |
| 3 | The price correction story had no read or write contract | Important | Accepted: contract added to story 5 |
| 4 | A listed piece with no category cannot be marked sold | Important | Accepted: listed on Review, Mark sold on the garment page |
| 5 | A second profile read, and an unread profile shown as "No size" | Important | Accepted: `sizes` on `ReviewOut`; three states on the garment page |
| 6 | The phone check cannot block a merge, and smoke does not cover it | Important | Accepted: automated criteria; phone check after deploy |
| 7 | No template or copy contract; slot names and split colours in titles | Important | Accepted: template, example and buttons |
| 8 | Two empty states, and "$0.00 back on $0.00 paid" | Important | Accepted: no card without sales, `paired` added |
| 9 | Price edge cases: floor above price paid, zero paid, zero sale | Minor | Accepted: capped, sale above 0, check constraint |
| 10 | Wrong citations, and `listingLines` bakes in fallback words | Minor | Accepted: citations redone; facts helper |
