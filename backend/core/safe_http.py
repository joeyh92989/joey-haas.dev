"""The one SSRF guard for server-side fetches of owner- and store-supplied URLs.

Two callers fetch addresses nobody here controls: `intake/seed_image.py` (a
garment's photo, also the fit-check and product photos) and `closet_resolver.py`
(a pasted product page). Both used to carry their own copy of the guard; two
loops drifting apart is how an SSRF hole appears, so it lives here once and each
caller keeps only its policy (its error sentences, status handling, byte cap,
deadline, throttle and what a redirect may reach).

What is enforced, for every request and every redirect hop:

- **One parse.** The URL is parsed once, by the HTTP client's own parser, and the
  guard resolves the exact host that parser hands the client (`raw_host`, IDNA
  2008 form), so the check and the connection cannot name different hosts.
  Backslashes, spaces and control characters are refused before parsing, and the
  host must be plain ASCII afterwards (`parse_https_url`).
- **Plain https only** (`plain_https`): scheme https, a host, no userinfo (the
  empty `https://@host` included: the parser drops it, so the raw authority is
  read too, #957) and no port but 443.
- **One address rule** (`is_public_address`): every address the host resolves to
  must be globally routable. Loopback, private, link-local (the metadata
  address), multicast, reserved and unspecified are refused, also inside an
  IPv4-mapped IPv6 address; NAT64 is refused whatever it embeds. One bad address
  among good ones refuses the host. IP literals are checked directly.
- **Redirects by hand.** The client never follows one itself. Each hop is
  re-validated from scratch, the per-host throttle is waited for each hop, there
  are at most `max_redirects` hops, an empty or malformed `Location` is refused,
  and a per-caller `redirect_policy` can refuse a hop the guard would allow.
- **A capped, uncompressed body** (`read_capped`): `Content-Encoding` other than
  identity is refused, a declared `Content-Length` over the cap is refused, and
  the cap is enforced again on the bytes actually streamed.

Failures are `SafeHttpError(kind)`; the callers map `kind` to their own owner
sentences and codes. This module never logs and never puts a URL, path or query
in an exception: a caller logs the host and `cause` (an exception class name).

A residual risk is accepted and noted: the check resolves the host and the HTTP
client resolves it again to connect, so a host that answers differently the
second time (DNS rebinding) could slip past. The endpoints are owner-only and the
response is only ever decoded as an image or parsed as page text, never returned
as it came. Pinning the connection to the checked address was considered and
rejected: it needs a custom transport that keeps TLS SNI and the Host header,
which is disproportionate for that exposure.
"""

from __future__ import annotations

import asyncio
import ipaddress
import re
import socket
from collections.abc import Awaitable, Callable, Mapping
from typing import Literal, Protocol, TypeVar
from urllib.parse import urljoin

import httpx2

T = TypeVar("T")


class Throttle(Protocol):
    """The one method `fetch` calls on a per-host throttle (a caller passes its
    own, e.g. `physical_sources.base.HostThrottle`; core imports no domain)."""

    async def wait(self, host: str) -> None: ...


Resolver = Callable[[str], Awaitable[list[str]]]


class SafeHttpError(Exception):
    """A fetch the guard refused or could not complete.

    `kind` is one of: `invalid_url`, `not_https`, `not_plain`, `not_public`,
    `unresolved`, `unreachable`, `bad_request`, `no_location`, `bad_redirect`,
    `redirect_refused`, `too_many_redirects`, `compressed`, `too_large`; a
    caller's `precheck` and `redirect_policy` may add their own. `host` is the
    host concerned (ASCII form), `shown_host` the client's display form of it,
    `cause` the class name of the exception behind it, and `original` that
    exception itself (for a caller that must let it propagate). The message is
    the kind only: no URL, path or query is ever carried.
    """

    def __init__(
        self,
        kind: str,
        *,
        host: str | None = None,
        shown_host: str | None = None,
        cause: str | None = None,
        original: BaseException | None = None,
    ) -> None:
        super().__init__(kind)
        self.kind = kind
        self.host = host
        self.shown_host = shown_host
        self.cause = cause
        self.original = original


# --- the address rule -----------------------------------------------------------

# NAT64 (RFC 6052) embeds an IPv4 address; some resolvers hand it out for
# internal hosts, so it is refused whatever it embeds.
_NAT64 = ipaddress.ip_network("64:ff9b::/96")


def is_public_address(address: str) -> bool:
    """Whether `address` is globally routable (and no special range)."""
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


# --- the URL rule ---------------------------------------------------------------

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


async def resolve_addresses(host: str) -> list[str]:
    """Every address `host` resolves to, or SafeHttpError("unresolved")."""
    loop = asyncio.get_running_loop()
    try:
        infos = await loop.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError):  # UnicodeError: a host IDNA cannot encode
        raise SafeHttpError("unresolved", host=host) from None
    return sorted({str(info[4][0]) for info in infos})


