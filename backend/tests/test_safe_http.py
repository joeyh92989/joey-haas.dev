"""The shared SSRF guard (core/safe_http.py, #1104): one test per protection.

These drive `core.safe_http` directly with fake resolvers and `httpx2`'s
MockTransport. The callers' own sentences and codes are pinned in
`test_intake_seed_image.py` and `test_closet_resolver.py`.
"""

from __future__ import annotations

import httpx2
import pytest

import http_pool
from closet_resolver import Fetcher
from core import safe_http
from core.safe_http import (
    SafeHttpError,
    check_https_url,
    fetch,
    is_public_address,
    parse_https_url,
    plain_https,
    read_capped,
    refuse_compressed,
)
from intake import seed_image
from physical_sources.base import HostThrottle

PUBLIC = "93.184.216.34"


async def public(host):
    return [PUBLIC]


def client(handler) -> httpx2.AsyncClient:
    return httpx2.AsyncClient(
        transport=httpx2.MockTransport(handler), follow_redirects=False
    )


async def body_of(response, url):
    return await read_capped(response, 100)


async def kind_of(awaitable) -> str:
    with pytest.raises(SafeHttpError) as caught:
        await awaitable
    return caught.value.kind


# --- the URL rule -----------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url", ["http://a.example.test/x", "ftp://a.example.test/x", "https:///x"]
)
async def test_a_scheme_other_than_https_is_refused(url):
    assert await kind_of(check_https_url(url, public)) == "not_https"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url",
    [
        "https://user:pw@a.example.test/x",
        "https://user@a.example.test/x",
        "https://:@a.example.test/x",
    ],
)
async def test_userinfo_is_refused(url):
    assert await kind_of(check_https_url(url, public)) == "not_plain"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url", ["https://@a.example.test/x", "https://@a.example.test", "https://@[::1]/x"]
)
async def test_empty_userinfo_is_refused_though_the_parser_drops_it(url):
    # #957: httpx2 reads https://@host as no userinfo; the raw authority is read too.
    assert not httpx2.URL("https://@a.example.test/x").userinfo
    assert await kind_of(check_https_url(url, public)) == "not_plain"


@pytest.mark.asyncio
@pytest.mark.parametrize("port", [80, 8443, 444, 65535])
async def test_a_port_other_than_443_is_refused(port):
    url = f"https://a.example.test:{port}/x"
    assert await kind_of(check_https_url(url, public)) == "not_plain"


@pytest.mark.asyncio
async def test_an_explicit_443_is_allowed():
    parsed = await check_https_url("https://a.example.test:443/x", public)
    assert parsed.raw_host == b"a.example.test"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url",
    [
        "https://a.example.test\\@evil.test/",
        "https://a.example.test/a b",
        "https://a.example.test/a\nb",
        "https://a.example.test/a\x00b",
        "https://a.example.test/a\x7fb",
        "https://a.example.test/\ud800",
    ],
)
async def test_backslash_space_and_control_characters_are_refused(url):
    assert await kind_of(check_https_url(url, public)) == "invalid_url"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url", ["https://exa☃mple.test/a", "https://exa\u00adm.test/a"]
)
async def test_a_host_that_is_not_plain_ascii_after_idna_is_refused(url):
    assert await kind_of(check_https_url(url, public)) == "invalid_url"


def test_the_host_rule_reads_the_host_the_client_connects_to():
    # IDNA 2008 form: this is the host that is resolved and connected to.
    assert (
        parse_https_url("https://bücher.example/x").raw_host == b"xn--bcher-kva.example"
    )


def test_plain_https_names_the_rule_broken():
    url = "https://a.example.test:8443/x"
    assert plain_https(url, httpx2.URL(url)) == "plain"
    url = "http://a.example.test/x"
    assert plain_https(url, httpx2.URL(url)) == "scheme"
    url = "https://a.example.test/x"
    assert plain_https(url, httpx2.URL(url)) == ""


# --- the address rule --------------------------------------------------------------


@pytest.mark.parametrize(
    "address",
    [
        "127.0.0.1",  # loopback
        "::1",
        "10.0.0.5",  # private
        "192.168.1.1",
        "172.16.0.1",
        "fd00::1",
        "169.254.169.254",  # link-local, the metadata address
        "fe80::1",
        "224.0.0.1",  # multicast
        "ff02::1",
        "240.0.0.1",  # reserved
        "0.0.0.0",  # unspecified
        "::",
        "64:ff9b::808:808",  # NAT64, whatever it embeds
        "64:ff9b::7f00:1",
        "::ffff:10.0.0.5",  # IPv4-mapped private
        "::ffff:127.0.0.1",
        "::ffff:169.254.169.254",
        "not an address",
    ],
)
def test_a_non_public_address_is_not_public(address):
    assert not is_public_address(address)


