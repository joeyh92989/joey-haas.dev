---
type: plan
status: done
pr: 1358
issue: 1281
epic: 816
kind: fix
mode: auto
---

# Closet cutouts: let a separated pair of shoes pass the quality gate (#1281)

## Problem

`gate()` (`backend/scripts/cutouts.py`) rejects a cutout whose largest connected part holds under
`MIN_LARGEST_SHARE` (0.85) of the foreground. Two separated shoes of similar size each hold about
half, so a photo of a pair is rejected, although `MAX_PARTS` allows it.

## Scope

In: the gate rule for shoes, the category on the pending list, their tests and docs.
Out: every other threshold, any migration, any change to stored rows, any new route or page.

## Solution

- The gate takes the garment's category. For `shoes` it judges the two largest parts together
  against the same 0.85. For every other category, and when the category is unknown, it judges the
  largest part alone, as before.
- `GET /api/closet/jobs/cutouts/pending` adds `category` (nullable) to each garment. The field is
  additive.
- The script reads it with `item.get("category")`, so it still runs against an API without it (the
  script and the API deploy separately). An older script ignores the extra field.

## Decisions

- **The looser rule is for shoes only (my call).** The approval is about shoes. Summing two parts
  for every garment would let a shirt and a stray object through. The pending query already joins
  `garments`, so the category costs one column.
- **An unknown category keeps the old rule (my call).** A garment the tagger has not reached yet
  has no category. The nightly tags before it cuts out, but the tag budget is capped, so this can
  happen. It also happens when the tag step fails that night (quota, overload, missing key): the
  cutout step still runs, and tagging the garment later does not queue the photo again. Such a
  photo of a pair is rejected with its preview kept and can be turned on by hand.
- **The two largest parts, whatever their sizes (my call).** No minimum size or similarity test for
  the second part: the approval names the two largest parts and keeps the threshold.
- **Rows already rejected are left alone (my call).** A rejected photo stays rejected until it is
  replaced. The garment page already offers two ways out: turn the cutout on when a preview was
  kept, or replace the photo, which queues it again. Nothing here rewrites stored rows.

## Tasks

### Task 1: category-aware largest-share rule

Files: `backend/scripts/cutouts.py`, `backend/closet/schemas.py`,
`backend/closet/wardrobe/cutout_jobs.py`, `backend/tests/test_cutouts_script.py`,
`backend/tests/test_closet_cutout_jobs.py`, `backend/scripts/README.md`, `backend/CLAUDE.md`,
`backend/closet/wardrobe/__init__.py`, the D3 note in
`2026-12-17-closet-cutouts-benchmark-spike-findings.md` and the gate bullet in
`2026-12-17-cutout-nightly-job-design.md`.

Test first. Acceptance:

- An equal separated pair passes for shoes.
- A pair plus a third large part, the two largest under 85%, is rejected.
- The same two-part mask is rejected for a non-shoe category and for no category.
- The largest-part boundary at 85% is unchanged for non-shoes.
- The loop passes the category to the gate, and works when the pending item has no `category`.
- The pending route returns each garment's category, null when untagged.
- Docs that state the gate or the pending item's fields say the new rule.

## Ship notes

No migration. No env or secret change. The API and the nightly script may land in either order.

## Smoke check

The existing post-deploy smoke. The first nightly run after the deploy logs each rejection with its
reason.

## Open questions

None.

Second opinion: not run (low-risk).