async def check_https_url(
    url: str,
    resolver: Resolver = resolve_addresses,
    *,
    precheck: Callable[[str], None] | None = None,
) -> httpx2.URL:
    """The parsed URL once its host is known to be an https address on the
    public internet, else SafeHttpError. The host checked is the one the client
    connects to. `precheck(url)` runs first and may only add refusals (a caller
    that wants its own wording for a refusal the rules below also make)."""
    if precheck is not None:
        precheck(url)
    try:
        parsed = parse_https_url(url)
    except ValueError:
        raise SafeHttpError("invalid_url") from None
    rule = plain_https(url, parsed)
    if rule == "scheme":
        raise SafeHttpError("not_https")
    if rule:
        raise SafeHttpError("not_plain")
    host = parsed.raw_host.decode("ascii")
    try:
        addresses = [str(ipaddress.ip_address(host))]
    except ValueError:
        addresses = await resolver(host)
    if not addresses or not all(is_public_address(address) for address in addresses):
        raise SafeHttpError("not_public", host=host)
    return parsed


# --- the body -------------------------------------------------------------------


def _shown_host(parsed: httpx2.URL, ascii_host: str) -> str:
    """The client's display form of the host, else the ASCII host: `.host` runs
    IDNA decoding and raises for hosts such as `_a.xn--bcher-kva.example`, which
    `parse_https_url` accepts."""
    try:
        return parsed.host
    except (ValueError, UnicodeError):
        return ascii_host


def refuse_compressed(response: httpx2.Response) -> None:
    """SafeHttpError("compressed") for a Content-Encoding other than identity:
    the byte cap counts what is read, and compression could hide a bomb."""
    encoding = response.headers.get("content-encoding", "identity").strip().lower()
    if encoding not in ("", "identity"):
        raise SafeHttpError("compressed")


async def read_capped(response: httpx2.Response, max_bytes: int) -> bytes:
    """The body, uncompressed and at most `max_bytes`, else SafeHttpError:
    "compressed", or "too_large" for a declared length over the cap and again for
    a streamed body that outgrows it (a server can omit or lie about the length)."""
    refuse_compressed(response)
    declared = response.headers.get("content-length")
    if (
        declared
        and declared.isascii()
        and declared.isdigit()
        and int(declared) > max_bytes
    ):
        raise SafeHttpError("too_large")
    data = bytearray()
    async for chunk in response.aiter_bytes():
        data.extend(chunk)
        if len(data) > max_bytes:
            raise SafeHttpError("too_large")
    return bytes(data)


# --- the request loop -----------------------------------------------------------


async def fetch(
    url: str,
    client: httpx2.AsyncClient,
    *,
    on_response: Callable[[httpx2.Response, str], Awaitable[T]],
    resolver: Resolver = resolve_addresses,
    throttle: Throttle | None = None,
    max_redirects: int = 3,
    headers: Mapping[str, str] | None = None,
    join_from: Literal["parsed", "typed"] = "parsed",
    precheck: Callable[[str], None] | None = None,
    before_request: Callable[[str, str], Awaitable[None]] | None = None,
    redirect_policy: Callable[[str, str], None] | None = None,
) -> T:
    """GET `url`, following up to `max_redirects` redirects by hand, and return
    `on_response(response, url)` for the first non-redirect response (called
    with the response still open; read the body there, with `read_capped`).

    Every hop (the first included) is re-validated by `check_https_url`, then
    `before_request(url, host)` runs (a caller's robots check), then the throttle
    waits for the host, then the request goes out. `client` must not follow
    redirects itself (a client that does is refused with ValueError, a programming
    error). A redirect's `Location` is joined against the parsed URL
    (`join_from="parsed"`) or against the URL as typed (`"typed"`), then
    `redirect_policy(current_url, next_url)` may refuse it by raising.

    Raises SafeHttpError: the guard's kinds from `check_https_url`, plus
    `unreachable` (an httpx2.HTTPError; `cause` is its class name; no `original`,
    since client errors carry request URLs), `bad_request` (an InvalidURL or
    ValueError raised by the client *or by `on_response`*, so a body-read error
    counts too; `original` is kept, and closet_resolver re-raises it unless it is
    an InvalidURL), `no_location`,
    `bad_redirect` (a `Location` that cannot be joined) and `too_many_redirects`.
    Exceptions a caller's resolver or hooks raise themselves propagate as they
    are. The caller owns the overall deadline."""
    if getattr(client, "follow_redirects", False):
        raise ValueError(
            "safe_http.fetch needs a client that does not follow redirects"
        )
    for _ in range(max_redirects + 1):
        parsed = await check_https_url(url, resolver, precheck=precheck)
        host = parsed.raw_host.decode("ascii")
        if before_request is not None:
            await before_request(url, host)
        if throttle is not None:
            await throttle.wait(host)
        try:
            async with client.stream(
                "GET", parsed, headers=headers, follow_redirects=False
            ) as response:
                if not response.is_redirect:
                    return await on_response(response, url)
                location = response.headers.get("location") or ""
        except httpx2.HTTPError as error:
            raise SafeHttpError(
                "unreachable",
                host=host,
                shown_host=_shown_host(parsed, host),
                cause=type(error).__name__,
            ) from None
        except (httpx2.InvalidURL, ValueError) as error:
            raise SafeHttpError(
                "bad_request",
                host=host,
                shown_host=_shown_host(parsed, host),
                cause=type(error).__name__,
                original=error,
            ) from None
        if not location:
            raise SafeHttpError("no_location", host=host)
        try:
            following = urljoin(str(parsed) if join_from == "parsed" else url, location)
        except ValueError:
            raise SafeHttpError("bad_redirect", host=host) from None
        if redirect_policy is not None:
            redirect_policy(url, following)
        url = following
    raise SafeHttpError("too_many_redirects")