@pytest.mark.parametrize("address", [PUBLIC, "8.8.8.8", "2606:4700:4700::1111"])
def test_a_global_address_is_public(address):
    assert is_public_address(address)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "address",
    [
        "127.0.0.1",
        "::1",
        "10.1.2.3",
        "169.254.169.254",
        "fe80::1",
        "224.0.0.1",
        "240.0.0.1",
        "0.0.0.0",
        "64:ff9b::808:808",
        "::ffff:10.0.0.5",
    ],
)
async def test_a_name_resolving_to_a_non_public_address_is_refused(address):
    async def resolver(host):
        return [address]

    kind = await kind_of(check_https_url("https://a.example.test/x", resolver))
    assert kind == "not_public"


@pytest.mark.asyncio
@pytest.mark.parametrize("bad", ["127.0.0.1", "10.0.0.5", "::1", "169.254.169.254"])
async def test_one_bad_address_among_good_ones_refuses_the_host(bad):
    async def resolver(host):
        return [PUBLIC, "2606:4700:4700::1111", bad]

    kind = await kind_of(check_https_url("https://a.example.test/x", resolver))
    assert kind == "not_public"


@pytest.mark.asyncio
async def test_a_name_that_resolves_to_nothing_is_refused():
    async def resolver(host):
        return []

    kind = await kind_of(check_https_url("https://a.example.test/x", resolver))
    assert kind == "not_public"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url",
    [
        "https://127.0.0.1/x",
        "https://[::1]/x",
        "https://169.254.169.254/latest/meta-data",
        "https://10.0.0.5/x",
        "https://[::ffff:10.0.0.5]/x",
        "https://[64:ff9b::808:808]/x",
    ],
)
async def test_ip_literals_are_checked_directly_and_never_resolved(url):
    async def resolver(host):  # pragma: no cover - must not be reached
        raise AssertionError("an IP literal is not resolved")

    assert await kind_of(check_https_url(url, resolver)) == "not_public"


@pytest.mark.asyncio
async def test_the_host_resolved_is_the_one_the_client_connects_to():
    asked = []

    async def resolver(host):
        asked.append(host)
        return [PUBLIC]

    parsed = await check_https_url("https://bücher.example/x", resolver)
    assert asked == ["xn--bcher-kva.example"] == [parsed.raw_host.decode()]


@pytest.mark.asyncio
async def test_a_host_that_cannot_be_idna_encoded_does_not_resolve():
    # The default resolver: the IDNA error is raised before any lookup.
    with pytest.raises(SafeHttpError) as caught:
        await safe_http.resolve_addresses("a..b.com")
    assert caught.value.kind == "unresolved" and caught.value.host == "a..b.com"


@pytest.mark.asyncio
async def test_a_precheck_may_add_a_refusal_before_the_guard_runs():
    def precheck(url):
        raise SafeHttpError("mine")

    assert (
        await kind_of(
            check_https_url("https://a.example.test/", public, precheck=precheck)
        )
        == "mine"
    )


# --- the redirect loop -------------------------------------------------------------


def redirect_to(location):
    return lambda request: httpx2.Response(302, headers={"location": location})


@pytest.mark.asyncio
async def test_a_public_page_is_fetched_and_the_request_goes_to_the_checked_url():
    seen = []

    def handler(request):
        seen.append(str(request.url))
        return httpx2.Response(200, content=b"abc")

    async with client(handler) as http:
        data = await fetch(
            "https://a.example.test/x", http, on_response=body_of, resolver=public
        )
    assert data == b"abc" and seen == ["https://a.example.test/x"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "location",
    [
        "https://127.0.0.1/x",
        "https://169.254.169.254/latest/meta-data",
        "https://[::1]/x",
    ],
)
async def test_a_redirect_to_a_private_ip_literal_is_refused_before_a_request(location):
    seen = []

    def handler(request):
        seen.append(request.url.host)
        return redirect_to(location)(request)

    async with client(handler) as http:
        kind = await kind_of(
            fetch(
                "https://a.example.test/x", http, on_response=body_of, resolver=public
            )
        )
    assert kind == "not_public" and seen == ["a.example.test"]


@pytest.mark.asyncio
async def test_a_redirect_to_a_name_that_resolves_private_is_refused_per_hop():
    async def resolver(host):
        return ["10.0.0.5"] if host == "inner.example.test" else [PUBLIC]

    seen = []

    def handler(request):
        seen.append(request.url.host)
        return redirect_to("https://inner.example.test/x")(request)

    async with client(handler) as http:
        kind = await kind_of(
            fetch(
                "https://a.example.test/x", http, on_response=body_of, resolver=resolver
            )
        )
    assert kind == "not_public" and seen == ["a.example.test"]


