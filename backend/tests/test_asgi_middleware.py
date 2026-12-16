"""The three pure ASGI middlewares, driven directly with hand-built scopes (#1105).

No TestClient: each case builds a scope, a `receive` and a recording `send`,
so the exact ASGI messages the middleware emits are what is asserted."""

import hashlib

import pytest
from starlette.responses import JSONResponse

from core.middleware.errors import JsonErrorsMiddleware
from core.middleware.origin_check import OriginCheckMiddleware
from core.middleware.public_cache import (
    CACHE_CONTROL,
    PublicCacheMiddleware,
    _matches,
)

OURS = "https://joey-haas.dev"
EVIL = "https://evil.example"


def http_scope(
    path: str = "/api/public/x",
    method: str = "GET",
    headers: list[tuple[bytes, bytes]] | None = None,
) -> dict:
    return {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "query_string": b"",
        "root_path": "",
        "headers": headers or [],
        "server": ("t", 80),
        "client": ("c", 1),
    }


async def receive():
    return {"type": "http.request", "body": b"", "more_body": False}


class Recorder:
    def __init__(self):
        self.messages: list[dict] = []

    async def __call__(self, message):
        self.messages.append(message)

    @property
    def starts(self):
        return [m for m in self.messages if m["type"] == "http.response.start"]


class Inner:
    """An inner app that records the scope it was called with."""

    def __init__(self):
        self.scopes: list[dict] = []

    async def __call__(self, scope, receive, send):
        self.scopes.append(scope)


def responder(status=200, headers=None, chunks=(b"{}",)):
    async def app(scope, receive, send):
        await send(
            {
                "type": "http.response.start",
                "status": status,
                "headers": headers if headers is not None else [],
            }
        )
        for i, chunk in enumerate(chunks):
            await send(
                {
                    "type": "http.response.body",
                    "body": chunk,
                    "more_body": i < len(chunks) - 1,
                }
            )

    return app


def header_list(message):
    return [(k, v) for k, v in message["headers"]]


# ---- every class: non-http scopes pass straight through -------------------


def _make(cls, inner):
    if cls is OriginCheckMiddleware:
        return cls(inner, allowed=frozenset({OURS}))
    return cls(inner)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "cls", [JsonErrorsMiddleware, PublicCacheMiddleware, OriginCheckMiddleware]
)
@pytest.mark.parametrize("kind", ["websocket", "lifespan"])
async def test_non_http_scopes_pass_through(cls, kind):
    inner = Inner()
    send = Recorder()
    scope = {
        "type": kind,
        "path": "/api/public/x",
        "headers": [(b"origin", EVIL.encode())],
    }
    await _make(cls, inner)(scope, receive, send)
    assert inner.scopes == [scope]
    assert inner.scopes[0] is scope
    assert send.messages == []


# ---- errors ---------------------------------------------------------------


@pytest.mark.asyncio
async def test_errors_raise_before_start_is_a_json_500(caplog):
    async def boom(scope, receive, send):
        raise RuntimeError("down")

    send = Recorder()
    await JsonErrorsMiddleware(boom)(http_scope("/x", "GET"), receive, send)
    assert len(send.starts) == 1
    assert send.starts[0]["status"] == 500
    body = b"".join(m.get("body", b"") for m in send.messages)
    assert body == b'{"detail":"Internal Server Error"}'
    assert "unhandled error on GET /x" in caplog.text


@pytest.mark.asyncio
async def test_errors_raise_after_start_sends_no_second_start_and_reraises(caplog):
    async def boom(scope, receive, send):
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"a", "more_body": True})
        raise RuntimeError("mid-body")

    send = Recorder()
    with pytest.raises(RuntimeError, match="mid-body"):
        await JsonErrorsMiddleware(boom)(http_scope("/x"), receive, send)
    assert len(send.starts) == 1
    assert len(send.messages) == 2
    assert "unhandled error on GET /x" in caplog.text


