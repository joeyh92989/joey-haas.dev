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
| Reuse of `listingLines` | Move it to `frontend/src/lib/`, build the draft on the same facts, read profile sizes in the page | No |
| Draft fields | Title, description, condition, suggested price. A missing fact is left out of the copied text | Yes (wording) |
| Suggested price | 35% of price paid, else product price, whole dollars, at least $5 | Yes |
| Photo download | A server route that returns a JPEG on white, cutout when `ready`, else the stored photo | Yes (JPEG, 800px) |
| `sold_price` | Nullable column on `garment_decisions`; undo deletes the row and the price with it | Yes (stored data) |
| Recovered money | A "Recovered" card on Closet insights, all time, over garments that are `gone` with a sale | Yes |

## 1. Reusing `listingLines`

`listingLines(garment, size)` (`frontend/src/components/SellChecklistSheet.jsx:27-35`) returns five
label and value pairs: Item, Brand, Size, Condition, Material. It is pure, and its size rule is
tested (`SellChecklistSheet.test.jsx:7-16`). Its own comment says the garment's size wins over the
passed one.

The listed rows are plain `GarmentOut` objects (`backend/closet/review_routes.py:375`). Only deck
cards get the profile's size as a fallback (`review_routes.py:366-368`). `AdminGarment` has no such
fallback either, but it already reads `/api/closet/profile` for the wash thresholds
(`frontend/src/pages/AdminGarment.jsx:82-93`), and that body carries `sizes`
(`backend/closet/wardrobe/profile_rules.py:207`).

Recommendation:

- Move `listingLines` to `frontend/src/lib/listing.js` and add the draft builder beside it. The
  Sell checklist keeps its five lines and its output.
- The draft panel passes `sizes[garment.category]` from the profile. No change to `ReviewOut`.
- One panel component, used on the Review page's listed rows and on the garment page when the
  status is `listed`.

The garment page matters for a second reason. A garment can be set to `listed` by hand
(`backend/closet/wardrobe/base.py:51-56`), and Review's list is built only from garments with a
category (`review_routes.py:204-208`), so an untagged-category piece would not appear there.

## 2. Draft fields

All of these are already on `GarmentOut` (`backend/closet/schemas.py:35-87`). The draft needs no
new column and no model call.

| Draft field | Source | When missing |
|---|---|---|
| Title | brand, then `name`, else `subtype`, else category; then colour and size. A word already in the name is not repeated | Each part is dropped. With no name, subtype or category, the panel asks for a name and offers no title |
| Colour | `color_name` (the store's wording), else `primary_color` | Left out |
| Size | `garment.size`, else the profile's size for the category | Left out, and the panel says "No size" |
| Material | `material` | Left out |
| Pattern | `pattern`, when it is not "solid" | Left out |
| Condition | `notes` | Left out, and the panel says "No notes: look it over" |
| Suggested price | Section 3 | No figure, with "Add what you paid" |

The Sell checklist copies its placeholders today: "Unknown", "Not on the profile" and "No notes:
look it over" go to the clipboard (`SellChecklistSheet.jsx:30-33`, `:86`). That is fine for a
checklist and wrong for a listing, so the draft shows gaps on screen and leaves them out of the
copied text.

`notes` is private free text that may hold more than condition. The draft puts it in an editable
box before Copy, so it is read before it is pasted anywhere.

The draft is built when the panel opens and is not stored. Edits last until the panel closes. The
product record's `title` and the store price are left out of the listing text (for Joey to
confirm): the title is the store's wording and the price may have been a sale price.

## 3. Suggested price

The effective price is already defined as `paid`, else the product's price
(`backend/closet/insights_routes.py:58-59`, `schemas.py:83-85`). Both reach the page as decimal
strings, on Review's listed rows too (`review_routes.py:351`, `:359`).

Recommendation, for Joey to confirm:

- `base = paid ?? product_price`. `??`, so a recorded `0.00` is not replaced by the store price.
- Suggested ask: `base * 0.35`, rounded to a whole dollar, with a floor of $5.
- No suggestion when the base is missing or zero.
- The panel says which price it used, for example "35% of what you paid".
- Condition, wears and brand do not change the figure. There is no resale data to base that on.

The 35% and the $5 floor are taste. They are not drawn from any market source. Keep both as named
constants.

## 4. Photo download

What is stored:

- One WebP per garment, long edge at most 800px; the original is never kept
  (`backend/closet/models.py:218-221`, `backend/closet/images.py:180-183`).
- An optional cutout, WebP with alpha, the same size as the photo
  (`backend/closet/wardrobe/cutout_jobs.py:196-203`), served only while `cutout_state` is `ready`
  (`backend/closet/wardrobe/photos.py:288-290`).

Two things rule out a plain link to the current image URL. Review's payload never reads the cutout
state, so a listed row's `image` is always the stored photo (`review_routes.py:353-360`,
`schemas.py:65-68`). And the API is a different origin from the site, where the browser ignores a
link's `download` attribute.

Trial (throwaway, a generated 600x800 image, Pillow):

| Source | WebP stored | JPEG q90 on white | PNG | Convert time |
|---|---|---|---|---|
| Photo | 130 KB | 190 KB | 755 KB | 8 ms |
| Cutout with alpha | 70 KB | 118 KB | 487 KB | 5 ms |

The transparent corner came out pure white in the JPEG. Sizes are from a noisy synthetic image and
are only indicative.

Recommendation:

- A new admin route, `GET /api/closet/garments/{id}/listing-photo`. It takes the cutout when
  `ready`, else the stored photo (`rejected`, `off` and `none` all fall to the photo), flattens
  onto white as `_flatten` does (`images.py:99-108`) and returns a JPEG with
  `Content-Disposition: attachment`.
- The page is then a plain link. The session cookie goes with it because the two hosts share a
  domain (`frontend/src/lib/api.js:4-7`).
- A garment with no photo (`image` is null) shows no download. The route answers 404.

JPEG over PNG, for Joey to confirm: it is a quarter of the size in the trial, and the white ground
removes the need for alpha. The brief said "cutout PNG".

Two limits to know before building:

- The download is at most 800px. A larger one would need the original kept at upload, which is a
  separate storage decision and helps only new photos. For Joey to confirm that 800px is enough.
- A garment imported without a photo gets the store's product photo
  (`backend/closet/product.py:232-235`), and nothing records where a photo came from. Such a
  download is the store's picture, which does not show the item's condition and may not be allowed
  on a resale site. The panel should say to check the photo is Joey's own.

Not tested: how an attachment download behaves on Joey's phone. It may land in Files and not in
Photos. The story's smoke check covers it.

## 5. Where `sold_price` lives

Recommendation, for Joey to confirm: `garment_decisions.sold_price`, `Numeric(8, 2)`, nullable.

| | `garment_decisions` | `garments` |
|---|---|---|
| Meaning | A fact about one sale, beside its date (`models.py:561-579`) | A fact about the piece that is only true while it is gone |
| Undo | Already correct: undo deletes the decision rows it wrote (`review_routes.py:607-613`) | `_remember` stores only status and `back_on` (`review_routes.py:405-414`), so it would have to learn the column |
| Sold twice | Two rows, each with its price | The second overwrites the first |
| Hand status change | Price stays with its sale | A stale price sits on an active piece |

- Migration: add the column only. No rewrite and no backfill. Take the next free revision number
  when the story is built (`0051` is the latest now).
- `POST /garments/{id}/sold` takes an optional body `{"sold_price": "12.50"}`, validated like
  `paid` (`backend/closet/wardrobe/schemas.py:49-52`). No body still works, so an old page and the
  existing tests (`backend/tests/test_closet_review.py:509`) are unaffected.
- Mark sold opens an inline price field, empty, with a confirm button. It is not prefilled with the
  suggestion, so an unedited guess is never saved as a sale.
- **Undo** removes the row, and the price with it. Marking sold again asks again. If the garment
  was changed by hand in between, undo leaves it and keeps the row, as it does now
  (`review_routes.py:590-596`).
- **Deleting** a garment removes its decisions through the foreign key (`models.py:115-121`, `:572`), so
  its money leaves the total. Accepted.
- Admin only. No public payload carries it.

Undo is one level deep, and sales made before this ships have no price. Without a way to add one
later, the total stays low for good. The last proposed story covers that.

## 6. Recovered money in Closet insights

Every existing block filters on `status = active` (`insights_routes.py:57`), so sold garments are
in none of them. Recovered money is its own block and query:

- Count a garment when its status is `gone` and it has a `sold` decision. Use its latest `sold`
  decision. The status test drops a sale that was reversed by hand, and the latest-row rule stops
  a resale counting twice.
