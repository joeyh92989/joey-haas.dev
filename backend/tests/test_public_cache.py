"""Public reads carry Cache-Control and an ETag, and answer 304 (#265)."""

import pytest
from fastapi import FastAPI, Request, Response
from httpx2 import ASGITransport, AsyncClient

from core.middleware.public_cache import CACHE_CONTROL, add_public_cache


def _app() -> FastAPI:
    app = FastAPI()
    state = {"body": {"a": 1}}

    @app.get("/api/public/thing")
    async def thing():
        return state["body"]

    @app.get("/api/public/own")
    async def own(response: Response):
        response.headers["Cache-Control"] = "public, max-age=300"
        return {"x": 1}

    @app.get("/api/public/missing")
    async def missing():
        return Response(status_code=404)

    @app.get("/api/items")
    async def private():
        return {"private": True}

    @app.post("/api/public/post")
    async def post():
        return {"ok": True}

    app.state.body = state
    add_public_cache(app)
    return app


def _client(app):
    # the cookie jar kept the session cookie only with host testserver.
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver")


@pytest.mark.asyncio
async def test_a_public_read_has_cache_control_and_an_etag():
    async with _client(_app()) as c:
        r = await c.get("/api/public/thing")
    assert r.status_code == 200
    assert r.headers["cache-control"] == CACHE_CONTROL
    assert (
        "max-age=60" in CACHE_CONTROL and "stale-while-revalidate=300" in CACHE_CONTROL
    )
    assert r.headers["etag"].startswith('W/"')
    assert r.json() == {"a": 1}


@pytest.mark.asyncio
async def test_a_matching_etag_gets_a_304_without_a_body():
    async with _client(_app()) as c:
        first = await c.get("/api/public/thing")
        again = await c.get(
            "/api/public/thing", headers={"If-None-Match": first.headers["etag"]}
        )
    assert again.status_code == 304
    assert again.content == b""
    assert again.headers["etag"] == first.headers["etag"]
    assert again.headers["cache-control"] == CACHE_CONTROL


@pytest.mark.asyncio
async def test_a_changed_body_changes_the_etag():
    app = _app()
    async with _client(app) as c:
        first = await c.get("/api/public/thing")
        app.state.body["body"] = {"a": 2}
        again = await c.get(
            "/api/public/thing", headers={"If-None-Match": first.headers["etag"]}
        )
    assert again.status_code == 200
    assert again.headers["etag"] != first.headers["etag"]


@pytest.mark.asyncio
async def test_a_route_that_sets_its_own_cache_control_keeps_it():
    async with _client(_app()) as c:
        r = await c.get("/api/public/own")
    assert r.headers["cache-control"] == "public, max-age=300"
    assert "etag" in r.headers


@pytest.mark.asyncio
async def test_errors_other_paths_and_writes_are_left_alone():
    async with _client(_app()) as c:
        missing = await c.get("/api/public/missing")
        private = await c.get("/api/items")
        post = await c.post("/api/public/post")
    for r in (missing, private, post):
        assert "etag" not in r.headers
        assert "cache-control" not in r.headers


# ---- no Set-Cookie on a public response (#1175) ----------------------------


def _session_app() -> FastAPI:
    """Stack as in main.py: SessionMiddleware inner, public_cache outside it.

    /test-login writes session["user"], and every other route here except
    /api/public/anon and /api/me writes session["seen"], so SessionMiddleware
    sends the cookie on them whatever the Starlette version (newer ones send
    only a modified session; older ones sent any non-empty one)."""
    from starlette.middleware.sessions import SessionMiddleware

    app = FastAPI()

    @app.get("/api/public/thing")
    async def thing(request: Request):
        request.session["seen"] = 1
        return {"a": 1}

    @app.get("/api/public/cookie")
    async def cookie(request: Request, response: Response):
        request.session["seen"] = 1
        response.set_cookie("own", "1")
        response.headers.append("set-cookie", "dup=2")
        return {"c": 1}

    @app.get("/api/public/missing")
    async def missing(request: Request):
        request.session["seen"] = 1
        return Response(status_code=404)

    @app.get("/api/items")
    async def private(request: Request):
        request.session["seen"] = 1
        return {"private": True}

    @app.get("/api/public/anon")
    async def anon():
        return {"a": 1}

    @app.get("/api/me")
    async def me(request: Request):
        return {"user": request.session.get("user")}

    @app.get("/test-login")
    async def login(request: Request):
        request.session["user"] = "admin"
        return {"ok": True}

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    add_public_cache(app)
    return app


async def _login(c: AsyncClient) -> None:
    r = await c.get("/test-login")
    assert "session=" in r.headers["set-cookie"]


@pytest.mark.asyncio
async def test_an_anonymous_public_read_sets_no_cookie():
    async with _client(_session_app()) as c:
        r = await c.get("/api/public/anon")
    assert "set-cookie" not in r.headers
    assert r.headers["cache-control"] == CACHE_CONTROL
    assert "etag" in r.headers


@pytest.mark.asyncio
async def test_the_login_cookie_survives_a_public_read():
    async with _client(_session_app()) as c:
        await _login(c)
        public = await c.get("/api/public/anon")
        me = await c.get("/api/me")
    assert public.headers.get_list("set-cookie") == []
    assert me.json() == {"user": "admin"}


@pytest.mark.asyncio
async def test_a_signed_in_public_read_has_no_set_cookie_but_stays_cacheable():
    app = _session_app()
    async with _client(app) as c:
        await _login(c)
        r = await c.get("/api/public/thing")
    assert r.status_code == 200
    assert r.headers.get_list("set-cookie") == []
    assert r.headers["cache-control"] == CACHE_CONTROL
    assert r.headers["etag"].startswith('W/"')


@pytest.mark.asyncio
async def test_a_signed_in_304_has_no_set_cookie():
    app = _session_app()
    async with _client(app) as c:
        await _login(c)
        first = await c.get("/api/public/thing")
        again = await c.get(
            "/api/public/thing", headers={"If-None-Match": first.headers["etag"]}
        )
    assert again.status_code == 304
    assert again.headers.get_list("set-cookie") == []


@pytest.mark.asyncio
async def test_a_cookie_set_by_the_public_route_is_dropped_on_200_and_304():
    app = _session_app()
    async with _client(app) as c:
        await _login(c)
        first = await c.get("/api/public/cookie")
        again = await c.get(
            "/api/public/cookie", headers={"If-None-Match": first.headers["etag"]}
        )
    assert first.status_code == 200
    assert first.headers.get_list("set-cookie") == []
    assert again.status_code == 304
    assert again.headers.get_list("set-cookie") == []


@pytest.mark.asyncio
async def test_a_non_public_route_still_refreshes_the_session_cookie():
    app = _session_app()
    async with _client(app) as c:
        await _login(c)
        r = await c.get("/api/items")
    assert "session=" in r.headers["set-cookie"]


@pytest.mark.asyncio
async def test_a_non_200_public_response_is_untouched():
    app = _session_app()
    async with _client(app) as c:
        await _login(c)
        r = await c.get("/api/public/missing")
    assert r.status_code == 404
    assert "session=" in r.headers["set-cookie"]
    assert "etag" not in r.headers
    assert "cache-control" not in r.headers
