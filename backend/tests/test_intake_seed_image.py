"""Fetching a seed row's photo (intake/seed_image.py, #396): the SSRF rules."""

from __future__ import annotations

import httpx2
import pytest

from core.safe_http import is_public_address
from intake import seed_image
from intake.seed_image import (
    MAX_BYTES,
    ImageFetchError,
    check_url,
    fetch_image,
)


async def public(host):
    return ["93.184.216.34"]


def client(handler) -> httpx2.AsyncClient:
    return httpx2.AsyncClient(
        transport=httpx2.MockTransport(handler), follow_redirects=False
    )


def ok(body=b"imagebytes", kind="image/jpeg"):
    return lambda request: httpx2.Response(
        200, content=body, headers={"content-type": kind}
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url",
    [
        "http://img.example.test/a.jpg",
        "ftp://img.example.test/a.jpg",
        "https://user:pw@img.example.test/a.jpg",
        "https://:@img.example.test/a.jpg",
        "https://@img.example.test/a.jpg",
        "https://img.example.test:8443/a.jpg",
        "https:///a.jpg",
        "not a url",
        "https://127.0.0.1/a.jpg",
        "https://[::1]/a.jpg",
        "https://169.254.169.254/latest/meta-data",
        "https://10.0.0.5/a.jpg",
        "https://192.168.1.1/a.jpg",
    ],
)
async def test_unsafe_addresses_are_refused_before_any_request(url):
    with pytest.raises(ImageFetchError):
        await check_url(url, public)


@pytest.mark.asyncio
@pytest.mark.parametrize("address", ["127.0.0.1", "10.1.2.3", "169.254.169.254", "::1"])
async def test_a_host_that_resolves_to_a_private_address_is_refused(address):
    async def resolver(host):
        return ["93.184.216.34", address]  # one bad address is enough

    with pytest.raises(ImageFetchError, match="public"):
        await check_url("https://img.example.test/a.jpg", resolver)


@pytest.mark.asyncio
async def test_a_public_https_photo_is_fetched():
    async with client(ok(b"abc")) as http:
        data = await fetch_image(
            "https://img.example.test/a.jpg",
            client=http,
            resolver=public,
            throttle=None,
        )
    assert data == b"abc"


@pytest.mark.asyncio
async def test_only_image_types_are_taken():
    async with client(ok(b"<html>", "text/html")) as http:
        with pytest.raises(ImageFetchError, match="JPEG"):
            await fetch_image(
                "https://img.example.test/a",
                client=http,
                resolver=public,
                throttle=None,
            )


@pytest.mark.asyncio
async def test_a_failing_status_is_worded():
    async with client(lambda r: httpx2.Response(404)) as http:
        with pytest.raises(ImageFetchError, match="did not send the photo"):
            await fetch_image(
                "https://img.example.test/a",
                client=http,
                resolver=public,
                throttle=None,
            )


@pytest.mark.asyncio
async def test_a_photo_over_the_cap_is_refused_while_reading():
    big = b"x" * (MAX_BYTES + 1)
    async with client(ok(big)) as http:
        with pytest.raises(ImageFetchError, match="too large"):
            await fetch_image(
                "https://img.example.test/a",
                client=http,
                resolver=public,
                throttle=None,
            )


@pytest.mark.asyncio
async def test_an_https_redirect_is_followed_and_checked_again():
    def handler(request):
        if request.url.path == "/a":
            return httpx2.Response(302, headers={"location": "/b.jpg"})
        return ok(b"final")(request)

    async with client(handler) as http:
        data = await fetch_image(
            "https://img.example.test/a", client=http, resolver=public, throttle=None
        )
    assert data == b"final"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "target",
    [
        "http://img.example.test/b.jpg",
        "https://169.254.169.254/x",
        "https://localhost2/x",
    ],
)
async def test_a_redirect_off_https_or_to_a_private_host_is_refused(target):
    calls = []

    def handler(request):
        calls.append(str(request.url))
        return httpx2.Response(302, headers={"location": target})

    async def resolver(host):
        return ["127.0.0.1"] if host == "localhost2" else ["93.184.216.34"]

    async with client(handler) as http:
        with pytest.raises(ImageFetchError):
            await fetch_image(
                "https://img.example.test/a",
                client=http,
                resolver=resolver,
                throttle=None,
            )
    assert calls == ["https://img.example.test/a"]  # the second hop never left


