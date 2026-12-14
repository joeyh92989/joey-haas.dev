import httpx2
import pytest

import http_pool
import intake.seed_image  # noqa: F401  (each registers its client on import)
import llm  # noqa: F401
import schema_check
import sources.comicvine  # noqa: F401
import sources.igdb  # noqa: F401
import sources.metron  # noqa: F401
import sources.openlibrary  # noqa: F401
import sources.tmdb  # noqa: F401


@pytest.fixture(autouse=True)
def _restore_registry():
    saved = dict(http_pool._specs)
    yield
    http_pool._specs.clear()
    http_pool._specs.update(saved)
    http_pool._clients.clear()


@pytest.mark.asyncio
async def test_without_a_pool_each_call_gets_a_fresh_client_that_is_closed():
    http_pool.register("probe", timeout=3.0)
    async with http_pool.client_for("probe") as first:
        assert first.timeout == httpx2.Timeout(3.0)
    assert first.is_closed
    async with http_pool.client_for("probe") as second:
        assert second is not first


@pytest.mark.asyncio
async def test_an_open_pool_hands_out_one_client_and_close_closes_it():
    http_pool.register("probe", timeout=3.0, headers={"X-Probe": "1"})
    await http_pool.open_pool()
    try:
        async with http_pool.client_for("probe") as first:
            pass
        async with http_pool.client_for("probe") as second:
            assert second is first
        # Using it never closes it, and the per-service settings are kept.
        assert not first.is_closed
        assert first.headers["X-Probe"] == "1"
        assert first.timeout == httpx2.Timeout(3.0)
    finally:
        await http_pool.close_pool()
    assert first.is_closed
    # After shutdown the fallback applies again.
    async with http_pool.client_for("probe") as third:
        assert third is not first


@pytest.mark.asyncio
async def test_the_lifespan_opens_and_closes_the_pool_around_the_inner_one():
    http_pool.register("probe", timeout=3.0)
    order = []

    from contextlib import asynccontextmanager

    @asynccontextmanager
    async def inner(_app):
        order.append("inner up")
        yield
        order.append("inner down")

    async with http_pool.pool_lifespan(inner)(None):
        assert "probe" in http_pool._clients
    assert order == ["inner up", "inner down"]
    assert http_pool._clients == {}


def test_every_service_module_registers_its_client():

    assert {
        "comicvine",
        "igdb",
        "metron",
        "openlibrary",
        "tmdb",
        "gemini",
        "seed_image",
    } <= set(http_pool._specs)


def test_the_migrations_are_scanned_once(monkeypatch):
    schema_check._scan_migrations.cache_clear()
    calls = []
    real = schema_check._script_directory
    monkeypatch.setattr(
        schema_check, "_script_directory", lambda: calls.append(1) or real()
    )
    schema_check.known_revisions()
    schema_check.code_head_revision()
    schema_check.known_revisions()
    assert len(calls) == 1
    schema_check._scan_migrations.cache_clear()


def _cookie_server():
    """A transport that sets a cookie on first contact and records what each
    later request sent back."""
    seen: list[str | None] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(request.headers.get("cookie"))
        return httpx2.Response(200, headers={"set-cookie": "sid=abc; Path=/"})

    return httpx2.MockTransport(handler), seen


@pytest.mark.asyncio
async def test_a_pooled_client_never_sends_back_a_cookie_it_was_given():

    transport, seen = _cookie_server()
    # Every real spec, with the network swapped for the recording transport.
    for service, spec in list(http_pool._specs.items()):
        http_pool._specs[service] = {**spec, "transport": transport}
    await http_pool.open_pool()
    try:
        for service in http_pool._specs:
            seen.clear()
            async with http_pool.client_for(service) as client:
                await client.get("https://example.test/a")
                await client.get("https://example.test/b")
            assert seen == [None, None], service
    finally:
        await http_pool.close_pool()


def test_the_seed_image_client_never_follows_redirects():

    # SSRF guard: fetch_image re-checks every hop's host itself, so the client
    # must not follow a redirect on its own.
    assert http_pool._specs["seed_image"]["follow_redirects"] is False


@pytest.mark.asyncio
async def test_the_pooled_seed_image_client_does_not_follow_redirects():

    await http_pool.open_pool()
    try:
        async with http_pool.client_for("seed_image") as client:
            assert client.follow_redirects is False
    finally:
        await http_pool.close_pool()
