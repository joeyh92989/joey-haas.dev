---
type: plan
status: done
issue: 1080
pr: 1196
epic: 962
kind: refactor
mode: auto
---

# Retire the layout's Outlet callbacks (#1080, epic #962)

Story 7 of the frontend server-state spike
([findings](2026-12-14-frontend-server-state-spike-findings.md)). Builds on
[#1079](2026-12-16-layout-query-client-design.md), which left five callbacks in the `Outlet` context as thin
wrappers over the query client "so no page changes".

## Problem

`AdminLayout` passes `setClosetUntagged`, `setClosetReview`, `refreshIntakeCounts`, `refreshItems` and
`setSubmissionsPending` to its child pages through the `Outlet` context. Pages reach the layout's badges
through a hidden coupling, and a page rendered outside the layout silently does nothing (`?.()`).

## Design

Each caller reads `useQueryClient()` and calls `invalidateQueries` on the matching `ADMIN_KEYS` key,
awaiting it where the call sits in an async handler. The context drops all five names; it keeps the
site-level context the layout received.

| Page / component | Was | Now invalidates |
|---|---|---|
| `AdminCloset` | `setClosetUntagged` | `closetCounts` |
| `AdminClosetReview` | `setClosetReview` | `closetCounts` |
| `AdminSubmissions` | `setSubmissionsPending` (and a mount-time re-read) | `submissionsCount` (mount-time re-read kept) |
| `AdminCollection` | `refreshItems` | `items` |
| `AdminSitting` | `refreshIntakeCounts` x3 | `intakeCounts` |
| `AdminNewBatch` | `refreshIntakeCounts` | `intakeCounts` |
| `AdminAdd` | `refreshIntakeCounts` | `intakeCounts` |
| `AddSection` | `refreshIntakeCounts` x3, `refreshItems` | `intakeCounts`, `items` |

## Tests

One test per caller: render the page with a real query client and a stubbed `fetch`, run its mutation,
and show the badge or figure (the layout's, or the cached count) follows. `grep` finds none of the five
names in `frontend/src`.

## Measure

Admin query chunk gzip (the `check-entry-chunk` guard) before and after. Before: 9,466 (budget 12,288).

## Decisions

- Closet and Review invalidate `closetCounts` only when the figure they read
  differs from the cached counts. This avoids a second counts read on a plain
  visit. An empty cache means the layout's own read is in flight, so there is
  nothing to correct.
- Badge invalidations are not awaited ahead of navigation: a slow counts read
  would hold the user on the page after a successful write. The `items`
  invalidations stay awaited.

## Out of scope

The other Frontend arch stories (#1081 and later), backend.

## Result

Admin query chunk (guard figure, gzip): 9,466 before, 9,494 after (budget 12,288). Eight callers invalidate
`ADMIN_KEYS` directly; one test per caller shows the badge or figure following its write.

## Review record

Opus whole-branch review: no Critical. Important (two stale doc mentions, navigation waiting on a badge
read) fixed; Opus re-review: none. Gemini second opinion: not run (weekly budget about 7%; admin UI).
