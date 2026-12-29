"""First-party page analytics: the pure core (site refresh spec, PR 4).

No FastAPI or SQLAlchemy here; analytics_routes.py loads and stores rows.

A beacon from a public page carries `{path, ref, device}` and nothing that
identifies anyone. The server counts a visitor as an HMAC of the client's IP
and user agent under a salt derived from SESSION_SECRET and the UTC date, so
the salt changes at midnight: one person is one visitor per day, and the
stored hashes do not link one day to the next. The salt is derived, not
thrown away, so whoever holds SESSION_SECRET could still test a known IP
and user agent against a stored day. Neither the IP nor the user agent is
stored or logged.

A request whose user agent names itself a bot, crawler, headless browser or
HTTP library is not counted (`is_automated`, #126). That catches only the
honest ones; anything posing as a browser still counts.

Abuse is bounded four ways: every field is validated and anything unexpected
is dropped; one IP (an IPv6 /64) counts at most DAILY_CAP views a day; the
whole site stores at most DAILY_TOTAL views a day (both in memory, which is
enough on one free dyno); and the body is capped at MAX_BODY_BYTES.

The public read names a page only when `is_public_path` accepts it, so a
private item's or list's page, a hidden Kitchen page, and any path no rule
covers stay unnamed. A number in a path (a comic's issue, edition or volume,
a year, a month) is named only when that page exists, since a caller chooses
the digits. The admin read names every path.
"""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import json
import re
from collections.abc import Callable, Container, Iterable, Mapping
from dataclasses import dataclass
from datetime import date, timedelta

import item_slugs
from daily_cap import DAILY_CAP, DAILY_TOTAL, DailyCap  # noqa: F401

# The day the beacon went live: the empty state's "live since", and where
# the All range starts. Set to the merge date.
ANALYTICS_LIVE_SINCE = date(2026, 10, 20)

MAX_BODY_BYTES = 1024
MAX_PATH = 200
MAX_REF = 100
RETENTION_DAYS = 90
# Rows per list on the Analytics page.
LIST_SIZE = 10

DEVICES = ("desktop", "phone", "tablet")
DIMENSIONS = ("total", "path", "referrer", "device")
RANGES: dict[str, int | None] = {"7d": 7, "30d": 30, "90d": 90, "all": None}

