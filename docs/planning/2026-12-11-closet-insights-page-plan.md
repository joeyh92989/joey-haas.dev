---
type: plan
status: done
kind: UI (admin page)
mode: auto
---

# Closet insights page (#840, epic #810)

## Problem

`GET /api/closet/insights` (#839, merged) answers cost per wear, rotation, distribution, most and
least worn, unworn value and the gap finder. No page shows them. Epic design:
[2026-12-10-closet-insights-design.md](2026-12-10-closet-insights-design.md) (D2, D3, D4).

## Scope

In: `/admin/closet/insights`, a link from Review's "Closet figures" tiles, loading and error
states, empty states, tests, a changelog bullet.
Out: a strip segment or More sheet (#808), any backend change, charts beyond the existing bars.

## Mockups

`docs/planning/mockups/2026-12-11-closet-insights/` (gitignored): `a.html` (Analytics twin),
`b.html` (two bands by span). **Chosen: B, adjusted** (my call, auto mode).

## Decisions (my calls)

1. **Only rotation is windowed.** The route reads `window` for rotation alone; gaps are a fixed
   90 days (`GAP_DAYS`, D3); every other block is 365 days or now. Both mockups assumed the
   toggle also moved gaps. So the 30/90 control sits **on the Rotation card**, not in the page
   header, and every other card names its own span ("last 90 days", "last 365 days", "now").
   This keeps B's idea (scope legible by placement) without a band that holds one card.
2. **Layout, top to bottom:** header (title, one-line description, "Review" back link);
   Rotation card (big ratio via `BarRow` meter, "N of M pieces worn", `RangeControl` 30/90);
   Unworn value; Cost per wear ladder; Most worn and Least worn; Gaps; Distribution
   (category, colour). One column on a phone, two columns from `md` where pairs fit
   (most/least worn, the two distributions).
3. **Cost per wear is one ladder** (B): best rows, then worst rows, **deduplicated by garment
   `id`** (the rows carry it; the mockup's "no id" note was wrong). When best and worst overlap
   the list is just one list lowest to highest. Footer: "N worn pieces have no price" when
   `unpriced > 0`.
4. **Rows link to the garment** (`/admin/closet/:id`) in cost per wear and most/least worn.
5. **Least worn has no bars.** `BarList` scales to the list's own maximum, so 1 wear would draw
   a full bar. Least worn is plain rows with the count; Most worn and distributions use
   `BarList`.
6. **`RangeControl` gains an optional `ranges` prop** (default the current `RANGES`, so
   Analytics is unchanged); Insights passes `[['30', '30 days'], ['90', '90 days']]` and maps to
   `window=30|90`. The window is kept in the URL (`?window=90`), default 30.
7. **Gaps:** sentences, as in B ("Mid layer for office, mornings 35 to 49°F: 6 days"), then the
   top rule in the funnel's existing words from `adminCopy`, and "relaxed on N" when `relaxed`.
   `top_stage: null` means no rule cut a piece: the slot had few pieces to begin with; word it
   "No rule cut pieces: few in the closet for this slot". The card opens with: "A gap means few
   pieces passed the day's rules for that slot. It does not mean something must be bought."
   A small line under the rows: "Read N plans; M older ones had no funnel" when
   `plans_skipped > 0`.
8. **Empty states** (`EmptyState`): no priced pieces → cost per wear and unworn value say "No
   piece has a price yet." with a link to the Closet; `plans_read === 0` → gaps say "No plans
   to read yet." with a link to Today. An empty closet (`rotation.active === 0`) shows one
   EmptyState for the page.
9. **"unknown"** keys read "Not set".
10. **Words live in `frontend/src/content/closetInsights.js`.** Admin utility copy, kept short;
    no separate writer pass (my call: it is labels and two sentences, all quoted above).
11. **Route:** `<Route path="closet/insights">` above `closet/:id` in `App.jsx`, beside
    `closet/week` (a static path outranks `:id`). The page is lazy like its siblings.
12. **Review link:** the "Closet figures" `StatTiles` in `AdminClosetReview.jsx` gains a
    "See insights" link under it (not making tiles into links).

## Tasks

1. **`RangeControl` `ranges` prop.** Files: `components/RangeControl.jsx`,
   `RangeControl.test.jsx`. Default unchanged; a passed list renders its keys and labels.
2. **The page.** Files: `pages/AdminClosetInsights.jsx`, `AdminClosetInsights.test.jsx`,
   `content/closetInsights.js`, `App.jsx` (route), and whatever admin route lists the guard or
   tests keep (check `App.test.jsx`, prerender route lists, `check-entry-chunk` admin guard).
   Fetch with the same helper the other closet pages use (`apiFetch`/`useAdminFetch`, whatever
   `AdminClosetReview.jsx` uses), `LoadState` for loading and error. Tests (synthetic data):
   every section renders from a full body; money strings shown as "$12.50"; ladder dedupes an
   overlapping row by id; least worn has no bar; window toggle refetches `window=90` and only
   the Rotation card changes; each empty state; `top_stage: null` wording; "unknown" → "Not
   set"; row links point at `/admin/closet/<id>`.
3. **Review link.** File: `pages/AdminClosetReview.jsx` (+ test): "See insights" under the
   figures.
4. **Changelog.** One bullet under the newest heading of `frontend/changelog.md`; Closet is
   admin, so no link: "Closet: an Insights page, reached from Review, shows cost per wear,
   how much of the closet is in rotation, what is worn most and least, and the slots where
   the planner most often found too few pieces."
5. **e2e-admin** (if the admin suite has a closet spec that seeds garments, add one test that
   opens `/admin/closet/insights` and sees the Rotation card; otherwise skip and say so).

## Ship notes

No migration, no backend change, no smoke change (the 401 check shipped with #839). Visual
baselines: admin pages are not in the visual spec; Review's link may move none of the public
baselines.
