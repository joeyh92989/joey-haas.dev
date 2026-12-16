---
type: design
status: active
issue: 1175
epic: 961
kind: fix
mode: auto
---

# Public cache: no Set-Cookie on public responses (#1175)

Epic #961. Found in the #1105 review; hardening of a latent leak, not an active exposure (Cloudflare reports
`cf-cache-status: DYNAMIC` for `/api/public/*`, so no shared cache stores these responses today).

## Problem

The issue says Starlette's `SessionMiddleware` re-sends the session cookie on every response while the session is
non-empty. **Checked against the installed Starlette 1.10.0: it does not.** It sets the cookie only when the session was
modified in that request (`session.modified and session`), or clears it. So today a public read leaks the cookie only if
a route under `/api/public/` writes to the session, and none does. The hazard is latent twice over: no shared cache
today, and no public route that touches the session. An older Starlette, or a future public route that writes the
session, would send `Cache-Control: public` beside `Set-Cookie: session=...`, which a CDN could store and replay.
The strip is still the right hardening: it makes the invariant structural instead of a property of every route.

## Options

| Option | Effect | Cost |
|---|---|---|
| A. Strip `set-cookie` from the rewritten public 200 (and so the derived 304) | A public response never carries a cookie; stays cacheable for everyone | The cookie's 30-day sliding refresh does not happen on public reads |
| B. `Cache-Control: private, no-store` when Set-Cookie is present | Cookie still refreshed | Signed-in admins lose caching and the 304 path on public reads; a route's own Cache-Control must be overridden |

## Decision: A

Session writes happen only at login, logout and the allowlist-mismatch pop in `session_admin` (`auth.py`, `e2e_login.py`), none on a public GET (`session_admin` is called only by `require_admin`, `GET /api/auth/me` and `POST /api/track`); a future public route that cleared the session would now lose its deletion cookie, harmless since the session is re-checked every request. They are not under `/api/public/`, so the login cookie is
never touched, and on this Starlette no route refreshes it anyway. On an older Starlette that re-sent it every
response, an admin using other routes would still get it refreshed; one who only browses public pages would lose the
sliding extension, harmless because the cookie stays valid until its original 30 days end. CSRF is the origin check, not a cookie round trip, so it is
unaffected. A public route has no business setting a cookie, so stripping is the stronger rule: the response is
cookie-free and `public` cache-control stays truthful. Only the held 200 (and its 304) is rewritten; non-200
responses already carry no cache-control from this middleware.

## Tasks

1. `PublicCacheMiddleware._send_rewritten` drops every `set-cookie` header. Tests: anonymous read (no cookie, still
   cached), read through a real `SessionMiddleware` with a non-empty session (no Set-Cookie, public cache-control,
   ETag), the 304 path, and a route that sets its own cookie.
2. Session-flow evidence: with the stack as in `main.py` (Session inside public_cache), a non-public route still
   re-sends the cookie, and login still sets it (`test_e2e_login.py`, `test_auth.py`).
3. `backend/core/README.md`: the rule about messages other than start/body applies only while a 200 is held;
   messages before the start are forwarded. Add the no-Set-Cookie rule.

## Status log