@pytest.mark.asyncio
async def test_errors_log_the_path_without_the_query(caplog):
    async def boom(scope, receive, send):
        raise RuntimeError("down")

    scope = http_scope("/x")
    scope["query_string"] = b"token=secret"
    await JsonErrorsMiddleware(boom)(scope, receive, Recorder())
    assert "secret" not in caplog.text
    assert "unhandled error on GET /x" in caplog.text


@pytest.mark.asyncio
async def test_errors_cope_with_an_undecodable_query_string(caplog):
    async def boom(scope, receive, send):
        raise RuntimeError("down")

    scope = http_scope("/x")
    scope["query_string"] = b"\xff"
    send = Recorder()
    await JsonErrorsMiddleware(boom)(scope, receive, send)
    assert send.starts[0]["status"] == 500
    assert "unhandled error on GET /x" in caplog.text


@pytest.mark.asyncio
async def test_origin_check_copes_with_an_undecodable_query_string():
    scope = http_scope("/x", "POST", [(b"origin", EVIL.encode())])
    scope["query_string"] = b"\xff"
    send = Recorder()
    await OriginCheckMiddleware(Inner(), allowed=frozenset({OURS}))(
        scope, receive, send
    )
    assert send.starts[0]["status"] == 403


# ---- origin_check ---------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize("method", ["POST", "PUT", "PATCH", "DELETE"])
async def test_foreign_origin_on_unsafe_methods_is_a_403(method, caplog):
    inner = Inner()
    send = Recorder()
    scope = http_scope("/api/x", method, [(b"origin", EVIL.encode())])
    await _make(OriginCheckMiddleware, inner)(scope, receive, send)
    assert inner.scopes == []
    assert send.starts[0]["status"] == 403
    body = b"".join(m.get("body", b"") for m in send.messages)
    assert b'"Origin not allowed"' in body
    assert "refused" in caplog.text and "/api/x" in caplog.text


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("method", "headers"),
    [
        ("POST", [(b"origin", OURS.encode())]),
        ("POST", []),
        ("GET", [(b"origin", EVIL.encode())]),
    ],
)
async def test_allowed_missing_and_safe_requests_pass(method, headers):
    inner = Inner()
    send = Recorder()
    scope = http_scope("/api/x", method, headers)
    await _make(OriginCheckMiddleware, inner)(scope, receive, send)
    assert inner.scopes == [scope]
    assert send.messages == []


# ---- public_cache ---------------------------------------------------------


async def run_cache(app, path="/api/public/x", method="GET", headers=None):
    send = Recorder()
    await PublicCacheMiddleware(app)(http_scope(path, method, headers), receive, send)
    return send


def etag_of(body: bytes) -> bytes:
    return f'W/"{hashlib.sha256(body).hexdigest()[:32]}"'.encode()


@pytest.mark.asyncio
async def test_a_200_gets_etag_cache_control_and_a_recomputed_length():
    app = responder(
        headers=[(b"content-type", b"application/json"), (b"content-length", b"999")]
    )
    send = await run_cache(app, headers=None)
    assert send.messages[0] == {
        "type": "http.response.start",
        "status": 200,
        "headers": [
            (b"content-type", b"application/json"),
            (b"etag", etag_of(b"{}")),
            (b"cache-control", CACHE_CONTROL.encode()),
            (b"content-length", b"2"),
        ],
    }
    assert send.messages[1] == {"type": "http.response.body", "body": b"{}"}
    assert len(send.messages) == 2


@pytest.mark.asyncio
async def test_mixed_case_names_are_honoured_and_stripped_or_kept():
    app = responder(
        headers=[
            (b"Content-Type", b"text/plain"),
            (b"Cache-Control", b"public, max-age=300"),
            (b"Content-Length", b"77"),
            (b"Content-Encoding", b"gzip"),
            (b"Set-Cookie", b"s=1"),
        ],
        chunks=(b"abc",),
    )
    send = await run_cache(app)
    headers = header_list(send.messages[0])
    names = [k for k, _ in headers]
    assert b"set-cookie" not in names
    assert names.count(b"cache-control") == 1
    assert (b"cache-control", b"public, max-age=300") in headers
    assert b"content-encoding" not in names
    assert (b"content-length", b"3") in headers
    assert names.count(b"content-length") == 1
    assert all(k == k.lower() for k in names)


