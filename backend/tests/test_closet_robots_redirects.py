"""robots.txt and the product JSON may redirect, but only through the guard
(closet_resolver.Fetcher over core/safe_http.py, #1104).

The helpers are the ones `test_closet_resolver.py` uses."""

from __future__ import annotations

import json

import httpx2
import pytest

from closet.resolver import Fetcher, resolve
from tests.test_closet_resolver import ROBOTS_OK, Store, shopify


def fetcher_for(store) -> Fetcher:
    client = httpx2.AsyncClient(
        transport=httpx2.MockTransport(store), follow_redirects=False
    )

    async def public(host):
        return ["93.184.216.34"]

    return Fetcher(client=client, resolver=public, throttle=None)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "location", ["https://127.0.0.1/x", "http://shop.test/robots.txt"]
)
async def test_a_robots_file_that_redirects_somewhere_unsafe_is_a_disallow(location):
    store = Store(
        {"/robots.txt": (302, "text/plain", "", {"location": location})},
        robots=None,
    )
    async with fetcher_for(store) as f:
        found = await resolve("https://shop.test/products/t", fetcher=f)
    assert found.product is None
    assert found.code == "robots"
    # Only the first hop of robots.txt was ever requested.
    assert store.asked == ["https://shop.test/robots.txt"]


class Hosts:
    """A mocked pair of hosts: each host's routes, every (host, path) asked."""

    def __init__(self, hosts: dict[str, dict[str, tuple]]):
        self.hosts = hosts
        self.asked: list[tuple[str, str]] = []

    def __call__(self, request: httpx2.Request) -> httpx2.Response:
        self.asked.append((request.url.host, request.url.path))
        route = self.hosts.get(request.url.host, {}).get(request.url.path)
        if route is None:
            return httpx2.Response(404, content=b"not found")
        status, kind, body, *extra = route
        headers = {"content-type": kind, **(extra[0] if extra else {})}
        return httpx2.Response(status, content=body.encode(), headers=headers)


def product_move(www_robots: str) -> Hosts:
    return Hosts(
        {
            "shop.test": {
                "/robots.txt": (200, "text/plain", ROBOTS_OK),
                "/products/t.json": (
                    301,
                    "text/plain",
                    "",
                    {"location": "https://www.shop.test/products/t.json"},
                ),
                "/products/t": (
                    301,
                    "text/plain",
                    "",
                    {"location": "https://www.shop.test/products/t"},
                ),
            },
            "www.shop.test": {
                "/robots.txt": (200, "text/plain", www_robots),
                "/products/t.json": (200, "application/json", json.dumps(shopify())),
                "/products/t": (200, "text/html", "<html></html>"),
            },
        }
    )


@pytest.mark.asyncio
async def test_a_redirect_to_www_is_followed_and_its_robots_are_read():
    hosts = product_move(ROBOTS_OK)
    async with fetcher_for(hosts) as f:
        found = await resolve("https://shop.test/products/t", fetcher=f)
    assert found.product is not None
    assert ("www.shop.test", "/robots.txt") in hosts.asked
    assert hosts.asked.index(("www.shop.test", "/robots.txt")) < hosts.asked.index(
        ("www.shop.test", "/products/t.json")
    )


@pytest.mark.asyncio
async def test_the_robots_of_the_host_a_redirect_lands_on_are_enforced():
    hosts = product_move("User-agent: *\nDisallow: /products/\n")
    async with fetcher_for(hosts) as f:
        found = await resolve("https://shop.test/products/t", fetcher=f)
    assert found.product is None
    assert found.code == "robots"
    assert ("www.shop.test", "/robots.txt") in hosts.asked
    # Neither the JSON nor the page (the fallback) was read from www.
    assert not any(
        host == "www.shop.test" and path != "/robots.txt" for host, path in hosts.asked
    )
