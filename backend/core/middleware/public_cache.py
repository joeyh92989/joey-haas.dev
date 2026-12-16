"""Cache-Control and a weak ETag on the unauthenticated public reads (#265).

`/shelf/games` refetches `/api/public/items` on every visit after painting
the snapshot, which wakes the free-tier API and sends the whole body each
time. A 60 second max-age spares repeat visits, and an ETag lets a
revalidation cost a 304 instead of 100 KB.

The ETag is a hash of the body actually served, not the `/next` fingerprint
(public/next_cache.py): the fingerprint remains the server-side cache key for
that one body, and nothing new a body reads has to join anything here, since
a changed body changes its hash. The body is still built per request; only
the transfer is saved.

Only a 200 GET under /api/public/ is touched, so no error or write gets a
cache header. A route that sets its own Cache-Control (/status,
/api/public/site-stats, submissions/token) keeps it.

A 200 GET under /api/public/ never carries Set-Cookie, whether rewritten or
flushed unrewritten; non-200 responses are forwarded untouched (#1175).
SessionMiddleware sits inside this one; sent as `Cache-Control: public` beside
a cookie, a response could be stored by a shared cache or CDN and the cookie
replayed to others. Every Set-Cookie is dropped, the route's own included. In
the installed Starlette (1.10) the session cookie is sent only when the session
is modified, so no route refreshes it on reads; public reads simply never carry
it, and login sets it outside /api/public/.
"""

from __future__ import annotations

import hashlib

from fastapi import FastAPI
from starlette.datastructures import Headers
from starlette.types import ASGIApp, Message, Receive, Scope, Send

PREFIX = "/api/public/"
CACHE_CONTROL = "public, max-age=60, stale-while-revalidate=300"


def _matches(header: str, etag: str) -> bool:
    """Whether an If-None-Match value names `etag` (weak comparison)."""
    wanted = etag.removeprefix("W/")
    for part in header.split(","):
        part = part.strip()
        if part == "*" or part.removeprefix("W/") == wanted:
            return True
    return False


def _without_cookies(message: Message) -> Message:
    """A copy of a response start message with every Set-Cookie removed."""
    return {
        **message,
        "headers": [
            (k, v) for k, v in message.get("headers", ()) if k.lower() != b"set-cookie"
        ],
    }


class PublicCacheMiddleware:
    """Pure ASGI cache headers for GET /api/public/*.

    Non-http scopes, other methods and other paths go straight to the app. A
    non-200 response is forwarded message by message, never buffered or changed.
    A 200 is held until its last body chunk, then rewritten: weak ETag of the
    body, Cache-Control only when the route sent none, 304 on a matching
    If-None-Match. A 200 never carries Set-Cookie, whether rewritten or flushed
    unrewritten (a non-body message while held, no final body, trailers) (#1175).
    Header names are compared lowercased; other duplicate headers all survive,
    the one change from the old dict-based version."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        if scope["method"] != "GET" or not scope["path"].startswith(PREFIX):
            await self.app(scope, receive, send)
            return

        if_none_match = Headers(scope=scope).get("if-none-match", "")
        held: Message | None = None  # the 200 start, until the body is complete
        chunks: list[bytes] = []
        passthrough = False

        async def flush_held() -> None:
            nonlocal held
            if held is not None:
                start, held = held, None
                await send(_without_cookies(start))
                for chunk in chunks:
                    await send(
                        {"type": "http.response.body", "body": chunk, "more_body": True}
                    )
                chunks.clear()

        async def rewriting_send(message: Message) -> None:
            nonlocal held, passthrough
            if passthrough:
                await send(message)
                return
            kind = message["type"]
            if held is None and kind == "http.response.start":
                if message["status"] != 200 or message.get("trailers"):
                    passthrough = True
                    await send(
                        message
                        if message["status"] != 200
                        else _without_cookies(message)
                    )
                else:
                    held = message
                return
            if held is not None and kind == "http.response.body":
                chunks.append(message.get("body", b""))
                if message.get("more_body", False):
                    return
                start, held = held, None
                body = b"".join(chunks)
                chunks.clear()
                passthrough = True
                await self._send_rewritten(start, body, if_none_match, send)
                return
            if held is None:
                # Nothing held yet (early_hint, debug...): forward it and keep
                # waiting for the start.
                await send(message)
                return
            # Anything else while a 200 is held (pathsend, zerosend, trailers
            # ...) is not a plain body we can hash: send what is held as it
            # came and stop buffering, so those messages stay untouched.
            await flush_held()
            passthrough = True
            await send(message)

        await self.app(scope, receive, rewriting_send)
        if held is not None:  # the app ended without a final body message
            # held is only ever set before the final body, so completing the
            # response here cannot double-complete it.
            await flush_held()
            await send({"type": "http.response.body", "body": b"", "more_body": False})

    @staticmethod
    async def _send_rewritten(
        start: Message, body: bytes, if_none_match: str, send: Send
    ) -> None:
        etag = f'W/"{hashlib.sha256(body).hexdigest()[:32]}"'
        # Same list the old dict-then-Response() built: lowercase names, no
        # content-length/content-encoding/set-cookie, etag in place or appended,
        # cache-control only if absent, then starlette's own content-length.
        headers: list[tuple[bytes, bytes]] = []
        has_etag = has_cache_control = False
        for name, value in start.get("headers", ()):
            name = name.lower()
            if name in (b"content-length", b"content-encoding", b"set-cookie"):
                continue
            if name == b"etag":
                if has_etag:
                    continue
                has_etag = True
                value = etag.encode("latin-1")
            if name == b"cache-control":
                has_cache_control = True
            headers.append((name, value))
        if not has_etag:
            headers.append((b"etag", etag.encode("latin-1")))
        if not has_cache_control:
            headers.append((b"cache-control", CACHE_CONTROL.encode("latin-1")))
        if _matches(if_none_match, etag):
            status = 304
            headers = [(k, v) for k, v in headers if k != b"content-type"]
            body = b""
        else:
            status = 200
            headers.append((b"content-length", str(len(body)).encode("latin-1")))
        await send(
            {"type": "http.response.start", "status": status, "headers": headers}
        )
        await send({"type": "http.response.body", "body": body})


def add_public_cache(app: FastAPI) -> None:
    """Register before CORSMiddleware, so CORS stays outermost and its
    headers land on the 304 too."""
    app.add_middleware(PublicCacheMiddleware)