@pytest.mark.asyncio
async def test_redirect_loops_stop():
    async with client(
        lambda r: httpx2.Response(
            302, headers={"location": "https://img.example.test/a"}
        )
    ) as http:
        with pytest.raises(ImageFetchError, match="redirects too often"):
            await fetch_image(
                "https://img.example.test/a",
                client=http,
                resolver=public,
                throttle=None,
            )


@pytest.mark.asyncio
async def test_a_transport_failure_is_worded_without_the_url():
    def handler(request):
        raise httpx2.ConnectTimeout("slow", request=request)

    async with client(handler) as http:
        with pytest.raises(ImageFetchError) as caught:
            await fetch_image(
                "https://img.example.test/a?key=SECRET",
                client=http,
                resolver=public,
                throttle=None,
            )
    assert "SECRET" not in str(caught.value)


@pytest.mark.asyncio
async def test_a_compressed_answer_is_refused():
    def handler(request):
        return httpx2.Response(
            200,
            content=b"x",
            headers={"content-type": "image/jpeg", "content-encoding": "gzip"},
        )

    async with client(handler) as http:
        with pytest.raises(ImageFetchError, match="compressed"):
            await fetch_image(
                "https://img.example.test/a",
                client=http,
                resolver=public,
                throttle=None,
            )


@pytest.mark.asyncio
async def test_the_default_client_asks_for_no_compression(monkeypatch):
    seen = {}

    def handler(request):
        seen.update(request.headers)
        return ok(b"abc")(request)

    real = httpx2.AsyncClient
    monkeypatch.setattr(
        seed_image.httpx2,
        "AsyncClient",
        lambda **kw: real(transport=httpx2.MockTransport(handler), **kw),
    )
    await fetch_image("https://img.example.test/a", resolver=public, throttle=None)
    assert seen["accept-encoding"] == "identity"


@pytest.mark.asyncio
async def test_a_photo_that_trickles_in_is_given_up_on(monkeypatch):
    import asyncio

    async def handler(request):
        await asyncio.sleep(5)
        return ok(b"late")(request)

    monkeypatch.setattr(seed_image, "DEADLINE_SECONDS", 0.05)
    async with client(handler) as http:
        with pytest.raises(ImageFetchError, match="too long"):
            await fetch_image(
                "https://img.example.test/a",
                client=http,
                resolver=public,
                throttle=None,
            )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url",
    [
        "https://img.example.test/a\nb",
        "https://exa☃mple.test/a",
        "https://img.example.test/\ud800",
    ],
)
async def test_a_malformed_image_address_is_an_image_error_not_a_crash(url):
    async with client(ok()) as http:
        with pytest.raises(ImageFetchError):
            await fetch_image(url, client=http, resolver=public, throttle=None)


@pytest.mark.asyncio
async def test_a_malformed_redirect_location_is_an_image_error_not_a_crash():
    async with client(
        lambda r: httpx2.Response(302, headers={"location": "https://[bad"})
    ) as http:
        with pytest.raises(ImageFetchError):
            await fetch_image(
                "https://img.example.test/a",
                client=http,
                resolver=public,
                throttle=None,
            )


@pytest.mark.asyncio
async def test_a_host_that_cannot_be_idna_encoded_does_not_resolve():
    # The default resolver: the IDNA error is raised before any lookup.
    with pytest.raises(ImageFetchError, match="does not resolve"):
        await seed_image.check_url("https://a..b.com/x.jpg")


