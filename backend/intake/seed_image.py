"""Fetching a seed row's product photo, once, safely (issue #396, D5).

The address is never trusted: it comes from the owner's uploaded file and,
for the closet fit check, from a third-party store's page. Only https, only
a public address (every address the host resolves to must be global:
loopback, private, link-local, multicast, reserved and metadata addresses
are refused), redirects followed by hand and each hop checked again, a short
timeout, only image content types, and a byte cap enforced while reading.
Requests to one host are spaced (`HostThrottle`).

The URL is parsed once, with the HTTP client's own parser, and the guard
resolves the exact host that parser hands the client (`raw_host`, IDNA 2008
form), so the check and the connection cannot name different hosts. Messages
returned to the owner are generic: no exception class names and no remote
status codes (those are logged, with the host only).

A residual risk is accepted and noted: the check resolves the host and
the HTTP client resolves it again to connect, so a host that answers
differently the second time (DNS rebinding) could slip past. The endpoints
are owner-only and the response is only ever decoded as an image, never
returned as it came. Pinning the connection to the checked address was
considered and rejected: it needs a custom transport that keeps TLS SNI and
the Host header, which is disproportionate for that exposure.
"""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import re
import socket
from collections.abc import Awaitable, Callable
from urllib.parse import urljoin

import httpx2

import http_pool
from physical_sources.base import HostThrottle
from physical_sources.limits import USER_AGENT

logger = logging.getLogger(__name__)

MAX_BYTES = 6 * 1024 * 1024
MAX_REDIRECTS = 3
# The whole fetch, redirects and body included.
DEADLINE_SECONDS = 20.0
TIMEOUT = httpx2.Timeout(8.0, connect=4.0)
http_pool.register(
    "seed_image",
    timeout=TIMEOUT,
    follow_redirects=False,
    headers={
        "User-Agent": USER_AGENT,
        "Accept": "image/*",
        # The byte cap counts what is read; compression could hide a bomb.
        "Accept-Encoding": "identity",
    },
)
ALLOWED_TYPES = frozenset({"image/jpeg", "image/png", "image/webp"})

Resolver = Callable[[str], Awaitable[list[str]]]

# Shared across calls: the spacing is per host, for the process.
_THROTTLE = HostThrottle(per_second=3)


class ImageFetchError(Exception):
    """The photo could not be fetched; the message is the owner's sentence."""


async def resolve(host: str) -> list[str]:
    """Every address `host` resolves to."""
    loop = asyncio.get_running_loop()
    try:
        infos = await loop.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError):  # UnicodeError: a host IDNA cannot encode
        raise ImageFetchError("the photo's host does not resolve") from None
    return sorted({str(info[4][0]) for info in infos})


# NAT64 (RFC 6052) embeds an IPv4 address; some resolvers hand it out for
# internal hosts, so it is refused whatever it embeds.
_NAT64 = ipaddress.ip_network("64:ff9b::/96")


