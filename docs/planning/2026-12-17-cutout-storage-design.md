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
