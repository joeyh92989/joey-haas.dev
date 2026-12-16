---
type: design
status: done
issue: 1105
epic: 961
pr: 1177
kind: refactor
mode: auto
---

# Backend arch: pure ASGI middleware (#1105)

Epic #961, story 7 of 22. Refines #987 (third criterion).

## Goal

`errors.py`, `public_cache.py` and `origin_check.py` stop using `@app.middleware("http")` (Starlette's
`BaseHTTPMiddleware`) and become pure ASGI classes under `core/middleware/`. Why: `BaseHTTPMiddleware` wraps every
response in a task and a memory stream, buffers streamed bodies badly and has a history of cancellation and
contextvar quirks; a pure ASGI class is a plain `__call__(scope, receive, send)` with no hidden task. The
behaviour on the wire stays byte-identical, with one intended delta (duplicate headers survive `public_cache`).

## Design

| New module | Replaces | Public name |
|---|---|---|
| `core/middleware/__init__.py` | - | package docstring |
| `core/middleware/errors.py` | `errors.py` | `add_json_errors(app)`, `JsonErrorsMiddleware` |
| `core/middleware/public_cache.py` | `public_cache.py` | `add_public_cache(app)`, `PublicCacheMiddleware`, `PREFIX`, `CACHE_CONTROL` |
| `core/middleware/origin_check.py` | `origin_check.py` | `add_origin_check(app, origins)`, `OriginCheckMiddleware`, `origin_allowed`, `UNSAFE_METHODS` |

- The three `add_*` functions stay, so `main.py` keeps the same three calls in the same order, and each still ends
  in `app.add_middleware(...)` (which, like `@app.middleware`, makes the new layer outermost). Order in `main.py` is
  unchanged: Session, errors, public_cache, origin_check, CORS.
- No shim modules at the old paths: `main.py` and the tests import from `core.middleware.*`.
- Every class: a scope that is not `http` goes straight to the inner app.
- **errors**: `add_json_errors` keeps both exception handlers (`StarletteHTTPException`, `RequestValidationError`)
  exactly. The middleware wraps `send` to note `http.response.start`; on an exception it logs
  `unhandled error on <METHOD> <path>` (path only) and, only when no response has started, sends the JSON 500
  `{"detail": "Internal Server Error"}`. After a response started it logs and re-raises, never a second start.
- **origin_check**: same decision (`origin_allowed`), same warning line, same 403 `{"detail": "Origin not allowed"}`,
  answered by calling a `JSONResponse` as an ASGI app.
- **public_cache**: acts only on GET under `/api/public/`. It inspects `http.response.start`: a non-200 status
  forwards the start and every body message untouched (streamed). A 200 is buffered, then rewritten as before: weak
  ETag of the SHA-256 of the body, `cache-control` added only when the route sent none, 304 on a matching
  `If-None-Match` with no body and no `content-type`. Header names compare lowercased; `content-length` and
  `content-encoding` are dropped when the body is rewritten and `content-length` is recomputed; duplicate headers
  (`Set-Cookie`) are all kept (the old dict collapsed them: the one intended delta).

## Proof plan

- `/openapi.json` bytes and the 211-route unauthenticated status fingerprint, before and after (harness in scratch).
- An A/B wire harness: the old and new middleware over the same case matrix, comparing raw ASGI messages.
- Tests per acceptance criterion; mutation checks on the CSRF origin test and the cache's 200-only rule.
- Opus whole-branch security review; Gemini second opinion (high risk: CSRF, public routes).

## Proof

- `/openapi.json` (348,366 bytes) and the 211-route unauthenticated fingerprint are byte-identical before and after (a first run differed because two route docstrings feed OpenAPI; they were restored).
- Old-vs-new wire comparison over 28 cases (status, ordered raw headers, body): 27 identical, 1 differs: a public 200 with two `Set-Cookie` headers keeps both (the intended delta). Body framing is one message now instead of `BaseHTTPMiddleware`'s chunk plus empty chunk; bytes are the same.
- Mutation checks (never committed): `origin_allowed` always true and the check skipped (7 to 10 tests fail), the 200-only rule removed (3 fail), `content-length` left unstripped (2 fail), duplicate headers dropped (1 fails). All caught.

## Review

Opus whole-branch review: no Critical. One Important, pre-existing and not a regression: the session cookie's `Set-Cookie` can ride on a `Cache-Control: public` response for a signed-in admin (filed as #1175; behaviour is unchanged here, so out of scope). Minors fixed: errors docstring, closing body when a held 200 ends unfinished, websocket note, stronger tests.

## Second opinion

Gate: final review, high-risk B-tier (CSRF, data public routes return). Model `gemini-4-neon-high`. Conversation `b918ee60-0559-454f-a205-748f896229c0`. Verdict: fix first. No `denied_actions`; it could not run pytest, git or the proof harness.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | A 200 start with `trailers` is rewritten and loses the flag | Important | accepted: such a start now streams untouched; test added |
| 2 | A message before `http.response.start` (early hint) turns the cache off | Important | accepted: forwarded without leaving buffering; test added |
| 3 | `start["headers"]` raises when the optional key is absent | Important | accepted: `.get("headers", ())`; test added |
| 4 | Duplicate `Origin` headers: only the first is checked | Important (claimed) | noted: the old code read the first too, a browser sends one Origin, and a non-browser sender has no victim cookie |
| 5 | `Request(scope).url.path` can raise on a non-UTF-8 query string | Important | accepted: `scope["method"]` and `scope["path"]`; tests with `b"\xff"` for all three |
| 6 | The no-query log test could pass with no logging | Important | accepted: asserts the log line and message count |
| 7 | No test for the route's own ETag, CORS on 304, or `main.py` order | Important | accepted for the ETag cases; the order stays pinned by the CSRF, e2e-login and smoke checks, no new test |
| 8 | `content-encoding` stripped without decompressing; repeated `If-None-Match` | Minor | noted: the old behaviour, and nothing compresses inside the cache |
| 9 | A bare string as `allowed` turns the check into a substring test | Minor | noted: the one caller passes a list; `add_origin_check` makes a `frozenset` |
| 10 | Stale paths in `README.md`; "Six modules" | Minor | accepted: README paths and logger names; the "Six modules" line and the two OpenAPI-fed docstrings stay |
