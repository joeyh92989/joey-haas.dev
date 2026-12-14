---
type: plan
status: done
pr: 1127
issue: 843
epic: 812
kind: feature (admin read route)
mode: auto
---

# Closet fit check: overlap and gap blocks (#843, epic #812)

Design: [`2026-12-10-closet-fit-check-design.md`](2026-12-10-closet-fit-check-design.md) D2
("Overlap", "Gap"). Builds on #842 (merged as `db0f561a`, `closet_fitcheck_routes.py`) and #839
(`closet_insights_routes.read_gaps`). The Match this tab that shows these blocks is #844.

## Problem

The fit check says what a piece pairs with, but not whether the owner already has two of
it, or whether it fills a slot the picker keeps running short on.

## Scope

In:

- `backend/closet.py`: `duplicate_key(category, primary_color, formality)`, the
  (category, colour lower-cased and stripped, formality) key `duplicate_clusters` builds
  inline today, extracted so the fit check and the cull share one definition;
  `duplicate_clusters` calls it (behaviour unchanged except a whitespace-only colour now counts as missing; its tests stay green).
- `backend/closet_insights_routes.py`: `read_gaps(session, today, limit=GAP_ROWS)`; the
  fit check passes `limit=None` (every group, not the top 10). Insights is unchanged.
- `backend/closet_fitcheck_routes.py` and `closet_fitcheck_schemas.py`: `overlap` and `gap`
  on a `read` answer (null on `refused` and `no_photo`).
- Tests: `backend/tests/test_closet_fitcheck.py`, plus one `duplicate_key` test and one
  `read_gaps(limit=None)` test beside their modules' tests.
- `backend/CLAUDE.md`: the Fit check bullet gains the two blocks.

