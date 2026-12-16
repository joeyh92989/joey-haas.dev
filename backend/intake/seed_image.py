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

The guard itself (address rule, URL rules, the redirect loop, the capped body
read, and the accepted DNS-rebinding risk) lives in `core/safe_http.py`; this
module keeps the photo policy: the owner's sentences, the status and content
type rules, the caps, the throttle and the deadline.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable

import httpx2

import http_pool
from core import safe_http
from core.safe_http import SafeHttpError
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


# The owner's sentence for each refusal the shared guard can make.
_SENTENCES = {
    "invalid_url": "the photo address is not a valid URL",
    "not_https": "only https photo addresses are fetched",
    "not_plain": "the photo address is not a plain https address",
    "not_public": "the photo address is not on the public internet",
    "unresolved": "the photo's host does not resolve",
    "bad_request": "the photo address is not a valid URL",
    "bad_redirect": "the photo address is not a valid URL",
    "no_location": "the photo address redirects nowhere",
    "too_many_redirects": "the photo address redirects too often",
    "compressed": "the photo came compressed, which is not accepted",
    "too_large": "the photo is too large",
}


def _image_error(error: SafeHttpError) -> ImageFetchError:
    if error.kind == "unreachable":
        # The class name is for the log, never the owner's sentence.
        logger.warning("seed_image fetch failed for %s: %s", error.host, error.cause)
        return ImageFetchError("the photo could not be fetched")
    return ImageFetchError(_SENTENCES.get(error.kind, "the photo could not be fetched"))


async def resolve(host: str) -> list[str]:
    """Every address `host` resolves to."""
    try:
        return await safe_http.resolve_addresses(host)
    except SafeHttpError:
        raise ImageFetchError("the photo's host does not resolve") from None


async def check_url(url: str, resolver: Resolver = resolve) -> httpx2.URL:
    """The parsed URL once its host is known to be an https address on the
    public internet, else ImageFetchError. The host checked is the one the
    client connects to."""
    try:
        return await safe_http.check_https_url(url, resolver)
    except SafeHttpError as error:
        raise _image_error(error) from None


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
    try:
        return await safe_http.fetch(
            url,
            http,
            on_response=_body,
            resolver=resolver,
            throttle=throttle,
            max_redirects=MAX_REDIRECTS,
        )
    except SafeHttpError as error:
        raise _image_error(error) from None


async def _body(response: httpx2.Response, _url: str) -> bytes:
    if response.status_code != 200:
        logger.warning(
            "seed_image: %s answered %s", response.url.host, response.status_code
        )
        raise ImageFetchError("the store did not send the photo")
    safe_http.refuse_compressed(response)
    kind = response.headers.get("content-type", "").split(";")[0].strip().lower()
    if kind not in ALLOWED_TYPES:
        raise ImageFetchError("the address is not a JPEG, PNG or WebP photo")
    data = await safe_http.read_capped(response, MAX_BYTES)
    if not data:
        raise ImageFetchError("the photo is empty")
    return data