@pytest.mark.asyncio
async def test_duplicate_headers_survive_in_order_but_set_cookie_is_dropped():
    app = responder(
        headers=[
            (b"x-odd", b"1"),
            (b"set-cookie", b"a=1"),
            (b"x-odd", b"2"),
            (b"set-cookie", b"b=2"),
        ],
    )
    send = await run_cache(app)
    headers = header_list(send.messages[0])
    assert [v for k, v in headers if k == b"x-odd"] == [b"1", b"2"]
    assert not [v for k, v in headers if k == b"set-cookie"]


@pytest.mark.asyncio
async def test_a_chunked_200_is_buffered_into_one_body():
    app = responder(chunks=(b"he", b"llo", b" world"))
    send = await run_cache(app)
    assert len(send.messages) == 2
    assert send.messages[1]["body"] == b"hello world"
    assert (b"etag", etag_of(b"hello world")) in header_list(send.messages[0])
    assert (b"content-length", b"11") in header_list(send.messages[0])


@pytest.mark.asyncio
async def test_a_zero_length_200_still_gets_headers():
    app = responder(chunks=(b"",))
    send = await run_cache(app)
    assert send.messages[1] == {"type": "http.response.body", "body": b""}
    assert (b"content-length", b"0") in header_list(send.messages[0])
    assert (b"etag", etag_of(b"")) in header_list(send.messages[0])


@pytest.mark.asyncio
async def test_a_matching_if_none_match_is_a_bare_304():
    tag = etag_of(b"{}")
    app = responder(headers=[(b"content-type", b"application/json"), (b"x-keep", b"1")])
    send = await run_cache(app, headers=[(b"if-none-match", tag)])
    start = send.messages[0]
    assert start["status"] == 304
    names = [k for k, _ in start["headers"]]
    assert b"content-type" not in names
    assert b"content-length" not in names
    assert (b"etag", tag) in start["headers"]
    assert (b"cache-control", CACHE_CONTROL.encode()) in start["headers"]
    assert (b"x-keep", b"1") in start["headers"]
    assert send.messages[1] == {"type": "http.response.body", "body": b""}


@pytest.mark.asyncio
async def test_a_304_keeps_a_routes_own_cache_control():
    app = responder(headers=[(b"cache-control", b"no-cache")])
    send = await run_cache(app, headers=[(b"if-none-match", b"*")])
    assert send.messages[0]["status"] == 304
    assert (b"cache-control", b"no-cache") in send.messages[0]["headers"]


@pytest.mark.parametrize(
    ("header", "matches"),
    [
        ("*", True),
        ('W/"abc"', True),
        ('"abc"', True),
        ('"zzz", W/"abc"', True),
        ('W/"zzz"', False),
        ("", False),
    ],
)
def test_matches(header, matches):
    assert _matches(header, 'W/"abc"') is matches


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [404, 500])
async def test_a_non_200_is_streamed_untouched(status):
    chunks = (b"one", b"two", b"three")
    start = {
        "type": "http.response.start",
        "status": status,
        "headers": [(b"X-Odd", b"1"), (b"set-cookie", b"a=1"), (b"set-cookie", b"b=2")],
    }
    sent: list[dict] = []
    seen_before_finish: list[int] = []

    async def app(scope, receive, send):
        await send(start)
        for i, chunk in enumerate(chunks):
            await send(
                {
                    "type": "http.response.body",
                    "body": chunk,
                    "more_body": i < len(chunks) - 1,
                }
            )
            seen_before_finish.append(len(sent))

    async def record(message):
        sent.append(message)

    await PublicCacheMiddleware(app)(http_scope(), receive, record)
    assert sent[0] == start
    assert [m["body"] for m in sent[1:]] == list(chunks)
    # each chunk reached the wire as soon as the app sent it (no buffering)
    assert seen_before_finish == [2, 3, 4]