# The public routes, as the router in frontend/src/App.jsx has them
# (tests/test_analytics.py reads App.jsx and fails on a route missing here). A path
# that matches none of them is not counted: a typo, a scan or a 404. The
# pre-rename /spine* paths are not counted either: they only redirect to
# /shelf*, which the beacon then reports, so counting both would count a
# visit twice. Rows recorded before the rename keep their /spine path.
# /shelf/3d is listed because `3d` is a reserved slug, so it is no item key.
_EXACT_PATHS = frozenset(
    {
        "/",
        "/about",
        "/projects",
        "/now",
        "/colophon",
        "/stats",
        "/daily",
        "/kitchen",
        "/shelf",
        "/shelf/comics",
        "/shelf/games",
        "/shelf/next",
        "/shelf/how",
        "/shelf/intake",
        "/shelf/closet",
        "/shelf/year",
        "/shelf/3d",
        "/shelf/lists",
        "/shelf/taste",
        "/shelf/watched",
        "/shelf/queue",
    }
)
# Kitchen as the frontend builds it: `enabled` in content/kitchen.js and the
# slugs under content/recipes/. Copied here because the API service
# (rootDir: backend) cannot read them; tests/test_analytics.py fails when the
# two differ.
KITCHEN_ENABLED = False
KITCHEN_RECIPES = frozenset(
    {
        "cast-iron-skillet-cornbread",
        "sheet-pan-harissa-chickpeas-and-carrots",
        "weeknight-chili-crisp-noodles",
    }
)
# An item's key in its URL: its id, or its slug (item_slugs.py; #479). A slug
# is words joined by hyphens and never one of the reserved page names, so
# /shelf/year/2026 and /shelf/journal/2026-10 stay their own pages.
_ITEM_KEY = (
    r"(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
    r"|(?!(?:" + "|".join(sorted(item_slugs.RESERVED)) + r")(?:/|$))"
    r"[a-z0-9]+(?:-[a-z0-9]+)*)"
)
_ITEM_PART = (
    r"(?:[1-9][0-9]{0,3}|ed-[1-9][0-9]{0,3}-[1-9][0-9]{0,3}(?:-[2-9][0-9]*)?"
    r"|vol-[1-9][0-9]{0,3})"
)
_PATTERNS = (
    re.compile(rf"/shelf/{_ITEM_KEY}"),
    # A comic issue (/shelf/<id>/<n>), a collected edition
    # (/shelf/<id>/ed-<from>-<to>[-<k>]) and a volume (/shelf/<id>/vol-<n>):
    # exactly what App.jsx's ShelfPart accepts, so a mistyped part, which
    # renders NotFound, is not counted.
    re.compile(rf"/shelf/{_ITEM_KEY}/{_ITEM_PART}"),
    # A list page (/shelf/lists/<slug>, #769): `lists` is a reserved item slug.
    re.compile(r"/shelf/lists/[a-z0-9]+(?:-[a-z0-9]+)*"),
    # A recipe page (/kitchen/<slug>, #1057): the recipe file's slug grammar.
    re.compile(r"/kitchen/[a-z0-9]+(?:-[a-z0-9]+)*"),
    re.compile(r"/shelf/year/\d{4}"),
    re.compile(r"/shelf/journal/\d{4}-\d{2}"),
)
# Referrers the public /stats page may name: search engines and the big
# public sites. A host that is one of these domains or a subdomain of one is
# shown as the domain listed here: the beacon is unauthenticated, so the
# labels left of it are the caller's text. Anything else (someone's blog, a
# company intranet, a chat app's link host) is summed into "other" however
# many visitors it brought; the admin read still names every host.
PUBLIC_REFERRER_DOMAINS = frozenset(
    {
        "bing.com",
        "duckduckgo.com",
        "yahoo.com",
        "ecosia.org",
        "kagi.com",
        "search.brave.com",
        "startpage.com",
        "yandex.com",
        "baidu.com",
        "github.com",
        "news.ycombinator.com",
        "reddit.com",
        "linkedin.com",
        "lnkd.in",
        "bsky.app",
    }
)
# Google search, on google.com and its country domains (google.de,
# www.google.co.uk). Only the bare host and www: Google's other subdomains
# are apps and user content (mail., docs., sites.), which say where a
# private link was shared, so they fold into "other" like any blog.
_GOOGLE = re.compile(r"(?:www\.)?google\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})")
# An item page's path, before and after the /spine -> /shelf rename, with the
# optional comic suffix: an issue (/<n>), a collected edition (/ed-...) or a
# volume (/vol-<n>).
# The groups are the item's id or slug, and that suffix or None.
ITEM_PATH = re.compile(rf"/(?:shelf|spine)/({_ITEM_KEY})(?:/({_ITEM_PART}))?")
_LIST_PATH = re.compile(r"/shelf/lists/([a-z0-9]+(?:-[a-z0-9]+)*)")
_RECIPE_PATH = re.compile(r"/kitchen/([a-z0-9]+(?:-[a-z0-9]+)*)")
# Year and month pages, before and after the rename. The group is the year or
# the month.
_DATED_PATH = re.compile(
    r"/(?:shelf|spine)/(?:year/([0-9]{4})|journal/([0-9]{4}-[0-9]{2}))"
)
# Fixed pages an older site counted: before the /spine -> /shelf rename, and in
# sections since removed. Their slug pages (/blog/<slug>, /til/<slug>,
# /travel/<slug>) stay unnamed: the slug was caller text nothing can now verify.
_LEGACY_PATHS = frozenset(
    {
        "/spine",
        "/spine/next",
        "/spine/how",
        "/spine/year",
        "/blog",
        "/til",
        "/travel",
        "/denver",
    }
)
_HOSTNAME = re.compile(
    r"[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*"
)