# --- review fix round: one parser for the guard and the client ----------------


class Recorder:
    """A resolver that records the host it was asked about."""

    def __init__(self, addresses=("93.184.216.34",)):
        self.asked: list[str] = []
        self.addresses = list(addresses)

    async def __call__(self, host):
        self.asked.append(host)
        return self.addresses


@pytest.mark.asyncio
async def test_the_host_resolved_is_the_idna_2008_host_the_client_connects_to():
    recorder = Recorder()
    parsed = await check_url("https://straße.example/x.jpg", recorder)
    # CPython's own codec would have said "strasse.example" (IDNA 2003).
    assert recorder.asked == ["xn--strae-oqa.example"]
    assert parsed.raw_host == b"xn--strae-oqa.example"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url",
    [
        "https://a.example\\@b.example/x.jpg",
        "https://img.example.test\\.evil.test/x.jpg",
        "https://img.example.test/a\x01b",
        "https://img.example.test/a\x7fb",
        "https://img.example.test/a\tb",
        "https://[bad/x.jpg",
    ],
)
async def test_backslash_and_control_characters_are_refused_before_dns(url):
    recorder = Recorder()
    with pytest.raises(ImageFetchError, match="not a valid URL"):
        await check_url(url, recorder)
    assert recorder.asked == []


@pytest.mark.asyncio
async def test_the_client_is_handed_the_parsed_url_not_the_raw_string():
    seen = []

    def handler(request):
        seen.append(str(request.url))
        return ok(b"abc")(request)

    targets: list = []

    class Spy(httpx2.AsyncClient):
        def stream(self, method, url, **kw):
            targets.append(url)
            return super().stream(method, url, **kw)

    async with Spy(
        transport=httpx2.MockTransport(handler), follow_redirects=False
    ) as http:
        await fetch_image(
            "https://straße.example/a.jpg",
            client=http,
            resolver=public,
            throttle=None,
        )
    assert [type(t) for t in targets] == [httpx2.URL]
    assert seen == ["https://xn--strae-oqa.example/a.jpg"]


@pytest.mark.asyncio
async def test_an_explicit_443_is_allowed():
    recorder = Recorder()
    await check_url("https://img.example.test:443/a.jpg", recorder)
    assert recorder.asked == ["img.example.test"]


@pytest.mark.parametrize(
    "address",
    ["224.0.0.1", "ff02::1", "0.0.0.0", "::", "240.0.0.1", "::ffff:224.0.0.1"],
)
def test_multicast_reserved_and_unspecified_addresses_are_not_public(address):
    assert not is_public_address(address)


@pytest.mark.asyncio
async def test_a_transport_failure_is_generic_and_the_class_name_is_logged(caplog):
    def boom(request):
        raise httpx2.ConnectError("down")

    async with client(boom) as http:
        with (
            caplog.at_level("WARNING", logger="intake.seed_image"),
            pytest.raises(ImageFetchError) as caught,
        ):
            await fetch_image(
                "https://img.example.test/secret/path?token=1",
                client=http,
                resolver=public,
                throttle=None,
            )
    assert str(caught.value) == "the photo could not be fetched"
    assert "ConnectError" in caplog.text
    assert "img.example.test" in caplog.text
    assert "secret" not in caplog.text and "token" not in caplog.text


@pytest.mark.asyncio
async def test_a_status_is_logged_not_echoed(caplog):
    async with client(lambda r: httpx2.Response(503)) as http:
        with (
            caplog.at_level("WARNING", logger="intake.seed_image"),
            pytest.raises(ImageFetchError) as caught,
        ):
            await fetch_image(
                "https://img.example.test/a",
                client=http,
                resolver=public,
                throttle=None,
            )
    assert str(caught.value) == "the store did not send the photo"
    assert "503" in caplog.text