@pytest.mark.asyncio
async def test_a_non_get_and_other_paths_pass_untouched():
    start = {
        "type": "http.response.start",
        "status": 200,
        "headers": [(b"Content-Length", b"2")],
    }

    async def app(scope, receive, send):
        await send(start)
        await send({"type": "http.response.body", "body": b"{}"})

    for method, path in [("POST", "/api/public/x"), ("GET", "/api/items")]:
        send = await run_cache(app, path=path, method=method)
        assert send.messages == [start, {"type": "http.response.body", "body": b"{}"}]


@pytest.mark.asyncio
async def test_other_message_types_flush_and_stop_buffering():
    trailers = {"type": "http.response.trailers", "headers": [], "more_trailers": False}

    async def app(scope, receive, send):
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"a", "more_body": True})
        await send(trailers)
        await send({"type": "http.response.body", "body": b"b"})

    send = await run_cache(app)
    assert [m["type"] for m in send.messages] == [
        "http.response.start",
        "http.response.body",
        "http.response.trailers",
        "http.response.body",
    ]
    assert send.messages[0]["headers"] == []
    assert send.messages[1]["body"] == b"a"
    assert send.messages[3]["body"] == b"b"


@pytest.mark.asyncio
async def test_json_response_through_the_cache_keeps_its_shape():
    send = await run_cache(JSONResponse({"a": 1}))
    body = b'{"a":1}'
    assert send.messages[0] == {
        "type": "http.response.start",
        "status": 200,
        "headers": [
            (b"content-type", b"application/json"),
            (b"etag", etag_of(body)),
            (b"cache-control", CACHE_CONTROL.encode()),
            (b"content-length", b"7"),
        ],
    }
    assert send.messages[1] == {"type": "http.response.body", "body": body}


@pytest.mark.asyncio
async def test_a_held_200_with_no_final_body_is_flushed_and_completed():
    async def app(scope, receive, send):
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"a", "more_body": True})

    send = await run_cache(app)
    assert send.messages == [
        {"type": "http.response.start", "status": 200, "headers": []},
        {"type": "http.response.body", "body": b"a", "more_body": True},
        {"type": "http.response.body", "body": b"", "more_body": False},
    ]


@pytest.mark.asyncio
async def test_an_exception_while_a_200_is_held_propagates_and_sends_nothing():
    async def app(scope, receive, send):
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"a", "more_body": True})
        raise RuntimeError("mid-body")

    send = Recorder()
    with pytest.raises(RuntimeError, match="mid-body"):
        await PublicCacheMiddleware(app)(http_scope("/api/public/x"), receive, send)
    assert send.messages == []


@pytest.mark.asyncio
async def test_json_500_bytes_match_the_old_shape():
    async def boom(scope, receive, send):
        raise RuntimeError("down")

    send = Recorder()
    await JsonErrorsMiddleware(boom)(http_scope("/x"), receive, send)
    assert send.messages[0] == {
        "type": "http.response.start",
        "status": 500,
        "headers": [
            (b"content-length", b"34"),
            (b"content-type", b"application/json"),
        ],
    }
    assert send.messages[1] == {
        "type": "http.response.body",
        "body": b'{"detail":"Internal Server Error"}',
    }


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("method", "origin"), [("post", EVIL), ("POST", "null"), ("post", "null")]
)
async def test_lowercase_method_and_null_origin_are_refused(method, origin):
    inner = Inner()
    send = Recorder()
    scope = http_scope("/api/x", method, [(b"origin", origin.encode())])
    await _make(OriginCheckMiddleware, inner)(scope, receive, send)
    assert inner.scopes == []
    assert send.starts[0]["status"] == 403


@pytest.mark.asyncio
async def test_a_200_with_trailers_is_forwarded_untouched():
    messages = [
        {
            "type": "http.response.start",
            "status": 200,
            "headers": [(b"content-length", b"2")],
            "trailers": True,
        },
        {"type": "http.response.body", "body": b"{}", "more_body": False},
        {"type": "http.response.trailers", "headers": [(b"x-t", b"1")]},
    ]

    async def app(scope, receive, send):
        for m in messages:
            await send(m)

    send = await run_cache(app)
    assert send.messages == messages


