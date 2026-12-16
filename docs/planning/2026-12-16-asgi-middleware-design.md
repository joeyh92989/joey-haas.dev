---
type: design
status: active
issue: 1105
epic: 961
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