@dataclass(frozen=True)
class Event:
    """One accepted view, validated. `ref` is the referring hostname, '' for
    a visit that came direct, or None for a later view of the same visit,
    which says nothing about where the visit came from."""

    path: str
    ref: str | None
    device: str


def client_ip(headers: Mapping[str, str], fallback: str | None) -> str:
    """The visitor's IP: Cloudflare's header, then True-Client-IP, then the
    socket (local development). `headers` is case-insensitive (Starlette's)
    or lower-case keyed.

    Never X-Forwarded-For: Render's proxy appends to it, so its first entry
    is whatever the caller sent. Assumed, not verified from this repo: that
    Render's Cloudflare edge sets CF-Connecting-IP on every request, so the
    caller cannot choose it. Were it missing, a caller could pick its
    True-Client-IP and with it a fresh cap.
    """
    for name in ("cf-connecting-ip", "true-client-ip"):
        value = (headers.get(name) or "").strip()
        if value:
            return value
    return fallback or ""


# User agents that say they are automated: crawlers and link unfurlers,
# headless and driven browsers, monitors, and HTTP libraries. Matched as
# case-insensitive substrings; "bot" covers Googlebot, bingbot and the rest.
AUTOMATED_AGENTS = (
    "bot",
    "crawl",
    "spider",
    "slurp",
    "headless",
    "lighthouse",
    "pagespeed",
    "phantomjs",
    "puppeteer",
    "playwright",
    "selenium",
    "webdriver",
    "facebookexternalhit",
    "embedly",
    "pingdom",
    "uptime",
    "monitor",
    "curl/",
    "wget/",
    "python-",
    "python/",
    "aiohttp",
    "httpx",
    "go-http-client",
    "java/",
    "okhttp",
    "node-fetch",
    "axios/",
    "scrapy",
)
_AUTOMATED = re.compile("|".join(re.escape(token) for token in AUTOMATED_AGENTS), re.I)


def is_automated(user_agent: str) -> bool:
    """True for a request that names itself automated, or names nothing:
    a browser always sends a user agent, so an empty one is not a reader."""
    return not user_agent.strip() or _AUTOMATED.search(user_agent) is not None


def daily_salt(secret: str, day: date) -> bytes:
    """The day's salt, derived rather than stored: it changes at UTC midnight."""
    return hmac.new(
        secret.encode(), f"analytics-salt:{day.isoformat()}".encode(), hashlib.sha256
    ).digest()


def visitor_hash(salt: bytes, ip: str, user_agent: str) -> str:
    """One visitor for the day: 32 hex characters, from which neither the IP
    nor the user agent can be read back."""
    message = f"{ip}\n{user_agent}".encode()
    return hmac.new(salt, message, hashlib.sha256).hexdigest()[:32]


def cap_key(salt: bytes, ip: str) -> str:
    """What the daily cap counts by: the IP alone, salted. Not the visitor
    hash, whose user agent half the caller chooses: varying it would make
    every view a new visitor with a fresh allowance. An IPv6 address counts
    as its /64, the block one host is usually given, for the same reason."""
    try:
        if ipaddress.ip_address(ip).version == 6:
            ip = str(ipaddress.ip_network(f"{ip}/64", strict=False))
    except ValueError:
        pass
    return hmac.new(salt, f"cap\n{ip}".encode(), hashlib.sha256).hexdigest()[:32]


def normalise_path(value: object) -> str | None:
    """A public route path without its query, fragment or trailing slash, or
    None when it is not one."""
    if not isinstance(value, str) or not value.startswith("/"):
        return None
    path = value.split("?", 1)[0].split("#", 1)[0]
    if len(path) > MAX_PATH:
        return None
    if path != "/":
        path = path.rstrip("/")
    if path in _EXACT_PATHS or any(p.fullmatch(path) for p in _PATTERNS):
        return path
    return None