@pytest.mark.asyncio
async def test_a_message_before_start_does_not_stop_the_rewrite():
    async def app(scope, receive, send):
        await send({"type": "http.response.early_hint", "links": [b"</a>"]})
        await responder()(scope, receive, send)

    send = await run_cache(app)
    assert send.messages[0]["type"] == "http.response.early_hint"
    start = send.messages[1]
    assert (b"etag", etag_of(b"{}")) in start["headers"]
    assert (b"cache-control", CACHE_CONTROL.encode()) in start["headers"]


@pytest.mark.asyncio
async def test_a_start_without_headers_still_gets_etag_and_cache_control():
    async def app(scope, receive, send):
        await send({"type": "http.response.start", "status": 200})
        await send({"type": "http.response.body", "body": b"{}"})

    send = await run_cache(app)
    assert (b"etag", etag_of(b"{}")) in send.messages[0]["headers"]
    assert (b"cache-control", CACHE_CONTROL.encode()) in send.messages[0]["headers"]


@pytest.mark.asyncio
async def test_public_cache_copes_with_an_undecodable_query_string():
    scope = http_scope()
    scope["query_string"] = b"\xff"
    send = Recorder()
    await PublicCacheMiddleware(responder())(scope, receive, send)
    assert (b"etag", etag_of(b"{}")) in send.messages[0]["headers"]


@pytest.mark.asyncio
@pytest.mark.parametrize("name", [b"etag", b"ETag"])
async def test_a_routes_own_etag_is_replaced_by_the_computed_one(name):
    send = await run_cache(responder(headers=[(name, b'"mine"')]))
    etags = [v for k, v in send.messages[0]["headers"] if k.lower() == b"etag"]
    assert etags == [etag_of(b"{}")]


# ---- Set-Cookie never leaves a 200 under /api/public/ (#1175) --------------

COOKIE_HEADERS = [
    (b"x-keep", b"1"),
    (b"Set-Cookie", b"a=1"),
    (b"set-cookie", b"b=2"),
]


def _cookie_names(message) -> list[bytes]:
    return [k.lower() for k, _ in message["headers"]]


@pytest.mark.asyncio
async def test_a_held_200_flushed_by_another_message_loses_set_cookie():
    async def app(scope, receive, send):
        await send(
            {"type": "http.response.start", "status": 200, "headers": COOKIE_HEADERS}
        )
        await send({"type": "http.response.pathsend", "path": "/f"})

    send = await run_cache(app)
    assert send.messages[0]["headers"] == [(b"x-keep", b"1")]
    assert send.messages[1]["type"] == "http.response.pathsend"


@pytest.mark.asyncio
async def test_a_held_200_with_no_final_body_loses_set_cookie():
    async def app(scope, receive, send):
        await send(
            {"type": "http.response.start", "status": 200, "headers": COOKIE_HEADERS}
        )
        await send({"type": "http.response.body", "body": b"a", "more_body": True})

    send = await run_cache(app)
    assert send.messages[0]["headers"] == [(b"x-keep", b"1")]
    assert send.messages[-1] == {
        "type": "http.response.body",
        "body": b"",
        "more_body": False,
    }


@pytest.mark.asyncio
async def test_a_200_with_trailers_loses_set_cookie():
    async def app(scope, receive, send):
        await send(
            {
                "type": "http.response.start",
                "status": 200,
                "headers": COOKIE_HEADERS,
                "trailers": True,
            }
        )
        await send({"type": "http.response.body", "body": b"{}"})
        await send({"type": "http.response.trailers", "headers": []})

    send = await run_cache(app)
    assert send.messages[0]["headers"] == [(b"x-keep", b"1")]
    assert send.messages[0]["trailers"] is True


@pytest.mark.asyncio
async def test_a_404_keeps_its_set_cookie():
    send = await run_cache(responder(status=404, headers=COOKIE_HEADERS))
    assert send.messages[0]["headers"] == COOKIE_HEADERS
