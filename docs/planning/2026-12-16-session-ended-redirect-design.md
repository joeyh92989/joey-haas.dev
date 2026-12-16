---
type: design
status: done
issue: 1191
epic: 962
pr: 1193
kind: fix
mode: auto
---

# Session-ended redirect on 401/403 (#1191, epic #962)

Follows the admin query client ([#1076 plan](2026-12-16-admin-query-client-design.md)), which purges the
cache on a 401/403 but leaves the admin looking at a page of empty badges.

## The existing session-ended path

There is no `/session-ended` route. The path is `AdminLayout`'s signed-out gate: `status === 'signed-out'`
renders `adminCopy.gate.signedOut` and the "Sign in with Google" link (`loginUrl`), and calls
`setSiteSignedIn(false)`. `AdminLayout` reaches it on a 401/403 from `/api/auth/me` and after sign-out.
This story reuses that state; it adds no route and no navigation target, so there is no return path and
no open-redirect surface.

## Design

- `AdminQueryRoot` makes the client, and `AdminLayout` sits below it, so the layout subscribes: the
  factory attaches a small notifier to the client (`onSessionEnded(client, handler)` returns an
  unsubscribe). The `QueryCache` `onError`, on a 401/403, clears the client and notifies at most once
  per client (a latch), so several queries failing together end the session once. A 404/500 neither clears nor calls it.
- `AdminLayout` passes a handler that flips to the signed-out gate (`setStatus('signed-out')`,
  `setSiteSignedIn(false)`, focus moves to the gate). The gate renders no queries, so it cannot loop;
  `AdminLayout`'s own `/api/auth/me` check does not go through the query client.
- The latch resets when the layout leaves `signed-out` for `signed-in` (a re-check), so a second session
  end in the same page life is still caught.
- Nothing new in the entry or public chunks; `check-entry-chunk` must still pass.

## Tests

Several queries failing at once give one handler call; 404 and 500 give none and keep the cache; 401 and
403 both clear the cache; `AdminLayout` shows the signed-out gate after a 401 from an adopted query and
never re-requests while on it.

## Out of scope

Page adoption (#1079 onward).

## Review record

Opus whole-branch review: no Critical or Important findings. Minor, left as is: the handler does not reset the layout's in-memory rows (not rendered while signed out); a mutation's 401 does not trigger the gate (query cache only; revisit at page adoption); no 403-only unit case. Gemini second opinion: not run (weekly budget about 7%; a
client-side state flip on server-enforced auth).