def normalise(body: bytes) -> Event | None:
    """The beacon body as an Event, or None to drop it.

    `sendBeacon` posts a text/plain string, so the body is parsed here
    rather than by FastAPI. Every field must be valid: a bad path, referrer
    or device drops the view. A null or missing `ref` is a later view of a
    visit; '' is a direct one.
    """
    if len(body) > MAX_BODY_BYTES:
        return None
    try:
        data = json.loads(body)
    except (ValueError, UnicodeDecodeError, RecursionError):
        return None
    if not isinstance(data, dict):
        return None
    path = normalise_path(data.get("path"))
    device = data.get("device")
    ref = data.get("ref")
    if path is None or device not in DEVICES:
        return None
    if ref is not None:
        if not isinstance(ref, str) or len(ref) > MAX_REF:
            return None
        ref = ref.lower()
        if ref and not _HOSTNAME.fullmatch(ref):
            return None
    return Event(path=path, ref=ref, device=device)


def is_public_path(
    path: str,
    *,
    item_keys: Container[str],
    item_parts: Mapping[str, Container[str]],
    years: Container[str],
    months: Container[str],
    list_slugs: Container[str],
    kitchen_enabled: bool,
    recipes: Container[str],
) -> bool:
    """True when the public /stats page may name the stored `path`.

    An allowlist: anything no rule accepts is False. `item_keys` are the
    public items' ids and slugs, `list_slugs` the public lists' slugs.
    `item_parts` gives, under each of an item's keys, the pages it has below
    its own ("12", "ed-1-6", "vol-3"); `years` ("2026") and `months`
    ("2026-11") are those whose pages may be named.
    """
    if path == "/kitchen":
        return kitchen_enabled
    if path in _EXACT_PATHS or path in _LEGACY_PATHS:
        return True
    if dated := _DATED_PATH.fullmatch(path):
        year, month = dated.groups()
        return year in years if year else month in months
    if item := ITEM_PATH.fullmatch(path):
        key, part = item.groups()
        return key in item_keys and (part is None or part in item_parts.get(key, ()))
    if ranked := _LIST_PATH.fullmatch(path):
        return ranked.group(1) in list_slugs
    if recipe := _RECIPE_PATH.fullmatch(path):
        return kitchen_enabled and recipe.group(1) in recipes
    return False


@dataclass(frozen=True)
class Stat:
    """One day's counts for one value of one dimension: a daily_stats row."""

    day: date
    dimension: str
    value: str
    views: int
    visitors: int


def rollup_day(
    day: date, views: Iterable[tuple[str, str | None, str, str]]
) -> list[Stat]:
    """A day's Stat rows from its raw views, `(path, referrer_host, device,
    visitor_hash)` each. The total row counts the day's distinct visitors;
    per-value rows count theirs, which do not add up to it. Referrer rows
    count only the views that carried one, the first of each visit ('' for
    direct); a NULL referrer is a later view and is left out of them."""
    groups: dict[tuple[str, str], tuple[int, set[str]]] = {}

    def add(dimension: str, value: str, visitor: str) -> None:
        count, visitors = groups.get((dimension, value), (0, set()))
        visitors.add(visitor)
        groups[(dimension, value)] = (count + 1, visitors)

    for path, referrer, device, visitor in views:
        add("total", "", visitor)
        add("path", path, visitor)
        if referrer is not None:
            add("referrer", referrer, visitor)
        add("device", device, visitor)
    return [
        Stat(day, dimension, value, count, len(visitors))
        for (dimension, value), (count, visitors) in sorted(groups.items())
    ]


def range_start(key: str, today: date) -> date:
    """The first day of a range ending today. All starts at the launch."""
    days = RANGES[key]
    if days is None:
        return min(ANALYTICS_LIVE_SINCE, today)
    return today - timedelta(days=days - 1)


def _ranked(totals: dict[str, int], first: str | None = None) -> list[dict]:
    rows = sorted(totals.items(), key=lambda pair: (-pair[1], pair[0]))
    if first is not None:
        rows.sort(key=lambda pair: pair[0] != first)
    return [{"value": value, "count": count} for value, count in rows[:LIST_SIZE]]


def public_referrer_name(host: str) -> str | None:
    """What the public /stats page may call `host`: the domain on
    PUBLIC_REFERRER_DOMAINS it is or sits under, "google.com" for a Google
    search host, else None. Never any other part of `host`."""
    if _GOOGLE.fullmatch(host):
        return "google.com"
    labels = host.split(".")
    suffixes = (".".join(labels[i:]) for i in range(len(labels)))
    return next((s for s in suffixes if s in PUBLIC_REFERRER_DOMAINS), None)


