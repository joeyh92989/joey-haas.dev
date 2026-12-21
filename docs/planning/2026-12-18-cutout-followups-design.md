---
type: plan
status: active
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

**3. Preview before turning on (my call).** Found while reading the code: a gate-rejected photo is posted `rejected`
with no bytes (#851), so there is no preview to show, and the existing copy "Turn it on to use it anyway" is a 409
today (`PUT .../cutout` needs stored bytes; the route already anticipates `rejected` with bytes). Fix at the source:
- **Runner and job route:** when rembg produced a cutout that only failed the gate, the runner posts `rejected` *with*
  the WebP; the result route validates it like a `ready` body (WebP, alpha, same size, <= 2 MB) and stores it with
  state `rejected` (and its `cutout_luma`). An undecodable photo or a rembg exception still posts `rejected` with no
  bytes. Existing rejected rows stay as they are (no bytes; nothing is rewritten).
- **Preview route:** `GET /garments/{id}/image` gains `variant=preview`: the stored cutout bytes in any state that holds
  them (`ready`, `off`, `rejected`), same admin gate, same `?v=` rule, ETag suffix `-preview`/`-preview-thumb`. `variant=cutout`
  stays "ready only", so tiles and boards never show a rejected cutout.
- **UI:** on the garment page, for `off` and `rejected`, a small preview thumbnail (on the chip ground) sits beside the
  switch, with `alt` text; if the preview 404s (no stored bytes) the image hides itself and the line stays. The
  `rejected` line becomes "The cutout did not pass the quality check. Preview shown; turn it on to use it anyway."
  when a preview loaded, and "...No preview was kept." when not.

**4. D3 validation.** The cutout code merged 2026-12-18 (05:34Z and 06:24Z); the last `Nightly` run (05:14Z) predates it.
There are no real cutout runs yet, and the owner-only `GET /api/closet/status` needs an admin session. Outcome: left open.
The PR uses `Refs #1253`, and #1253 gets a comment: after two or more nights with cutouts, read `cutout.last_run` from
`/api/closet/status` (ready/rejected counts and reasons per night) and compare against the gate.

## Tasks

Backend (1, 1b, 2 in order, same files overlap), then frontend; one implementer at a time (shared closet files). Model: Sonnet for all.

1. **Migration + luma backend.** Files: `backend/migrations/versions/0051_cutout_luma.py`, `backend/closet/models.py`,
   `backend/closet/wardrobe/cutout_jobs.py`, `backend/closet/wardrobe/photos.py` (clear on replace), payload builders
   (`wardrobe/garment_out.py`, `wardrobe/listing.py`, `today/reading.py`, `today/facts.py`, `trips_routes.py`,
   `looks_routes.py`, `fitcheck_routes.py` + their schemas), tests (new `tests/test_closet_cutout_luma.py`, migration test
   cycle, fixed pins), `backend/CLAUDE.md` bullet, `backend/migrations/README.md` if it lists revisions. Acceptance:
   luma of known fixtures (all-black cutout ~0, white ~1, transparent pixels ignored); result route stores it; summary
   backfills NULLs (50 cap, only that column); photo replace clears it; payloads carry it only when the cutout is
   ready/stored; `pytest tests/test_migrations.py` up/down/up; pyright clean.
1b. **Rejected keeps its bytes + preview variant.** Files: `backend/scripts/cutouts.py`, `backend/tests/test_cutouts_script.py`,
   `backend/closet/wardrobe/cutout_jobs.py`, `backend/closet/wardrobe/photos.py`, tests, `backend/scripts/README.md`,
   `backend/CLAUDE.md`. Acceptance: runner posts gate failures with bytes; route stores them as `rejected` (invalid body
   422, no-bytes rejected still works); `variant=preview` serves ready/off/rejected bytes with ETag/304, 404 when none,
   401 signed out; `variant=cutout` still 404 for rejected; switch `rejected` -> `ready` works with stored bytes.
2. **Re-stamp swap and pin.** Files: `backend/closet/today/plans.py`, tests. Acceptance as above.
3. **Frontend luma + rejected preview.** Files: `frontend/src/lib/closetCutoutImage.js`, `closetClasses.js`, tile/board
   components that call `isDarkGarment`, `pages/AdminGarment.jsx`, `lib/adminCopy.js`, tests, `frontend/changelog.md`
   entry. Acceptance: `cutout_luma` wins over `primary_hex` when present, fallback otherwise; off/rejected shows the preview and the corrected copy; lint, typecheck, `npm test` targeted.
4. `python3 scripts/docs-index.py write`.

Two PRs: PR 1 = tasks 1, 1b, 2 (migration, luma, rejected bytes + preview route, re-stamp: backend); PR 2 = task 3 (frontend), after PR 1 is deployed, so
the frontend never reads a field the live API lacks. PR 1 `Refs #1253`; PR 2 `Refs #1253` (item 4 open).

## Ship notes

Migration 0051: additive (one nullable REAL column). Applied automatically by Deploy API; confirm alembic head 0051.
Backfill runs on the next nightly summary call. Nothing the smoke pins changes; cutout routes stay 401 unauthenticated.

## Smoke check

`./scripts/smoke.sh` expects 167/0; `GET /api/closet/garments/{id}/image?variant=cutout` unauthenticated stays 401.

## Outcome

PR 1 (backend): items 1, 2, 3-backend built. Findings while building:
- Item 2: the pin response is `{day, occasion, bike, state}` and carries no plan, so only the swap response needed
  re-stamping (done; test pins that the pin body has no `plan`). Adding a plan to pin is an API change, not done.
- Item 3: see section above (rejected keeps bytes, `variant=preview`).
- Snapshot-built tiles carry `cutout_luma` null (snapshot unchanged); stored plans get it on read via `restamp_images`.
- Item 4: left open (see above).

### Item 4 check, 2026-12-21 (my call: keep thresholds, item stays open)

Evidence, from the `Nightly` job logs (the `summary:` line of `scripts/cutouts.py`); the admin-only
`GET /api/closet/status` (`cutout.last_run`) and the rejected previews were not read (no admin session, and no secret
to fetch one):

| Run | Date | ready | rejected | failed | skipped | remaining |
|---|---|---|---|---|---|---|
| 50446707266 | 2026-12-19 | 25 | 0 | 0 | 0 | 25 |
| 50583079007 | 2026-12-20 | 25 | 0 | 0 | 0 | 0 |
| 50735804334 | 2026-12-21 | 0 | 0 | 0 | 0 | 0 |

50 cutouts over two productive nights: 0 rejected, 0 failed, queue drained. Decision with numbers: the gate (foreground
8-85%, parts, largest part 85%) rejected 0 of 50, so there is no false reject to fix. The other half, false accepts
(a bad cutout that passed), cannot be judged from these logs: the runner logs a reason only for a rejection, not the
gate metrics of an accepted cutout, and the previews need an admin session. A 0% reject rate on 50 garments is also
consistent with thresholds that are too loose, so "no change" is not "validated". Thresholds stay as they are.

Item 4 stays open. Re-check once a few `rejected` rows exist or when Joey has looked at the ready cutouts in the
garment page: read `cutout.last_run` and eyeball the ready and rejected previews. Cheap follow-up if wanted: log the
foreground fraction and part counts for accepted cutouts in `scripts/cutouts.py` so the next check has numbers.

## Second opinion

Gate: final review (catch-up 2026-12-21, PR #1260 merged as 78b04969). Model: gemini-4-neon-high. Conversation: dd7e1e44-dcbe-4be7-adf0-a6dc9efc7a64 (batched: PRs #1234, #1246, #1260). Verdict: fix first. No denied actions. Findings checked against main; nothing was changed.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `_backfill_luma` loads up to 50 cutout blobs at once, and an unmeasurable row can hold a slot every night | Important (Gemini); Minor (verified: cutouts are small WebPs; starving the cap needs 50 such rows) | noted |
| 2 | `restamp_images` rewrites a URL only when the rendition changes, so a replaced photo keeps its old `?v=` | Important (Gemini); Minor (verified: the code comment says so on purpose; private one-day cache) | noted |
| 3 | `PhotoState(str)` hides `luma` from the type checker | Important (Gemini); Minor (verified) | noted |
| 4 | Migration 0051 has no `[0, 1]` bound on `cutout_luma` | Important (Gemini); Minor (verified: the writer computes it) | noted |
| 5 | Luma is computed on the event loop under the row lock | Important (Gemini); Minor (verified: job-token caller only) | noted |
| 6 | The backfill count is not logged | Minor | noted |
| 7 | The plan claims smoke pins `?variant=cutout`; it does not | Minor | noted |
| 8 | Gate thresholds cannot be checked from accepted-cutout logs | Minor | noted |
| 9 | `wardrobe/__init__.py` docstring is stale | Minor | noted |
| 10 | A dead setup line in one test | Minor | noted |

Bugs filed: none.