@pytest.mark.asyncio
async def test_a_redirect_to_http_is_refused():
    async with client(redirect_to("http://b.example.test/x")) as http:
        kind = await kind_of(
            fetch(
                "https://a.example.test/x", http, on_response=body_of, resolver=public
            )
        )
    assert kind == "not_https"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "location", ["https://user:pw@b.example.test/x", "https://b.example.test:8443/x"]
)
async def test_a_redirect_to_userinfo_or_another_port_is_refused(location):
    async with client(redirect_to(location)) as http:
        kind = await kind_of(
            fetch(
                "https://a.example.test/x", http, on_response=body_of, resolver=public
            )
        )
    assert kind == "not_plain"


@pytest.mark.asyncio
@pytest.mark.parametrize("location", ["https://[bad", "https://b.example.test/a\x00b"])
async def test_a_malformed_redirect_target_is_a_safe_http_error_not_a_crash(location):
    async with client(redirect_to(location)) as http:
        with pytest.raises(SafeHttpError):
            await fetch(
                "https://a.example.test/x", http, on_response=body_of, resolver=public
            )


@pytest.mark.asyncio
async def test_a_redirect_whose_location_cannot_be_joined_is_bad_redirect(monkeypatch):
    def boom(base, location):
        raise ValueError("no")

    monkeypatch.setattr(safe_http, "urljoin", boom)
    async with client(redirect_to("/y")) as http:
        kind = await kind_of(
            fetch(
                "https://a.example.test/x", http, on_response=body_of, resolver=public
            )
        )
    assert kind == "bad_redirect"


@pytest.mark.asyncio
async def test_a_redirect_with_an_empty_location_goes_nowhere():
    async with client(redirect_to("")) as http:
        kind = await kind_of(
            fetch(
                "https://a.example.test/x", http, on_response=body_of, resolver=public
            )
        )
    assert kind == "no_location"


@pytest.mark.asyncio
async def test_the_redirect_limit_is_enforced():
    hops = []

    def handler(request):
        hops.append(str(request.url))
        return httpx2.Response(302, headers={"location": f"/{len(hops)}"})

    async with client(handler) as http:
        kind = await kind_of(
            fetch(
                "https://a.example.test/x",
                http,
                on_response=body_of,
                resolver=public,
                max_redirects=2,
            )
        )
    assert kind == "too_many_redirects" and len(hops) == 3


@pytest.mark.asyncio
async def test_a_redirect_policy_that_refuses_stops_the_fetch():
    seen = []

    def handler(request):
        seen.append(request.url.host)
        return redirect_to("https://b.example.test/x")(request)

    def policy(current, following):
        assert (current, following) == (
            "https://a.example.test/x",
            "https://b.example.test/x",
        )
        raise SafeHttpError("redirect_refused", host="b.example.test")

    async with client(handler) as http:
        kind = await kind_of(
            fetch(
                "https://a.example.test/x",
                http,
                on_response=body_of,
                resolver=public,
                redirect_policy=policy,
            )
        )
    assert kind == "redirect_refused" and seen == ["a.example.test"]


@pytest.mark.asyncio
async def test_a_redirect_policy_that_allows_lets_the_hop_through():
    def handler(request):
        if request.url.host == "a.example.test":
            return redirect_to("https://b.example.test/x")(request)
        return httpx2.Response(200, content=b"there")

    async with client(handler) as http:
        data = await fetch(
            "https://a.example.test/x",
            http,
            on_response=body_of,
            resolver=public,
            redirect_policy=lambda current, following: None,
        )
    assert data == b"there"