def summarise(
    stats: Iterable[Stat],
    start: date,
    end: date,
    *,
    fold_referrers_below: int = 0,
    name_referrer: Callable[[str], str | None] | None = None,
    keep_path: Callable[[str], bool] | None = None,
) -> dict:
    """The Analytics page's body over `start`..`end` inclusive.

    Visitors over a range are the sum of each day's visitors: the salt
    changes daily, so one person on two days is two. Best day is the day
    with the most views (the latest on a tie), with the referrer that
    brought more than half of its visits, when one did.

    With `fold_referrers_below`, every referrer name with fewer visitors than
    that leaves the referrer list before it is cut to `LIST_SIZE`, and
    their visitors are summed into `referrers_other`. The minimum applies to
    the name after any renaming (a domain's total across its subdomains), not
    to a single host. The public read uses it so a name with a handful of
    visitors (someone's own blog, a company intranet) is never shown. Direct
    (`''`) never folds. Names the cap cuts are not "other": they are simply
    not listed.

    `name_referrer`, when given, renames every named host as the rows are
    read, so hosts given one name are summed before the fold, the cap and the
    best day's referrer. A host it answers None for goes to
    `referrers_other`, whatever its count. `keep_path`, when given, leaves
    the paths it refuses out of the page list (their views still count in the
    totals): the public read uses it to keep private and hidden pages unnamed.
    """
    by_day: dict[date, int] = {}
    visitors = 0
    pages: dict[str, int] = {}
    referrers: dict[str, int] = {}
    devices: dict[str, int] = {}
    day_referrers: dict[date, dict[str, int]] = {}
    # Visits begun each day: the views that carried a referrer, '' included.
    day_entries: dict[date, int] = {}
    other = 0
    for stat in stats:
        if not start <= stat.day <= end:
            continue
        if stat.dimension == "total":
            by_day[stat.day] = by_day.get(stat.day, 0) + stat.views
            visitors += stat.visitors
        elif stat.dimension == "path":
            if keep_path is not None and not keep_path(stat.value):
                continue
            pages[stat.value] = pages.get(stat.value, 0) + stat.views
        elif stat.dimension == "referrer":
            day_entries[stat.day] = day_entries.get(stat.day, 0) + stat.views
            host = stat.value
            if host and name_referrer is not None:
                name = name_referrer(host)
                if name is None:
                    other += stat.visitors
                    continue
                host = name
            referrers[host] = referrers.get(host, 0) + stat.visitors
            if host:
                named = day_referrers.setdefault(stat.day, {})
                named[host] = named.get(host, 0) + stat.views
        elif stat.dimension == "device":
            devices[stat.value] = devices.get(stat.value, 0) + stat.views

    views = sum(by_day.values())
    best = None
    if views:
        best_day = max(by_day, key=lambda day: (by_day[day], day))
        best_views = by_day[best_day]
        dominant = next(
            (
                host
                for host, count in day_referrers.get(best_day, {}).items()
                if count * 2 > day_entries.get(best_day, 0)
            ),
            None,
        )
        best = {"day": best_day, "views": best_views, "referrer": dominant}

    series = []
    day = start
    while day <= end:
        series.append({"day": day, "views": by_day.get(day, 0)})
        day += timedelta(days=1)

    if fold_referrers_below > 0:
        small = [
            host
            for host, count in referrers.items()
            if host and count < fold_referrers_below
        ]
        other += sum(referrers.pop(host) for host in small)

    return {
        "start": start,
        "end": end,
        "views": views,
        "visitors": visitors,
        "views_per_visitor": round(views / visitors, 1) if visitors else 0,
        "best_day": best,
        "series": series,
        "pages": _ranked(pages),
        "referrers": _ranked(referrers, first=""),
        "referrers_other": other,
        "devices": _ranked(devices),
        "live_since": ANALYTICS_LIVE_SINCE,
    }