- Return `recovered` (sum of `sold_price`), `sales`, `unpriced` (sales with no price), and, over the
  sales that have both a sale price and an effective price, `sold_for` and `paid_for`.
- Donations are not money recovered and are not counted.
- The card reads "Recovered $X", then "from N sales, M with no price", then "$A back on $B paid".
  All time, for Joey to confirm. A year filter can follow once there is more than a year of sales.

The page hides every card when there are no active pieces
(`frontend/src/pages/AdminClosetInsights.jsx`, `data.rotation.active > 0`). The Recovered card must
sit outside that gate, and outside the no-prices empty state.

## Proposed stories

In dependency order. Not filed: the main session files them as sub-issues of #366. Stories 1 and 3
can run in parallel. Story 3 carries the only migration.

### 1. Draft a listing for a listed garment

**Problem:** The checklist copies a few lines before a garment is listed. A listed garment has no
draft and no suggested price.

**Acceptance criteria:**

- [ ] A Draft listing panel opens from each listed row on Review and from a `listed` garment's page.
- [ ] It shows an editable title, description and condition, built from the fields in section 2.
- [ ] A missing fact is absent from the copied text, and the panel names what is missing.
- [ ] Size is the garment's own, else the profile's size for its category.
- [ ] The suggested price follows section 3, names the price it used, and is absent with no base.
- [ ] Copy works, and a refused clipboard leaves the text selectable.
- [ ] The Sell checklist's lines and copied text are unchanged.
- [ ] Vitest covers the draft builder and the price rule, including `0.00` paid.

**Out of scope:** storing drafts, model-written text, marketplace posting, resale lookups, the photo.

### 2. Download the listing photo as a JPEG

Depends on story 1 for its place in the panel.

**Problem:** Stored photos are WebP, the original is not kept, and there is no download.

**Acceptance criteria:**

- [ ] `GET /api/closet/garments/{id}/listing-photo` returns a JPEG attachment, admin only.
- [ ] It uses the cutout on white when `ready`, else the stored photo. 404 with no photo.
- [ ] The panel links to it only when the garment has a photo, and says to check the photo is
      Joey's own and not the store's.
- [ ] Backend tests cover `ready`, `rejected`, `off`, no cutout, no photo and signed out.
- [ ] Checked on Joey's phone: the file can be saved and attached to a listing.

**Out of scope:** keeping originals, larger sizes, PNG, more than one photo per garment.

### 3. Record what a garment sold for

**Problem:** Mark sold records the date only.

**Acceptance criteria:**

- [ ] An additive migration adds nullable `garment_decisions.sold_price`.
- [ ] `POST /garments/{id}/sold` accepts an optional price with the same limits as `paid`.
- [ ] Mark sold offers an empty price field. Leaving it empty still marks the garment sold.
- [ ] Undo removes the sale and its price, and the garment returns to `listed`.
- [ ] Backend tests cover with a price, without, out of range and undo. The migration passes the
      upgrade, downgrade, upgrade test and the Neon rehearsal.

**Out of scope:** fees, shipping, marketplace name, editing a price later.

### 4. Show recovered money in Closet insights

Depends on story 3.

**Problem:** Insights counts active garments only, so what sales brought back is invisible.

**Acceptance criteria:**

- [ ] `GET /api/closet/insights` returns the block in section 6.
- [ ] A garment made active again by hand is not counted, and one sold twice counts once.
- [ ] The card shows with zero active pieces and with no active prices. With no sales it says so.
- [ ] A changelog entry is added.
- [ ] Backend and page tests cover the cases above.

**Out of scope:** charts, a date filter, donations, changing the other blocks.

### 5. Add or correct a sale price later

Depends on story 3. For Joey to confirm that it is wanted.

**Problem:** A mistyped or skipped price can only be fixed by the one-level undo, and earlier sales
have none.

**Acceptance criteria:**

- [ ] The page of a `gone` garment with a `sold` decision shows the sale date and price.
- [ ] The price can be set, changed or cleared, on the latest `sold` decision only.
- [ ] A garment with no sale is refused.

**Out of scope:** creating a sale for a garment marked gone by hand, and a sales history page.

## Sources

The files and lines cited above, all in this repository. No outside source was used, and no claim
here rests on a marketplace's rules.

## Second opinion

Pending. The main session runs it.