@pytest.mark.asyncio
async def test_every_hop_is_checked_then_throttled_before_its_request():
    events = []

    class Throttle(HostThrottle):
        async def wait(self, host):
            events.append(("wait", host))

    async def before(url, host):
        events.append(("before", host))

    async def resolver(host):
        events.append(("resolve", host))
        return [PUBLIC]

    def handler(request):
        events.append(("request", request.url.host))
        if request.url.host == "a.example.test":
            return redirect_to("https://b.example.test/x")(request)
        return httpx2.Response(200, content=b"ok")

    async with client(handler) as http:
        await fetch(
            "https://a.example.test/x",
            http,
            on_response=body_of,
            resolver=resolver,
            throttle=Throttle(per_second=1000),
            before_request=before,
        )
    assert events == [
        ("resolve", "a.example.test"),
        ("before", "a.example.test"),
        ("wait", "a.example.test"),
        ("request", "a.example.test"),
        ("resolve", "b.example.test"),
        ("before", "b.example.test"),
        ("wait", "b.example.test"),
        ("request", "b.example.test"),
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize("join_from, joined", [("parsed", "b"), ("typed", "b")])
async def test_a_relative_location_is_joined_to_the_current_url(join_from, joined):
    seen = []

    def handler(request):
        seen.append(str(request.url))
        if request.url.path == "/dir/a":
            return redirect_to("b")(request)
        return httpx2.Response(200, content=b"ok")

    async with client(handler) as http:
        await fetch(
            "https://a.example.test/dir/a",
            http,
            on_response=body_of,
            resolver=public,
            join_from=join_from,
        )
    assert seen[-1] == "https://a.example.test/dir/b"


@pytest.mark.asyncio
async def test_a_transport_error_is_unreachable_with_the_class_name_and_no_url():
    def boom(request):
        raise httpx2.ConnectError("down")

    async with client(boom) as http:
        with pytest.raises(SafeHttpError) as caught:
            await fetch(
                "https://a.example.test/secret?token=1",
                http,
                on_response=body_of,
                resolver=public,
            )
    error = caught.value
    assert (error.kind, error.host, error.cause) == (
        "unreachable",
        "a.example.test",
        "ConnectError",
    )
    assert "secret" not in str(error) and "token" not in str(error)


# --- the body ---------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize("encoding", ["gzip", "br", "deflate", "compress"])
async def test_a_compressed_body_is_refused(encoding):
    def handler(request):
        return httpx2.Response(
            200, content=b"x", headers={"content-encoding": encoding}
        )

    async with client(handler) as http:
        kind = await kind_of(
            fetch(
                "https://a.example.test/x", http, on_response=body_of, resolver=public
            )
        )
    assert kind == "compressed"


@pytest.mark.asyncio
@pytest.mark.parametrize("encoding", ["identity", "", " Identity "])
async def test_an_identity_body_is_read(encoding):
    def handler(request):
        return httpx2.Response(
            200, content=b"x", headers={"content-encoding": encoding}
        )

    async with client(handler) as http:
        data = await fetch(
            "https://a.example.test/x", http, on_response=body_of, resolver=public
        )
    assert data == b"x"


@pytest.mark.asyncio
async def test_refuse_compressed_alone_refuses_a_compressed_response():
    with pytest.raises(SafeHttpError):
        refuse_compressed(httpx2.Response(200, headers={"content-encoding": "gzip"}))
    refuse_compressed(httpx2.Response(200))


@pytest.mark.asyncio
async def test_a_declared_length_over_the_cap_is_refused_before_reading():
    read = []

    class Spy(httpx2.AsyncByteStream):
        async def __aiter__(self):
            read.append(1)
            yield b"x"

    def handler(request):
        return httpx2.Response(200, headers={"content-length": "101"}, stream=Spy())

    async with client(handler) as http:
        kind = await kind_of(
            fetch(
                "https://a.example.test/x", http, on_response=body_of, resolver=public
            )
        )
    assert kind == "too_large" and read == []


@pytest.mark.asyncio
async def test_a_streamed_body_over_the_cap_is_refused_with_no_declared_length():
    class Endless(httpx2.AsyncByteStream):
        async def __aiter__(self):
            for _ in range(1000):
                yield b"x" * 10

    def handler(request):
        return httpx2.Response(200, stream=Endless())  # no content-length

    async with client(handler) as http:
        kind = await kind_of(
            fetch(
                "https://a.example.test/x", http, on_response=body_of, resolver=public
            )
        )
    assert kind == "too_large"


@pytest.mark.asyncio
async def test_a_body_exactly_at_the_cap_is_read():
    async with client(lambda r: httpx2.Response(200, content=b"x" * 100)) as http:
        data = await fetch(
            "https://a.example.test/x", http, on_response=body_of, resolver=public
        )
    assert len(data) == 100


# --- the shipped clients ----------------------------------------------------------


def test_the_seed_image_client_never_follows_redirects_and_asks_for_identity():
    spec = http_pool._specs["seed_image"]
    assert spec["follow_redirects"] is False
    assert spec["headers"]["Accept-Encoding"] == "identity"
    assert seed_image.MAX_REDIRECTS >= 0


@pytest.mark.asyncio
async def test_the_closet_fetcher_client_never_follows_redirects_and_asks_identity():
    async with Fetcher() as fetcher:
        assert fetcher.client is not None
        assert fetcher.client.follow_redirects is False
        assert fetcher.client.headers["accept-encoding"] == "identity"
