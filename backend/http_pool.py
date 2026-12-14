"""Shared outbound HTTP clients, one per external service.

A client per request throws away the TCP and TLS connection a nightly job could
reuse across its hundred-odd sequential calls. Each service module registers
its client settings (timeout, default headers) at import; the app's lifespan
opens one client per registration and closes them on shutdown.

Code that runs outside the lifespan -- tests, scripts, one-off jobs -- finds
no open pool and gets a fresh client built from the same settings and closed
on exit, exactly as before. So `client_for` works everywhere and the pool is
only an optimisation.

Logging: the clients log through httpx2's loggers, which `config.configure_logging`
holds at WARNING because several keys travel in query strings. Nothing here
changes that.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx2

logger = logging.getLogger(__name__)

# service -> keyword arguments for httpx2.AsyncClient
_specs: dict[str, dict] = {}
# service -> the open shared client; empty outside the lifespan
_clients: dict[str, httpx2.AsyncClient] = {}


def register(service: str, **client_kwargs) -> None:
    """Declares `service`'s client settings. Idempotent for the same service."""
    _specs[service] = client_kwargs


def _build_shared(kwargs: dict) -> httpx2.AsyncClient:
    """A pooled client that never keeps a cookie.

    A long-lived client has a cookie jar, which the old per-call clients never
    carried across calls. seed_image fetches arbitrary user-supplied hosts, and
    no service here should replay one response's cookies on the next request.
    The hook empties the jar after every response (redirect hops included), so
    nothing is ever sent back.
    """
    client = httpx2.AsyncClient(**kwargs)

    async def forget_cookies(_response: httpx2.Response) -> None:
        client.cookies.clear()

    client.event_hooks["response"].append(forget_cookies)
    return client


@asynccontextmanager
async def client_for(service: str) -> AsyncIterator[httpx2.AsyncClient]:
    """The shared client for `service`, or a throwaway one with the same
    settings when no pool is open. Never closes the shared client."""
    shared = _clients.get(service)
    if shared is not None:
        yield shared
        return
    async with httpx2.AsyncClient(**_specs[service]) as client:
        yield client


async def open_pool() -> None:
    """Opens one client for every registered service."""
    for service, kwargs in _specs.items():
        if service not in _clients:
            _clients[service] = _build_shared(kwargs)
    logger.info("http pool open: %s", ", ".join(sorted(_clients)) or "none")


async def close_pool() -> None:
    """Closes every shared client; later calls fall back to throwaway ones."""
    clients = list(_clients.values())
    _clients.clear()
    for client in clients:
        await client.aclose()


def pool_lifespan(inner):
    """Wraps another lifespan so the pool is open while the app serves."""

    @asynccontextmanager
    async def lifespan(app) -> AsyncIterator[None]:
        await open_pool()
        try:
            async with inner(app):
                yield
        finally:
            await close_pool()

    return lifespan
