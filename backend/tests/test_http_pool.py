import httpx2
import pytest

import http_pool
import schema_check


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
    import intake.seed_image  # noqa: F401
    import llm  # noqa: F401
    import sources.comicvine  # noqa: F401
    import sources.igdb  # noqa: F401
    import sources.metron  # noqa: F401
    import sources.openlibrary  # noqa: F401
    import sources.tmdb  # noqa: F401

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
