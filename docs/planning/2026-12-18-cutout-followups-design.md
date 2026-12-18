---
type: plan
status: planned
issue: 1253
epic: 816
kind: feature/fix (additive migration 0051, small UI piece)
mode: auto
---

# Closet cutouts: follow-ups from #851/#852 (#1253)

Epic #816. Follows `2026-12-17-cutout-nightly-job-design.md` (#851, PR #1246) and `2026-12-17-cutout-tiles-design.md`
(#852, PR #1251). Four items; three are built here, the fourth is checked and left open.

Gemini plan gate: OWED (quota exhausted until 2026-12-21); owed line in `~/.claude/docs/planning/gemini-owed.md`.
Architecture check (light): one nullable column on `garment_images`; no new service, dependency, auth or host.

## Problem

1. The dark-chip decision uses `primary_hex` luma, which is a tag colour, not the pixels. A striped or two-tone garment
   gets the wrong chip.
2. `POST /plans/{day}/swap` and `/pin` return plans whose image URLs are not re-stamped (stored plans are, on read), so a
   response can carry a stale `?v=` or a plain URL for a garment whose cutout became ready.
3. A `rejected` cutout shows no picture in the garment page switch, so Joey turns it on blind.
4. The D3 gate thresholds were set outside the benchmark's observed range; they need checking against real nightly runs.

## Scope

In: items 1-3 and the item 4 check. Out: changing gate thresholds without evidence; any change to the job routes'
visibility (cutouts stay admin-session only).

## Solution and decisions

**1. `cutout_luma`.** Migration `0051_cutout_luma`: `ADD COLUMN garment_images.cutout_luma REAL NULL` (additive; no
backfill statement in the migration; code before 0051 boots against it). Computed in the API at the moment a cutout
is stored, in `cutout_jobs.py` result route, from the decoded WebP: mean luma (0.299R+0.587G+0.114B, over 255) of the
pixels with alpha above 50% (the gate's foreground rule); Pillow only. A garment with no ready/stored cutout keeps NULL.
Cleared (set NULL) wherever `cutout` bytes are replaced or cleared (photo replaced resets state to `none`).
- **Backfill (my call): lazy, additive, off the migration.** Migration rehearsal has no rows and decoding images in SQL
  is not possible, so existing cutouts are filled by the nightly `cutouts/summary` route: it fills `cutout_luma` where
  NULL and `cutout IS NOT NULL`, at most 50 rows per call. It writes only the new column, rewrites nothing, so it is not
  a data-rewriting step. Until filled, the frontend falls back.
- **Delivery to the client:** `cutout_luma` rides on every payload shape that already carries `image` and
  `primary_hex` (`GarmentOut`, `TileOut`, trips, looks, fit-check), emitted by the same builder points that add
  `variant=cutout`; null for non-cutout and not-yet-filled. Frontend `isDarkGarment(piece)` uses `cutout_luma` when it is
  a number, else `primary_hex`; threshold stays `DARK_LUMA = 0.25`.

**2. Re-stamp swap and pin.** Both responses pass their plan through `restamp_images` (as `today.py` and the stored-plan
reads do). Test: a ready cutout's garment appears with `variant=cutout&v=` in both responses.

**3. Preview before turning on (my call).** In the garment page switch, for state `rejected` show the cutout preview
thumbnail (the stored cutout, fetched with `?variant=cutout`, same admin-gated route) beside the status line, with the
existing text, so Joey sees what failed before pressing the chip. `ready`/`off` keep their current look. No new route:
the image route already serves a stored cutout in any state (to be verified in task 3; if it 404s for `rejected`, note
that a rejected cutout has no bytes per #851 ("rejected = no bytes")). **Check first:** per #851 a rejected photo
stores no bytes, so there may be nothing to show. If so the "preview" is the original photo with the status line
("the original photo, what the job saw"), which is already visible; then the call is: show the photo composite as a
checkerboard-free thumbnail is not possible, so item 3 becomes copy plus showing the photo next to the line. The
implementer reports which case holds; whichever holds is recorded under "Outcome" below.

**4. D3 validation.** The cutout code merged 2026-12-18 (05:34Z and 06:24Z); the last `Nightly` run (05:14Z) predates it.
There are no real cutout runs yet, and the owner-only `GET /api/closet/status` needs an admin session. Outcome: left open.
The PR uses `Refs #1253`, and #1253 gets a comment: after two or more nights with cutouts, read `cutout.last_run` from
`/api/closet/status` (ready/rejected counts and reasons per night) and compare against the gate.

## Tasks

Backend first, then frontend; one implementer at a time (shared closet files). Model: Sonnet for all.

1. **Migration + luma backend.** Files: `backend/migrations/versions/0051_cutout_luma.py`, `backend/closet/models.py`,
   `backend/closet/wardrobe/cutout_jobs.py`, `backend/closet/wardrobe/photos.py` (clear on replace), payload builders
   (`wardrobe/garment_out.py`, `wardrobe/listing.py`, `today/reading.py`, `today/facts.py`, `trips_routes.py`,
   `looks_routes.py`, `fitcheck_routes.py` + their schemas), tests (new `tests/test_closet_cutout_luma.py`, migration test
   cycle, fixed pins), `backend/CLAUDE.md` bullet, `backend/migrations/README.md` if it lists revisions. Acceptance:
   luma of known fixtures (all-black cutout ~0, white ~1, transparent pixels ignored); result route stores it; summary
   backfills NULLs (50 cap, only that column); photo replace clears it; payloads carry it only when the cutout is
   ready/stored; `pytest tests/test_migrations.py` up/down/up; pyright clean.
2. **Re-stamp swap and pin.** Files: `backend/closet/today/plans.py`, tests. Acceptance as above.
3. **Frontend luma + rejected preview.** Files: `frontend/src/lib/closetCutoutImage.js`, `closetClasses.js`, tile/board
   components that call `isDarkGarment`, `pages/AdminGarment.jsx`, `lib/adminCopy.js`, tests, `frontend/changelog.md`
   entry. Acceptance: `cutout_luma` wins over `primary_hex` when present, fallback otherwise; rejected state shows a
   preview; lint, typecheck, `npm test` targeted.
4. `python3 scripts/docs-index.py write`.

Two PRs: PR 1 = tasks 1-2 (migration, luma, re-stamp, backend); PR 2 = task 3 (frontend), after PR 1 is deployed, so
the frontend never reads a field the live API lacks. PR 1 `Refs #1253`; PR 2 `Refs #1253` (item 4 open).

## Ship notes

Migration 0051: additive (one nullable REAL column). Applied automatically by Deploy API; confirm alembic head 0051.
Backfill runs on the next nightly summary call. Nothing the smoke pins changes; cutout routes stay 401 unauthenticated.

## Smoke check

`./scripts/smoke.sh` expects 167/0; `GET /api/closet/garments/{id}/image?variant=cutout` unauthenticated stays 401.

## Outcome

(filled at PR time)
