---
type: plan
status: done
issue: 1079
pr: 1194
epic: 962
kind: feature
mode: auto
---

# AdminLayout and Home on the query client (#1079, epic #962)

Story 6 of the frontend server-state spike
([findings](2026-12-14-frontend-server-state-spike-findings.md)). Builds on the admin query client
([#1076](2026-12-16-admin-query-client-design.md)), `GET /api/closet/counts`
([#1078](2026-12-16-closet-counts-design.md)) and the session-ended gate
([#1191](2026-12-16-session-ended-redirect-design.md)). Deploy order: merges only after #1078 is live
(`GET /api/version`); roll this back first.

## Problem

`AdminLayout` loads `/api/items`, `/api/closet/garments` and `/api/closet/review` on sign-in on every
admin route, only to feed Home's figures, Jobs' Recent changes and one badge. Those are the three
heaviest admin reads.

## Design

- `ADMIN_KEYS.closetCounts` (`/api/closet/counts` -> `{flagged, untagged}`).
- `AdminLayout` reads three keys with `useQuery` (enabled once signed in): `closetCounts` (Closet area
  badge from `flagged`), `intakeCounts` (Add pages' badges), `submissionsCount` (Submissions badge).
  Same refetch-on-enter as today: `closetCounts` again on entering the Closet area, `intakeCounts` on
  entering an Add page; sign-in reads once. A failed read shows no badge.
- `Admin` (Home) reads `closetCounts` and `items` itself with `useQuery`, `staleTime: 0` (the client
  default), so opening Home re-reads them. `AdminJobs` reads `items` the same way. No other route reads
  `/api/items`, `/api/closet/garments` or `/api/closet/review` from the layout.
- `items`, `closetUntagged` and `closetReview` leave the `Outlet` context. The five callbacks
  (`setClosetUntagged`, `setClosetReview`, `refreshIntakeCounts`, `refreshItems`, `setSubmissionsPending`)
  stay in the context as thin wrappers over `invalidateQueries` on the matching key, so no page changes
  (#1080 retires them).
- Sign-out already clears the client (#1076); the layout's own per-badge state goes away.

## Measure

A probe test (layout + stubbed `fetch`, counting requests per route) records network reads per route
before and after, and the admin query chunk's gzip size (the `check-entry-chunk` guard) before and after.
Public chunks must not change.

## Out of scope

#1080 (retire the Outlet callbacks), any other page's adoption, backend.

## Result

Network reads per route (request path, count; before is origin/main `8c01127c`):

| Route | Before | After |
|---|---|---|
| `/admin` (Home) | items, closet/garments, closet/review, intake/counts, submissions/count, plus the cards' own reads | items, closet/counts, intake/counts, submissions/count, plus the cards' own reads |
| `/admin/jobs` | items, closet/garments, closet/review, intake/counts, submissions/count | items, closet/counts, intake/counts, submissions/count |
| `/admin/shelf/games` | items, closet/garments, closet/review, intake/counts, submissions/count | closet/counts, intake/counts, submissions/count |
| `/admin/closet` | closet/garments **2**, items, closet/review, intake/counts, submissions/count | closet/garments **1**, closet/counts, intake/counts, submissions/count |

Admin query chunk (guard figure, gzip): 9,148 before, 9,466 after (budget 12,288). `AdminLayout` 5,208 to
5,051 gzip; `Admin` 3,659 to 3,749; `AdminJobs` 862 to 944; entry 107,872 to 107,906 gzip (+34, no new
imports). Public chunks unchanged (guard passes).

Decisions: the client no longer refetches on window focus or reconnect (admin reads never did). The
Review, Closet and Submissions callbacks write the number the page already read into the cache
(`setQueryData`) instead of re-reading; `refreshItems` and `refreshIntakeCounts` invalidate.

## Review record

Opus whole-branch review: no Critical. Important (focus refetch, double submissions read, weakened
sign-out test, missing return-to-Home test) fixed; Opus re-review: no Critical or Important. Minor, left:
the Closet setter does nothing when the counts read failed (badge returns on the next Closet entry); a
setter write can lose to a counts read already in flight; one comment above the callbacks still says
"re-reads". Gemini second opinion: not run (weekly budget about 7%; admin UI, not high-risk).
