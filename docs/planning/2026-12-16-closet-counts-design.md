---
type: design
status: done
issue: 1078
pr: 1192
epic: 962
kind: feature
mode: auto
---

# `GET /api/closet/counts` (#1078, epic #962)

Story 5 of the frontend server-state spike
([findings](2026-12-14-frontend-server-state-spike-findings.md), "Badge counts" and "Counts").
Backend only. The layout switch is #1079, which merges only after this is live
(`GET /api/version`).

## Problem

The admin shell's Closet badge reads `tiles.flagged` of `GET /api/closet/review`, which builds the
whole review deck (images, opinions, dirty state, prices). Home and the Closet area read
`counts.untagged` from `GET /api/closet/garments`, which loads every garment, its images, prices,
wears, last worn and dirty state. Both are heavy for two integers.

## Scope

In: one admin route, `GET /api/closet/counts` -> `{flagged, untagged}`, in
`backend/closet/review_routes.py` (the router that owns `_deck`; it already carries
`require_admin`). Out: any frontend change (#1079), `/api/intake/counts`,
`/api/submissions/count` (already cheap), a combined `/api/admin/counts` (the spike rejects it).

## Solution

- `flagged`: `len(cards)` from the existing module-level `_deck(session, day)`, the same call
  `/api/closet/review` makes, so `flagged` equals its `tiles.flagged` by construction. `_load` and
  `_deck` are already module functions (moved by #1186); nothing moves.
- `untagged`: `SELECT count(*) FROM garments WHERE status = 'untagged'`, one aggregate with no row
  loads. This is the value `GET /api/closet/garments` returns as `counts.untagged`.
- Response model `ClosetCountsOut` (`flagged: int`, `untagged: int`) in `closet/schemas.py`.
- `today` comes from `ReviewDeps.today`, as `review` does.

## Decisions

- No new module or `Deps`: the route is a third reader of review's deck, so it sits with it.
- `flagged` still pays for `_deck` (the deck needs every tagged garment). Making it a pure SQL count
  would duplicate the cull rules in `closet.deck` and let the two drift; the AC pins equality
  instead. The saving is the `/review` payload work (images, opinions, dirty state, prices) and the
  full garments read for `untagged`.
- No migration.

## Plan

1. Tests first (`backend/tests/test_closet_counts.py`): 401 signed out; on one fixture
   `flagged == review.tiles.flagged` and `untagged == garments.counts.untagged`; empty closet gives
   zeros; the untagged count issues one aggregate query and loads no `Garment` rows (statement
   capture). `test_closet_review.py` unchanged.
2. Route and schema.
3. Docs: `closet/README.md` route table, `frontend/changelog.md` is not touched (no visible
   change).

Proofs: the 211-route fingerprint grows by exactly this route (401 unauthenticated), every other
route identical; the OpenAPI diff is this path and its schema only; alembic `compare_metadata` is `[]`.

## Second opinion

Gemini not run: weekly budget about 7%, admin-only read route, not high-risk.

## Smoke check

`GET /api/closet/counts` signed out returns 401 (`scripts/smoke.sh` has no admin session).

Ship notes: no migration. Deploy before #1079.
