---
type: design
status: done
kind: architectural (first visitor-text write path, additive migration) + UI
mode: auto
---

# Recommend a game: submissions route, form and admin queue (#870, #871)

Epic #824. Decisions D1-D4 come from
[`2026-12-10-indieweb-craft-design.md`](2026-12-10-indieweb-craft-design.md); this doc
fixes the API contract and the build order so the two stories can run in parallel.

## Problem

Visitors cannot suggest a game. #870 adds the table and a guarded public write; #871 adds
the form on `/shelf` and a moderation queue in `/admin`.

## Scope

In: `public_submissions` (kind `game` only accepted), `POST /api/public/submissions`, a
form-token route, `DailyCap` in a shared module, admin list/decide/count routes, the
`/shelf` disclosure, `/admin/site/submissions`, a badge, e2e, changelog.

Out: guestbook and comic kinds (accepted by the enum, refused by the route), any public
display of submitted text, captcha, Webmention.

## Solution

```mermaid
sequenceDiagram
  participant V as Visitor (/shelf)
  participant API
  participant DB
  V->>API: GET /api/public/submissions/token
  API-->>V: {token} (signed issue time)
  V->>API: POST /api/public/submissions {kind,title,by_name,message,website,token,request_id}
  API->>API: bot UA? honeypot? too fast? -> 202, nothing stored
  API->>API: body cap, validation, stale token -> 422
  API->>API: per-IP-hash cap / site total -> 429
  API->>DB: INSERT ... ON CONFLICT (request_id) DO NOTHING
  API-->>V: 202 {ok:true}
  Note over API,DB: Admin: GET /api/submissions, POST /api/submissions/{id}/decide, GET /api/submissions/count
```

### API contract (both stories build against this)

**`GET /api/public/submissions/token`** → `200 {"token": "<str>"}`. An
`itsdangerous.TimestampSigner` over the fixed string `submission-form`, keyed from
`SESSION_SECRET` with its own salt. No DB access. `Cache-Control: no-store`.

**`POST /api/public/submissions`**, JSON, body ≤ 2 KB:

| Field | Rule |
|---|---|
| `kind` | must be `"game"` (other values 422) |
| `title` | required, stripped, 1-120 chars, no control characters |
| `by_name` | optional, stripped, ≤ 60 chars; empty → NULL |
| `message` | optional, stripped, ≤ 500 chars (newlines kept); empty → NULL |
| `website` | honeypot: must be absent or empty |
| `token` | from the token route; age ≥ 3 s, ≤ 24 h |
| `request_id` | required UUID (the idempotency key) |

Unknown fields → 422. Order of checks and answers:

1. `is_automated(user agent)` → **202**, nothing stored (bots learn nothing).
2. Body over the cap → **413**; not JSON / bad fields / bad or expired token → **422**
   (`{"detail": "invalid"}`, or `"stale"` for an expired or future token so the form can
   fetch a new one).
3. Honeypot filled, or token younger than 3 s → **202**, nothing stored.
4. Per-IP-hash cap (5 a day) or site-wide total (50 a day) → **429**.
5. Insert with `ON CONFLICT (request_id) DO NOTHING` → **202** `{"ok": true}`. A replayed
   `request_id` answers 202 and stores nothing new, and does not count against the cap
   twice (check for the row before the cap). A database error → **503**
   `{"detail": "unavailable"}`, nothing logged but the error type.

`ip_hash` is `cap_key(daily_salt(secret, day), ip)`: unlinkable after the UTC day, the
same reduction (IPv6 /64) as analytics.

**Admin** (router `dependencies=[Depends(require_admin)]`, prefix `/api/submissions`):

- `GET /api/submissions` → `{"items": [{id, kind, title, by_name, message, status,
  created_at, decided_at}]}`; pending first, then newest first; at most 200.
- `POST /api/submissions/{id}/decide` `{"status": "approved"|"rejected"|"pending"}` →
  the updated row. `pending` is Undo (clears `decided_at`). 404 for an unknown id.
- `GET /api/submissions/count` → `{"pending": n}`.

No route outside the admin router reads `public_submissions`.

### Table (migration 0041, additive)

`public_submissions`: `id` serial PK; `kind` enum `submission_kind` (`game`, `comic`,
`guestbook`); `title` varchar(120) not null; `by_name` varchar(60) null; `message`
varchar(500) null; `status` enum `submission_status` (`pending`, `approved`, `rejected`)
not null default `pending`; `ip_hash` varchar(32) not null; `request_id` uuid not null
unique; `created_at` timestamptz not null default now(); `decided_at` timestamptz null.
Index on `(status, created_at)`.

## Decisions and tradeoffs

- **Signed token, not a stored nonce** (my call): proves fill time with no table and no
  state; the cost is that a bot that fetches a token and waits 3 s passes. The caps and
  moderation cover that.
- **Silent 202 for bot UA, honeypot, too fast** (my call): tells a script nothing. **429
  for caps**: a real person who hits it is told, and the copy says so.
- **Reusing `is_automated` has a cost** (accepted for v1): a real visitor whose user
  agent contains a crawler substring (some phones contain "bot") gets the silent 202 and
  their suggestion is dropped.
- **`request_id` column** (my call, beyond D1's column list): makes a double-submit or a
  retry after a cold-API timeout store one row. Additive.
- **Caps in memory** (`DailyCap`, per process, as analytics): a restart resets them; the
  site total still bounds a day to roughly 50 per process. Accepted: moderation is the
  real gate and nothing publishes.
- **Admin routes ship in #871**, not #870, as the issues split them. Parallel plan: #870
  (backend) and #871's frontend start together; #871 rebases on #870 after it merges and
  adds the admin router, its tests and the admin e2e.
- **`DailyCap` moves to `backend/daily_cap.py`**; `analytics.py` imports it from there.

## Sources

- `backend/analytics.py:216-320` (`is_automated`, `daily_salt`, `cap_key`, `DailyCap`),
  `backend/analytics_routes.py:74-128` (`_read_capped`, `/api/track` order of checks).
- `backend/origin_check.py:37-51` (middleware; passes no-Origin requests).
- `backend/items.py:535` `require_admin`; `backend/analytics_routes.py:307` its use.
- `backend/migrations/versions/0036_shelf_lists.py` (create-table pattern);
  `tests/test_schema_check.py:56` (head pin); `tests/test_migrations.py` (cycle test).
- `frontend/src/components/adminAreas.js:96-106` (site area),
  `frontend/src/layouts/AdminLayout.jsx:57-93` (badges), `frontend/src/pages/Games.jsx:327`
  (disclosure spot), `frontend/src/content/status.js:11` (`WAKING`),
  `frontend/src/pages/AdminClosetReview.jsx:116` (`UndoToast`).
- itsdangerous 2.2.0 `TimestampSigner.unsign(max_age=, return_timestamp=True)`
  (pinned in `backend/constraints.txt`).

## Open questions

None blocking. Whether to add the approved game to the want-list from the queue is a later
story.

## Smoke check

After #870 deploys: `curl -s -o /dev/null -w '%{http_code}' -X POST -A 'Mozilla/5.0' -H 'content-type:
application/json' -d '{}' https://api.joey-haas.dev/api/public/submissions` → `422` (curl's own user agent would get the silent 202); the
empty body stores nothing (no insert path is reached). #871: `/shelf/games` still returns
its title.

## Plan

[`2026-12-11-recommend-a-game-plan.md`](2026-12-11-recommend-a-game-plan.md)
