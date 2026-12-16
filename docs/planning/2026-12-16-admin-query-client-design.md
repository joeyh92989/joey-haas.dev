---
type: plan
status: done
issue: 1076
epic: 962
pr: 1190
kind: feature
mode: auto
---

# Admin query client (#1076, epic #962)

Story 3 of the frontend server-state spike
([findings](2026-12-14-frontend-server-state-spike-findings.md)). The layer only: no page adopts it.

## Decision

Joey, 2026-12-16 (recorded on #1076): adopt `@tanstack/react-query` for the admin pages only. The
admin budget is raised to about 12 KB gzip for this library (spike measurement 11.9 KB). The entry
chunk and every public chunk carry 0 bytes of library code. Second opinion: not run (weekly budget
7%); the dependency decision already had a Gemini-reviewed spike.

## What ships

- `@tanstack/react-query` pinned at exactly 5.108.7 (`package.json`, `package-lock.json`).
- `src/lib/adminQueries.js`: client factory (`staleTime: 0`, no retry on 401/403, `QueryCache`
  `onError` clears the client on 401/403), `HttpError`, `readJson`, `readCached`, key table.
- `src/layouts/AdminQueryRoot.jsx`: the provider, lazy-loaded in `App.jsx` and placed above
  `AdminLayout` (a provider in the same component that calls `useQuery` fails with "No QueryClient set").
- `AdminLayout` calls `client.clear()` after a successful sign-out.
- `src/test-setup.js`: `notifyManager.setScheduler(queueMicrotask)` (fake-timer suites need it);
  `src/testing/renderWithAdminClient.jsx` with `retry: false`, `gcTime: Infinity`.
- `scripts/check-entry-chunk.mjs`: fails when the chunks carrying the query client exceed
  `ADMIN_QUERY_GZIP_BUDGET` (12 KB gzip) or when none carries it (a blind guard). The marker
  guard for the entry and public chunks came with #1075.

## Sizes (bytes, raw / gzip -9; `VITE_DAILY_SALT=local npm run build`)

| Chunk | Before | After |
|---|---|---|
| Entry `index` | 336,316 / 107,752 | 336,540 / 107,850 |
| `AdminLayout` | 14,824 / 5,136 | 14,899 / 5,173 |
| `AdminQueryRoot` (new, react-query) | n/a | see guard: 8,925 gzip |
| `QueryClientProvider` (new, shared) | n/a | see guard: 249 gzip |
| All JS (sum of files) | 3,122,992 / 1,002,397 | 3,152,963 / 1,011,839 |

Query cost about 9.2 KB gzip (8,925 + 249 bytes = 9,174), budget 12 KB (12,288 bytes), as the
`check-entry-chunk` guard sums it. The entry grows by 224 raw / 98 gzip: the
lazy import and wrapper in `App.jsx`, no library code (neither marker string is in the entry or
any public chunk).

## Out of scope

The session-ended redirect on 401/403 is not in this story (the issue asks only for the purge); the
first adopting story (#1077) owns it.


Page adoption (#1077 onward), backend.
