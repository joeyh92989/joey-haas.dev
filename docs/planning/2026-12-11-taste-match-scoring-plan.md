---
type: plan
status: done
kind: feature (pure logic, no UI)
mode: auto
---

# Taste Match scoring (#860)

Story 2 of epic #822. Design and decision D2:
[`2026-12-10-shelf-playful-design.md`](2026-12-10-shelf-playful-design.md). The page is #861.

## Scope

**In:** `frontend/src/lib/tasteMatch.js` and `tasteMatch.test.js`, pure functions over
snapshot items (`PublicItemOut` shape: `tags: [{group, tag}]`, `rating`, `title`, `slug`,
`id`, ownership fields as the snapshot has them).
**Out:** the page, routing, URL picks (#861).

## Decisions (my call, auto mode)

- Exports: `TAG_WEIGHTS` (`{play_style: 1.0, setting: 0.7, tone: 0.5}`), `similarity(a, b)`,
  `overlapScore(picks)` (integer percent, mean pairwise similarity; fewer than 2 picks → null),
  `matches(picks, items, {limit = 3})` returning
  `[{item, similarity, sharedTags: [{group, tag}]}]`. No field or export name starts with
  `recommendation` (smoke's `PRIVATE_KEYS`).
- A tag key is `group/tag`; a tag in a group with no weight counts 0 (ignored), so a new
  group can't skew scores until it is weighted.
- Two games with no weighted tags have similarity 0, not NaN.
- "Combined profile" of the picks = the union of their tags, each weighted by its group
  weight times the fraction of picks that carry it; `matches` scores each candidate by
  weighted Jaccard against that profile (Σ min / Σ max over the weighted vectors), which
  reduces to D2's formula for one pick.
- Candidates: rated, owned (per the snapshot's own owned flag/format: read `fetch-snapshot`
  output or `lib/` helpers that already decide "owned"), with at least one weighted tag,
  not among the picks. Ties: similarity desc, rating desc, title asc (locale compare),
  then id, so the order is total.
- `sharedTags` = candidate tags present in any pick, ordered by group weight desc, then
  how many picks carry it desc, then tag asc.

## Tasks

1. **Tests first** (`tasteMatch.test.js`): weights applied per group; identical games 1.0;
   disjoint 0; unweighted group ignored; no-tag game sim 0 and never in `matches`; unrated
   or unowned never in `matches`; picks never in `matches`; tie-break order; determinism
   (shuffled input gives the same output); `overlapScore` of 2-5 picks and of <2; shared
   tags ordering. See them fail.
2. **Implement** `tasteMatch.js` with JSDoc on every export.
3. **Preflight:** `cd frontend && npx vitest run src/lib/tasteMatch.test.js`, `npm run lint`.

## Ship notes

No UI, no route, no backend, no changelog (the page's story #861 adds it). Nothing ships
visibly; merge so #861 can build on it.

## Smoke check

None.
