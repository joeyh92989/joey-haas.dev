---
type: plan
status: active
issue: 1081
epic: 962
kind: refactor
mode: auto
---

# Closet pages share the garments read (#1081, epic #962)

Story 8 of the frontend server-state spike
([findings](2026-12-14-frontend-server-state-spike-findings.md)). Builds on the admin query client
([#1076](2026-12-16-admin-query-client-design.md)), the layout's counts
([#1079](2026-12-16-layout-query-client-design.md)) and the retired `Outlet` callbacks
([#1080](2026-12-16-retire-outlet-callbacks-design.md)).

## Problem

`AdminCloset`, `AdminClosetToday`, `AdminClosetProfile`, `AdminGarment` and `GarmentCheck` each fetch
`/api/closet/garments` with `apiFetch` on mount, so moving between them re-downloads the whole closet
every time. `closetLaundry.loadHamperIds` and `AdminClosetProfile`'s `piecesInWash()` read it again,
uncached.

## Design

- The five pages read `ADMIN_KEYS.closetGarments` through `useQuery(readQuery(...))`. `AdminGarment`
  reads its own piece out of the same list (the list carries every field the page uses; the per-piece
  `GET /api/closet/garments/{id}` stays only where the page needs a field the list lacks, found while
  porting). `loadHamperIds` and `piecesInWash()` go through `readCached`.
- Every garments writer in the spike's inventory invalidates `closetGarments` and `closetCounts`
  (awaited before the page clears its busy state, except the badge key, per #1080's decision).
  Only then does the key get `staleTime` 30 s.
- A delete in `AdminGarment` removes the piece from the cache (invalidation), so the Closet shows no
  ghost on return.
- Optimistic edits (hamper in `AdminClosetToday` and `AdminGarment`) keep their optimistic update and
  reconcile through the invalidation.

## Tests

- Probe: count `GET /api/closet/garments` per closet route, and across navigation between the pages.
  Recorded before and after.
- One garments request moving between the pages; a delete in `AdminGarment` is absent on return to the
  Closet; hamper edits still update at once.
- Existing suites wrapped in `renderWithAdminClient` (fake-timer suites run with the scheduler line
  already in `test-setup.js`).

## Measure

Admin query chunk gzip (the `check-entry-chunk` guard), before: 9,490 (budget 12,288).

## Out of scope

The other Frontend arch stories (#1082 and later), backend.