def _public(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address.split("%")[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address):
        if ip in _NAT64:
            return False
        if ip.ipv4_mapped is not None and not _globally_routable(ip.ipv4_mapped):
            return False
    return _globally_routable(ip)


def _globally_routable(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    """Global, and none of the special ranges `is_global` lets through
    (multicast, reserved, unspecified)."""
    return ip.is_global and not (
        ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
        or ip.is_private
        or ip.is_loopback
        or ip.is_link_local
    )


_HOST_CHARS = re.compile(r"[A-Za-z0-9._:-]+")


def parse_https_url(url: str) -> httpx2.URL:
    """The URL as the HTTP client will read it, or ValueError. Backslashes,
    spaces and control characters are refused before parsing, and the host the
    client would connect to must be plain ASCII (IDNA already applied)."""
    if any(c == "\\" or ord(c) < 0x21 or ord(c) == 0x7F for c in url):
        raise ValueError("characters a URL cannot hold")
    try:
        parsed = httpx2.URL(url)
        host = parsed.raw_host.decode("ascii")
    except (httpx2.InvalidURL, ValueError):  # UnicodeError is a ValueError
        raise ValueError("not a valid URL") from None
    if host and not _HOST_CHARS.fullmatch(host):
        raise ValueError("not a valid host")
    return parsed


def plain_https(url: str, parsed: httpx2.URL) -> str:
    """Which rule `parsed` (the parse of `url`) breaks: "scheme" (not https,
    or no host), "plain" (userinfo, even an empty one the parser drops, as in
    "https://@host", or a port other than 443), or "" when it is fine."""
    if parsed.scheme != "https" or not parsed.raw_host:
        return "scheme"
    authority = url.partition("//")[2]
    for end in "/?#":
        authority = authority.partition(end)[0]
    if parsed.userinfo or "@" in authority or parsed.port not in (None, 443):
        return "plain"
    return ""


async def check_url(url: str, resolver: Resolver = resolve) -> httpx2.URL:
    """The parsed URL once its host is known to be an https address on the
    public internet, else ImageFetchError. The host checked is the one the
    client connects to."""
    try:
        parsed = parse_https_url(url)
    except ValueError:
        raise ImageFetchError("the photo address is not a valid URL") from None
    rule = plain_https(url, parsed)
    if rule == "scheme":
        raise ImageFetchError("only https photo addresses are fetched")
    if rule:
        raise ImageFetchError("the photo address is not a plain https address")
    host = parsed.raw_host.decode("ascii")
    try:
        addresses = [str(ipaddress.ip_address(host))]
    except ValueError:
        addresses = await resolver(host)
    if not addresses or not all(_public(address) for address in addresses):
        raise ImageFetchError("the photo address is not on the public internet")
    return parsed


async def fetch_image(
    url: str,
    *,
    client: httpx2.AsyncClient | None = None,
    resolver: Resolver = resolve,
    throttle: HostThrottle | None = _THROTTLE,
) -> bytes:
    """The photo's bytes, or ImageFetchError. `client` and `resolver` are
    for tests; the default client follows no redirects itself."""
    try:
        async with asyncio.timeout(DEADLINE_SECONDS):
            return await _fetch(url, client, resolver, throttle)
    except TimeoutError:
        raise ImageFetchError("the photo took too long to fetch") from None


async def _fetch(url, client, resolver, throttle) -> bytes:
    if client is not None:
        return await _fetch_with(client, url, resolver, throttle)
    async with http_pool.client_for("seed_image") as http:
        return await _fetch_with(http, url, resolver, throttle)


async def _fetch_with(http, url, resolver, throttle) -> bytes:
    for _ in range(MAX_REDIRECTS + 1):
        parsed = await check_url(url, resolver)
        host = parsed.raw_host.decode("ascii")
        if throttle is not None:
            await throttle.wait(host)
        try:
            async with http.stream("GET", parsed) as response:
                if response.is_redirect:
                    location = response.headers.get("location")
                    if not location:
                        raise ImageFetchError("the photo address redirects nowhere")
                    url = urljoin(str(parsed), location)
                    continue
                return await _body(response)
        except httpx2.HTTPError as error:
            # The class name is for the log, never the owner's sentence.
            logger.warning(
                "seed_image fetch failed for %s: %s", host, type(error).__name__
            )
            raise ImageFetchError("the photo could not be fetched") from None
        except (httpx2.InvalidURL, ValueError):
            # A malformed address or redirect target (`urljoin`, the client's
            # URL parser, a lone surrogate): the owner's sentence, not a 500.
            raise ImageFetchError("the photo address is not a valid URL") from None
    raise ImageFetchError("the photo address redirects too often")


async def _body(response: httpx2.Response) -> bytes:
    if response.status_code != 200:
        logger.warning(
            "seed_image: %s answered %s", response.url.host, response.status_code
        )
        raise ImageFetchError("the store did not send the photo")
    encoding = response.headers.get("content-encoding", "identity").strip().lower()
    if encoding not in ("", "identity"):
        raise ImageFetchError("the photo came compressed, which is not accepted")
    kind = response.headers.get("content-type", "").split(";")[0].strip().lower()
    if kind not in ALLOWED_TYPES:
        raise ImageFetchError("the address is not a JPEG, PNG or WebP photo")
    declared = response.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_BYTES:
        raise ImageFetchError("the photo is too large")
    data = bytearray()
    async for chunk in response.aiter_bytes():
        data.extend(chunk)
        if len(data) > MAX_BYTES:
            raise ImageFetchError("the photo is too large")
    if not data:
        raise ImageFetchError("the photo is empty")
    return bytes(data)