Out: any UI (#844), the changelog entry (#844), a second gap query, any write.

**`backend/closet_today_routes.py` is not edited** (another lane), as in #842.

## Solution

### Overlap (D2)

- Key: `closet.duplicate_key(category, primary_color, formality)`: the colour stripped
  then lower-cased; None when the category, the stripped colour or the formality is
  missing (a whitespace-only colour is missing, a bug `duplicate_clusters` has today and
  loses with the extraction). The answer's `key` is built from the returned tuple (so
  "navy", never "Navy"). Key of the
  transient piece (its `primary_color` is the store's family when it maps, #842). No key
  (colour unknown): `overlap` is `{key: null, count: 0, warn: false, pieces: []}` with
  no guess.
- Owned: the active pieces the route already loads (`load_pieces`: active, with a
  category), hamper ones included (owned is owned), whose key equals it.
- `warn` from **2** owned (`OVERLAP_WARN = 2`), a lower bar than the cull's
  `DUPLICATE_MAX` (more than 3): this is a buying decision (D2).
- Answer: `{key: {category, primary_color, formality} | null, count, warn, pieces: [TileOut-like
  {id, name, primary_color, color_name, primary_hex, image}]}`, ordered
  `(-wears_30, -last_worn, name.lower(), id)` (deterministic; `load_pieces` has no order). No extra query: rows, photos and wears are already loaded; the image is
  `closet_routes._image_url(row, has_photo)`, as the plan tiles build it.

### Gap (D2)

- One call to `read_gaps(session, day, limit=None, profile=profile)`, with the route's own
  `day` and its already-loaded profile (a new optional `profile` argument skips
  `read_gaps`' own `load_profile`), made **before** the route's final `session.commit()`
  so no second transaction is left open. Its rows are unchanged.
- **Which bands the piece answers** (`gap_bands(slot, warmth)`, pure, in
  `closet_fitcheck_routes.py`): the gap finder's morning bands (`band_for`, built from
  `closet.LAYER_RULES`) in which the picker would ask for that slot at that warmth.
  Swept over every morning low from -20 to 110, with high = low + each whole-degree Denver
  daily swing in `closet.NORMALS` (26 to 31; a gap row is keyed by its low, and `top` /
  `bottom` read the high / the average, so a flat `low == high` day would put a tee in 62+
  only): a band counts when the slot is asked for (a core slot always; `outer` / `mid` when
  `closet.layer_slots` names it) and `closet.targets(read, False)[slot] == warmth`. A single
  band from the warmth middle would miss real gaps: a warmth-4 `mid` is asked for under 35
  (under a coat) and at 50-54, never in 35-49, where only a coat is asked. The sweep gives,
  for example: `mid` 4 → under 35, 50-61; `mid` 1 → 62+; `outer` 4 → 35-49; `outer` 3 →
  none (the picker never asks for a warmth-3 coat); `top` 2 → 35-49, 50-61; `top` 3 →
  under 35, 35-49.
- A gap row matches when `row.slot == piece.category`, `row.band` is in the piece's bands,
  and it recurs: `count >= GAP_RECURRING` (2, my call: one short day is not a pattern).
- **`fills` per match:** `closet.fits_occasion(piece, row.occasion)`, so an override
  occasion (`event`, `date`) or a fourth weekly one is judged on its own, and a piece
  whose formality fits none of the week's occasions never "fills" one. The top-level
  `fills` is any match's.
- Answer: `{bands: [band], fills: bool, plans_read, matches: [{occasion, band, count,
  fills, top_stage: TopStage | null}]}` (`TopStage` reused from
  `closet_insights_schemas`; null when no rule cut anything, a genuinely thin slot), most
  counted first, then occasion, then band.

## Decisions and tradeoffs

- **Extract `duplicate_key` instead of building `Held` rows:** `duplicate_clusters` takes
  `Held` and a fixed threshold; calling it with a transient `Held` would need a second
  threshold anyway. One shared key keeps the two from drifting; cost: a three-line
  refactor of `closet.py`.
- **`limit=None` on `read_gaps`:** the insights page shows the top 10, but a recurring
  gap ranked 11th is still a gap. One optional argument, the default keeps insights
  identical; still "the Gap Finder query, not a second one" (#843 AC).
- **Bands by sweep, not the warmth middle:** the Fits block keeps #842's typed read, but a
  gap is about where the picker runs short, so the piece answers every band in which the
  picker would ask for it. Cost: a 131-step pure sweep per request (microseconds).

## Sources

- `backend/closet.py` `duplicate_clusters`, `DUPLICATE_MAX`, `LAYER_RULES`.
- `backend/closet_insights_routes.py` `read_gaps`, `band_for`, `GAP_ROWS`.
- `backend/closet_fitcheck_routes.py` (#842).

## Smoke check

None new (#842's 401 line covers the route).

## Tasks

### Task 1: overlap

Files: `backend/closet.py`, `backend/closet_fitcheck_routes.py`,
`backend/closet_fitcheck_schemas.py`, `backend/tests/test_closet_fitcheck.py`,
`backend/tests/test_closet_cull.py` (direct `duplicate_key` tests beside the cull's
duplicate tests, which must stay green).

Acceptance:
- `duplicate_key` returns None without category, colour or formality; colour compared
  stripped and lower-cased; `duplicate_clusters` tests unchanged and green.
- Two owned pieces sharing the key: `warn` true, `count` 2, both listed; one: `warn`
  false; a different formality or colour or category: not counted; an inactive or
  packed piece: not counted; a hamper piece: counted.
- Store colour wins: a store colour name mapping to the owned family counts.
- No colour on the piece (use the `PIPE` "Cocoa" fixture, which `colour_family` does not
  map, with the tagger answering no colour): `key` null, `count` 0, `warn` false. A
  whitespace-only colour: `duplicate_key` None.
- Ordering by `(-wears_30, -last_worn, name)`; `image` set for a piece with a photo, null
  without.
- `refused` and `no_photo` answer `overlap: null`.

### UI

None in this story. The design (story 3) and #843's acceptance criteria are backend only;
the Match this tab that draws these blocks is #844. No screenshots, no changelog entry.

### Task 2: gap

Files: `backend/closet_insights_routes.py`, `backend/closet_fitcheck_routes.py`,
`backend/closet_fitcheck_schemas.py`, `backend/tests/test_closet_fitcheck.py`,
`backend/tests/test_closet_insights.py`, `backend/CLAUDE.md`.

Acceptance:
- `read_gaps(limit=None)` returns every group; the default still 10; `profile=` given
  skips its own profile read (insights tests green).
- `gap_bands`: `mid` 4 → {under 35, 50-61}; `outer` 4 → {35-49}; `outer` 3 → empty;
  `top` 2 → {35-49, 50-61}.
- Stored plans (synthetic bodies with a `funnel` short slot and a real forecast, as
  `test_closet_insights.py` builds them), 2 short `bottom` days in band "35-49" at `office`:
  a warmth-4 bottom of formality 3 (bands under 35, 35-49) → match listed with `fills` true, top-level `fills` true;
  a warmth-2 bottom → no match; one short day only → no match (recurring is 2).
- A formality-5 piece against an `office` gap: the match is listed with `fills` false and
  top-level `fills` false (and `fits` is `[]`).
- An `event` gap with `weekly_occasions` only office and weekend: a formality-4 piece
  fills it.
- A recurring gap where no rule cut anything: `top_stage` null, no 500.
- A gap ranked below 10th by count is still found.
- `refused` and `no_photo` answer `gap: null`.
- The no-transaction probe still passes: it covers the slow calls; the gap read sits after them and before the final commit, by code order.
- CLAUDE.md Fit check bullet gains overlap and gap.

## Ship notes

No migration. No new smoke line. No frontend change.

## Second opinion

Plan gate · Gemini (Antigravity `agy-call.sh plan`) · conversation `a4a2bddd-535d-4b8b-9707-47acfca9b3dc`
· verdict **fix first** · exit 0, no denied actions. Each claim checked against the code; the
band sweep was run in the venv.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `fills` judged by membership in `fits` is wrong both ways (an empty `fits` filled everything; override and fourth occasions never filled) | Critical | accepted: `fills` per match by `closet.fits_occasion`; top-level is any |
| 2 | One band from the warmth middle never meets real `mid` / `outer` gaps (warmth-4 mid lands in 35-49, where only a coat is asked) | Important | accepted: `gap_bands(slot, warmth)` sweeps the bands where the picker asks for that slot at that warmth |
| 3 | `top_stage` can be null (no rule cut anything); a non-null schema would 500 | Important | accepted: `TopStage \| None` reused, tested |
| 4 | Matches did not say which gap the piece fills | Important | accepted: `fills` on each match |
| 5 | Second `today()` call, read after the commit, a duplicate profile read | Important | accepted: route's `day`, before the commit, `profile=` argument; the 90-day scan stays as is (bounded by the primary key) |
| 6 | Whitespace-only colour keys as "", key case | Important | accepted: strip first, None when empty, key built from the tuple |
| 7 | Overlap order nondeterministic | Minor | accepted: `(-wears_30, -last_worn, name, id)`, image tested |
| 8 | Tests belong in `test_closet_cull.py`; the no-colour test needs `PIPE` | Minor | accepted |

## Finish review

Reviews: `/code-review high`, an Opus whole-branch review ("ready with fixes") and the Gemini
final ("fix first", conversation 16e575f3). All three found the same Important issue. Fixed in
`4a46046f` and `28b9190d`, plus the gap-read rollback; security: no new fetch surface (the
blocks read only the closet and `outfit_plans`).

| # | Finding (source) | Severity | Disposition |
|---|---|---|---|
| 1 | `gap_bands` swept `low == high`, but `top` reads the high and `bottom` the average while a gap row is banded by its low (all three) | Important | accepted: each low swept over the Denver `NORMALS` daily swings (`GAP_SWINGS`, 26..31); a 0..40 swing was rejected because every band then matches a top |
| 2 | A failed gap read 500s a paid fit check (code-review) | Minor | accepted: logged, `gap: null`, session rolled back before the commit |
| 3 | An unknown occasion fits by default (code-review) | Nit | rejected: `fits_occasion`'s default is the picker's own; the fit check judges as the picker does |
| 4 | Shorts and linen "fill" a cold-band gap the season rule would cut (Gemini) | Important | accepted: `fills` also needs `not clearly_out_of_season` at the band's warmest low |
| 5 | A warmth 1-3 outer never matches (Gemini) | Important | partial: kept on purpose (the picker never asks for it), stated in the docstring and `backend/CLAUDE.md` |
| 6 | `profile=` skip untested (Opus, Gemini) | Minor | accepted: `load_profile` patched to raise |
| 7 | No multi-match order test (Gemini) | Important | accepted: four groups, two bands, mixed `fills` |
| 8 | Colour normalisation and uncoloured owned pieces untested (Gemini) | Minor | accepted |
| 9 | Bands sorted as ASCII (Gemini) | Minor | accepted: coldest first |
| 10 | Probe claim, fake `warmth` rule name (Gemini) | Minor | accepted: wording fixed, `season` used |
| 11 | `overlap` / `gap` defaulted to None (Gemini) | Minor | accepted: required keys |
| 12 | Duplicate plan sections, Scope wording (Opus, Gemini) | Minor | accepted |
