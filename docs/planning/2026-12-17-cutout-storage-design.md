---
type: plan
status: done
issue: 850
pr: 1234
epic: 816
kind: feature (backend, additive migration, image serving)
mode: auto
---

# Closet cutouts: cutout storage and serving (#850)

Story 2 of epic #816. Design: `2026-12-10-closet-cutouts-design.md` (D2). No generation (#851, waits on the
benchmark #849) and no tiles (#852).

Gemini plan gate: skipped, the weekly quota is exhausted until 2026-12-21. Owed in
`~/.claude/docs/planning/gemini-owed.md` (risk: medium, a migration plus image serving and privacy).

## Decisions

- **Migration 0048** (revises 0047), additive: `garment_images.cutout bytea NULL` and
  `garment_images.cutout_state varchar(16) NOT NULL server_default 'none'` with a check constraint on
  `none | ready | rejected | off`. Two `ADD COLUMN`s (plus the check), no backfill UPDATE, no existing
  data touched, so the previous code boots against it. Downgrade drops the check and both columns.
- **Serving:** `GET /api/closet/garments/{id}/image?variant=cutout[&size=thumb]` (my call: `variant`
  is `original | cutout`, default original). The cutout is served only when `cutout_state = 'ready'`
  and `cutout` is not null. **No ready cutout: 404 "That garment has no cutout"** (my call: no silent
  fallback to the original, so a caller cannot mistake one rendition for the other; tiles only ask
  when ready, so a 404 means a stale client). The same route and the same admin-session gate as the
  original: the Closet is admin-only, so a cutout is exactly as visible as the photo.
- **ETag:** `"<id>-<updated_at>-cutout"` and `...-cutout-thumb"`, beside `...` and `...-thumb`. For the
  cutout the row is read **before** the 304 check, so a client holding a cached cutout ETag gets a 404,
  not a 304, once the cutout is off or gone.
- **Replace clears:** `closet_product.store_photo` (the only place an existing photo is overwritten)
  sets `cutout = NULL, cutout_state = 'none'`. New rows take the server default.
- **Owner switch:** `PUT /api/closet/garments/{id}/cutout` with `{"enabled": bool}` answers
  `{"cutout_state": ...}`. On: allowed from `off` (or `rejected`) when a cutout is stored; off: allowed
  from `ready`. Same state again is a 200 no-op. Anything else (no stored cutout) is a 409. A change
  touches the garment's `updated_at`, so every ETag moves. Admin only (401 signed out).
- The listing/`GarmentOut` does not gain a state field here (#852 adds it with the tiles); the switch
  route answers the state itself.

## Tasks

1. Model + migration 0048 + `test_migrations` cycle test, head pin in `test_schema_check.py`, the
   autogen filter entry.
2. Serving `?variant=cutout` with ETags; tests incl. 304 rules, thumb, 404s, 401.
3. `store_photo` clears; switch route; tests.
4. Docs: `backend/CLAUDE.md` photo bullet, `closet/models.py` docstring.

## Smoke

`scripts/smoke.sh` already pins `/api/closet/garments/{id}/image` unauthenticated as 401; the new
route is admin-only and covered by the same gate. No change expected (checked in the PR).

## Second opinion

Gate: final review (catch-up 2026-12-21, PR #1234 merged as abbd0b1e). Model: gemini-4-neon-high. Conversation: dd7e1e44-dcbe-4be7-adf0-a6dc9efc7a64 (batched: PRs #1234, #1246, #1260). Verdict: fix first. No denied actions. Findings checked against main; nothing was changed.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `switch_cutout` undefers the 2 MB `cutout` column only to test for NULL | Important (Gemini); Minor (verified, one row at a time) | noted |
| 2 | Migration 0048 allows states such as `none` with bytes, or `off` with none | Important (Gemini); Minor (verified: every writer goes through one route) | noted |
| 3 | `garment_image` reads in three queries; a concurrent write can pair new bytes with an old ETag | Important (Gemini); Minor (verified: single owner, private cache, one day) | noted |
| 4 | The plan claims smoke covers `?variant=cutout` and the PUT; it does not | Minor | noted |
| 5 | Check constraints added without `NOT VALID` | Minor | noted |
| 6 | The wardrobe README omits `PUT /garments/{id}/cutout` | Minor | noted |

Bugs filed: none.
