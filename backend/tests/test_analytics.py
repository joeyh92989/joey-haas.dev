"""The analytics core (analytics/domain.py): pure, so no database and no app."""

import ast
import json
import re
from datetime import date, timedelta
from pathlib import Path

import pytest

from analytics.domain import (
    ANALYTICS_LIVE_SINCE,
    KITCHEN_ENABLED,
    KITCHEN_RECIPES,
    MAX_BODY_BYTES,
    Event,
    cap_key,
    client_ip,
    daily_salt,
    is_automated,
    is_public_path,
    normalise,
    normalise_path,
    public_referrer_name,
    range_start,
    rollup_day,
    summarise,
    visitor_hash,
)

DAY = date(2026, 10, 20)
IP = "203.0.113.7"
UA = "Mozilla/5.0 (Macintosh)"
ITEM = "/shelf/0b7c6f3e-1111-4c1c-9a50-000000000001"


def body(**fields) -> bytes:
    return json.dumps({"path": "/", "ref": "", "device": "desktop", **fields}).encode()


def test_the_module_imports_no_framework():
    tree = ast.parse(
        (Path(__file__).parent.parent / "analytics" / "domain.py").read_text()
    )
    imported = {
        (node.module or "").split(".")[0]
        for node in ast.walk(tree)
        if isinstance(node, ast.ImportFrom)
    } | {
        alias.name.split(".")[0]
        for node in ast.walk(tree)
        if isinstance(node, ast.Import)
        for alias in node.names
    }
    assert not imported & {"fastapi", "starlette", "sqlalchemy"}


# --- Visitors. -------------------------------------------------------------


def test_the_same_client_on_one_day_is_one_visitor_and_another_the_next():
    today = visitor_hash(daily_salt("secret", DAY), IP, UA)
    again = visitor_hash(daily_salt("secret", DAY), IP, UA)
    tomorrow = visitor_hash(daily_salt("secret", DAY + timedelta(days=1)), IP, UA)
    assert today == again
    assert today != tomorrow
    assert visitor_hash(daily_salt("secret", DAY), IP, "Other") != today


def test_the_hash_holds_neither_the_ip_nor_the_user_agent():
    value = visitor_hash(daily_salt("secret", DAY), IP, UA)
    assert len(value) == 32
    assert IP not in value and "203" not in value
    assert "Mozilla" not in value


def test_the_salt_depends_on_the_secret():
    assert daily_salt("one", DAY) != daily_salt("two", DAY)


def test_the_cap_key_ignores_the_user_agent():
    salt = daily_salt("secret", DAY)
    assert cap_key(salt, IP) == cap_key(salt, IP)
    assert cap_key(salt, IP) != cap_key(salt, "198.51.100.1")
    assert cap_key(salt, IP) != visitor_hash(salt, IP, "")


# --- The client IP. --------------------------------------------------------


def test_cloudflare_wins_over_a_spoofed_forwarded_for():
    headers = {"x-forwarded-for": "1.2.3.4", "cf-connecting-ip": IP}
    assert client_ip(headers, "10.0.0.1") == IP


def test_true_client_ip_then_the_socket():
    assert client_ip({"true-client-ip": IP}, "10.0.0.1") == IP
    assert client_ip({"x-forwarded-for": "1.2.3.4"}, "10.0.0.1") == "10.0.0.1"
    assert client_ip({}, None) == ""


# --- Normalising the body. -------------------------------------------------


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        ("/", "/"),
        ("/about", "/about"),
        ("/about/", "/about"),
        ("/shelf/next?utm=x", "/shelf/next"),
        ("/shelf/how/", "/shelf/how"),
        (f"{ITEM}/", ITEM),
        (f"{ITEM}/58/", f"{ITEM}/58"),
        (f"{ITEM}/ed-1-12/", f"{ITEM}/ed-1-12"),
        (f"{ITEM}/ed-1-12-2", f"{ITEM}/ed-1-12-2"),
        (f"{ITEM}/vol-3/", f"{ITEM}/vol-3"),
        (f"{ITEM}/vol-12", f"{ITEM}/vol-12"),
        ("/shelf/year/2026/", "/shelf/year/2026"),
        ("/shelf/journal/2026-10/", "/shelf/journal/2026-10"),
        ("/stats", "/stats"),
        ("/shelf/comics/", "/shelf/comics"),
        ("/shelf/games/", "/shelf/games"),
        # An item named by its slug (#479), with and without a comic suffix.
        ("/shelf/catherine-full-body/", "/shelf/catherine-full-body"),
        ("/shelf/saga/58/", "/shelf/saga/58"),
        ("/shelf/saga/vol-3", "/shelf/saga/vol-3"),
        ("/shelf/year-of-the-rabbit/", "/shelf/year-of-the-rabbit"),
    ],
)
def test_a_public_path_is_kept_in_one_form(path, expected):
    assert normalise(body(path=path)) == Event(path=expected, ref="", device="desktop")


@pytest.mark.parametrize(
    "path",
    [
        "/admin",
        "/admin/collection",
        "/wp-login.php",
        "/shelf/Not_An_Id",
        "/shelf/-leading-hyphen",
        "/shelf/two--hyphens",
        "/shelf/saga/58a",
        "/shelf/year/abc",
        "/spine",
        "/spine/next",
        "/spine/0b7c6f3e-1111-4c1c-9a50-000000000001",
        "/collection",
        "/shelf/../admin",
        "about",
        "/" + "a" * 250,
        None,
        42,
    ],
)
def test_a_path_that_is_not_a_public_route_is_dropped(path):
    assert normalise(body(path=path)) is None


def test_a_referrer_is_a_lower_case_hostname_direct_or_absent():
    named = normalise(body(ref="News.YCombinator.com"))
    assert named is not None and named.ref == "news.ycombinator.com"
    blank = normalise(body(ref=""))
    assert blank is not None and blank.ref == ""
    # A later view of the visit sends null, or no ref at all.
    null = normalise(body(ref=None))
    assert null is not None and null.ref is None
    absent = normalise(b'{"path": "/", "device": "desktop"}')
    assert absent is not None and absent.ref is None
    for bad in ("https://x.com/", "x.com/path", "a b", "x" * 101, 7, "<script>"):
        assert normalise(body(ref=bad)) is None, bad


def test_an_unknown_device_or_a_bad_body_is_dropped():
    assert normalise(body(device="fridge")) is None
    assert normalise(b"not json") is None
    assert normalise(b"[1, 2]") is None
    assert normalise(b"\xff\xfe") is None
    padded = body(pad="x" * MAX_BODY_BYTES)
    assert normalise(padded) is None


# --- The daily cap. --------------------------------------------------------


def test_an_ipv6_address_is_capped_as_its_64():
    salt = daily_salt("secret", DAY)
    one = cap_key(salt, "2001:db8:1:2::1")
    assert cap_key(salt, "2001:db8:1:2:ffff:ffff:ffff:ffff") == one
    assert cap_key(salt, "2001:db8:1:3::1") != one
    assert cap_key(salt, "not an ip") == cap_key(salt, "not an ip")


# --- The rollup and the summary. -------------------------------------------


def views(*rows):
    return [(path, ref, device, visitor) for path, ref, device, visitor in rows]


def test_a_day_rolls_up_by_dimension_with_true_visitor_counts():
    stats = rollup_day(
        DAY,
        views(
            ("/", "", "desktop", "v1"),
            ("/about", None, "desktop", "v1"),
            ("/", "x.com", "phone", "v2"),
        ),
    )
    table = {(s.dimension, s.value): (s.views, s.visitors) for s in stats}
    assert table[("total", "")] == (3, 2)
    assert table[("path", "/")] == (2, 2)
    assert table[("path", "/about")] == (1, 1)
    # The later view of v1's visit is in no referrer row.
    assert table[("referrer", "")] == (1, 1)
    assert table[("referrer", "x.com")] == (1, 1)
    assert table[("device", "desktop")] == (2, 1)
    assert all(s.day == DAY for s in stats)


def test_a_summary_over_an_empty_range_is_all_zeros():
    start = DAY - timedelta(days=6)
    summary = summarise([], start, DAY)
    assert summary["views"] == summary["visitors"] == 0
    assert summary["views_per_visitor"] == 0
    assert summary["best_day"] is None
    assert summary["pages"] == summary["referrers"] == summary["devices"] == []
    assert summary["referrers_other"] == 0
    assert [point["views"] for point in summary["series"]] == [0] * 7
    assert summary["live_since"] == ANALYTICS_LIVE_SINCE


def test_a_summary_adds_days_and_names_a_dominant_referrer():
    yesterday = DAY - timedelta(days=1)
    stats = [
        *rollup_day(yesterday, views(("/", "", "desktop", "a"))),
        *rollup_day(
            DAY,
            views(
                ("/", "x.com", "phone", "a"),
                ("/about", "x.com", "phone", "b"),
                ("/", "", "desktop", "c"),
            ),
        ),
        # Outside the range: ignored.
        *rollup_day(DAY - timedelta(days=30), views(("/", "", "desktop", "z"))),
    ]
    summary = summarise(stats, DAY - timedelta(days=6), DAY)
    assert (summary["views"], summary["visitors"]) == (4, 4)
    assert summary["views_per_visitor"] == 1.0
    assert summary["best_day"] == {"day": DAY, "views": 3, "referrer": "x.com"}
    assert summary["series"][-2:] == [
        {"day": yesterday, "views": 1},
        {"day": DAY, "views": 3},
    ]
    assert summary["pages"][0] == {"value": "/", "count": 3}
    # Direct first, whatever its count; referrers by visitors.
    assert [row["value"] for row in summary["referrers"]] == ["", "x.com"]
    assert summary["devices"] == [
        {"value": "desktop", "count": 2},
        {"value": "phone", "count": 2},
    ]


def test_no_dominant_referrer_at_half_or_less():
    stats = rollup_day(
        DAY, views(("/", "x.com", "phone", "a"), ("/", "", "desktop", "b"))
    )
    assert summarise(stats, DAY, DAY)["best_day"]["referrer"] is None


def test_referrers_count_visitors_by_where_their_visits_began():
    # Three visitors from x.com read two pages each; one came direct.
    rows = [("/", "", "desktop", "d")]
    for visitor in ("a", "b", "c"):
        rows += [("/", "x.com", "phone", visitor), ("/now", None, "phone", visitor)]
    # One of them came back from x.com later the same day: still one visitor.
    rows.append(("/about", "x.com", "phone", "a"))
    summary = summarise(rollup_day(DAY, views(*rows)), DAY, DAY)
    assert summary["referrers"] == [
        {"value": "", "count": 1},
        {"value": "x.com", "count": 3},
    ]
    # Four of the five visits began at x.com, though most views did not.
    assert summary["best_day"] == {"day": DAY, "views": 8, "referrer": "x.com"}


def _referred(host: str, visitors: int, day=DAY):
    """One visit per visitor from `host` on `day`."""
    return views(*[("/", host, "desktop", f"{host}-{n}") for n in range(visitors)])


def test_the_fold_drops_small_hosts_into_other_before_the_cap():
    # Twelve hosts at or above the threshold, three below it, one direct visit.
    rows = views(("/", "", "desktop", "direct"))
    for n in range(12):
        rows += _referred(f"big{n:02d}.example", 5 + n)
    for n, visitors in enumerate((4, 2, 1)):
        rows += _referred(f"small{n}.example", visitors)
    stats = rollup_day(DAY, views(*rows))

    folded = summarise(stats, DAY, DAY, fold_referrers_below=5)
    names = [row["value"] for row in folded["referrers"]]
    # Direct first with its one visitor, then the top nine big hosts.
    assert names[0] == ""
    assert folded["referrers"][0]["count"] == 1
    assert len(names) == 10
    assert not any(name.startswith("small") for name in names)
    # "Other" is the three small hosts only: the big hosts the cap cut are
    # not "other", they are simply not listed.
    assert folded["referrers_other"] == 7
    # Exactly five stays (boundary): the smallest big host is cut by the
    # cap, not the fold, so a list of nine big hosts shows it.
    boundary = summarise(
        rollup_day(DAY, _referred("five.example", 5) + _referred("four.example", 4)),
        DAY,
        DAY,
        fold_referrers_below=5,
    )
    assert [row["value"] for row in boundary["referrers"]] == ["five.example"]
    assert boundary["referrers_other"] == 4

    # Without a threshold nothing is folded. The listed ten are the same
    # here, because the cap alone cuts the small hosts; only "other" differs.
    plain = summarise(stats, DAY, DAY)
    assert plain["referrers_other"] == 0
    assert plain["referrers"] == folded["referrers"]


def test_direct_never_folds_and_counts_as_itself():
    stats = rollup_day(
        DAY, views(("/", "", "desktop", "a"), ("/", "x.com", "phone", "b"))
    )
    folded = summarise(stats, DAY, DAY, fold_referrers_below=5)
    assert folded["referrers"] == [{"value": "", "count": 1}]
    assert folded["referrers_other"] == 1


def test_ranges_end_today_and_all_starts_at_the_launch():
    assert range_start("7d", DAY) == DAY - timedelta(days=6)
    assert range_start("90d", DAY) == DAY - timedelta(days=89)
    assert range_start("all", DAY) == ANALYTICS_LIVE_SINCE
    assert range_start("all", date(2026, 1, 1)) == date(2026, 1, 1)


# --- The allowlist follows the router. --------------------------------------

APP_JSX = Path(__file__).resolve().parents[2] / "frontend" / "src" / "App.jsx"
# A sample value per route parameter, in the form the app links to.
SAMPLE_PARAMS = {
    "id": ITEM.removeprefix("/shelf/"),
    "year": "2026",
    "month": "2026-10",
    "slug": "a-sample-slug",
    "part": "58",
}
# Not counted on purpose: the admin is the owner's own traffic, and the
# pre-rename paths only redirect to /shelf*, which the beacon then reports.
NOT_COUNTED = ("admin", "spine", "collection")
# Whole paths that only redirect, so the beacon reports their target instead.
REDIRECT_ONLY = ("shelf/daily",)


def _public_routes(source: str) -> list[str]:
    """Every public route path in App.jsx, parameters filled in. The admin
    block's children are cut first: their paths are relative to /admin."""
    admin = source.index('path="admin"')
    source = source[:admin] + source[source.index("</Route>", admin) :]
    paths = ["/"]  # the index route
    for match in re.finditer(r'path="([^"]+)"', source):
        route = match.group(1)
        if route == "*" or route in REDIRECT_ONLY or route.split("/")[0] in NOT_COUNTED:
            continue
        filled = "/".join(
            SAMPLE_PARAMS[part[1:]] if part.startswith(":") else part
            for part in route.split("/")
        )
        paths.append(f"/{filled}")
    return paths


def test_every_public_route_in_the_app_is_counted():
    """A page added to the router without an allowlist entry would be
    refused by the beacon in silence (it still answers 204)."""
    routes = _public_routes(APP_JSX.read_text())
    assert "/stats" in routes and "/shelf/year/2026" in routes
    missing = [path for path in routes if normalise_path(path) != path]
    assert missing == []


def _nameable(path: str, **changes) -> bool:
    """is_public_path with every sample entity public and Kitchen shown."""
    public = {
        "item_keys": {SAMPLE_PARAMS["id"]},
        "item_parts": {SAMPLE_PARAMS["id"]: {SAMPLE_PARAMS["part"]}},
        "years": {SAMPLE_PARAMS["year"]},
        "months": {SAMPLE_PARAMS["month"]},
        "list_slugs": {SAMPLE_PARAMS["slug"]},
        "kitchen_enabled": True,
        "recipes": {SAMPLE_PARAMS["slug"]},
    }
    return is_public_path(path, **{**public, **changes})


def test_every_public_route_can_be_named_when_its_entity_is_public():
    """The public read names only what a rule accepts, so a new page needs a
    rule in is_public_path as well as in normalise_path."""
    routes = _public_routes(APP_JSX.read_text())
    assert "/kitchen" in routes and f"/kitchen/{SAMPLE_PARAMS['slug']}" in routes
    assert [path for path in routes if not _nameable(path)] == []


@pytest.mark.parametrize(
    "path",
    [
        "/spine",
        "/spine/next",
        "/spine/how",
        "/spine/year",
        "/spine/year/2026",
        "/spine/journal/2026-10",
        f"/spine/{SAMPLE_PARAMS['id']}",
        "/blog",
        "/til",
        "/travel",
        "/denver",
    ],
)
def test_a_fixed_page_stored_by_an_older_site_can_still_be_named(path):
    """Before the rename, or in a section since removed."""
    assert _nameable(path)


@pytest.mark.parametrize(
    "path",
    [
        "/admin",
        "/something-new",
        "/shelf/lists/a-sample-slug/extra",
        "/shelf/year/soon",
        "/spine/lists/a-sample-slug",
        "/kitchen/a-sample-slug/58",
        "/blog/a-made-up-slug",
        "/til/a-made-up-slug",
        "/travel/a-made-up-slug",
        "/denver/a-made-up-slug",
    ],
)
def test_a_path_no_rule_accepts_is_not_named(path):
    assert not _nameable(path)


def test_a_path_is_not_named_without_its_public_entity():
    assert not _nameable(f"/shelf/{SAMPLE_PARAMS['id']}", item_keys=set())
    assert not _nameable("/shelf/lists/a-sample-slug", list_slugs=set())
    assert not _nameable("/kitchen/a-sample-slug", recipes=set())
    assert not _nameable("/kitchen", kitchen_enabled=False)
    assert not _nameable("/kitchen/a-sample-slug", kitchen_enabled=False)


@pytest.mark.parametrize(
    "path",
    [
        f"/shelf/{SAMPLE_PARAMS['id']}/ed-1-1-99999999999999999999",
        f"/shelf/{SAMPLE_PARAMS['id']}/59",
        f"/spine/{SAMPLE_PARAMS['id']}/vol-9",
        "/shelf/year/1488",
        "/spine/year/1488",
        "/shelf/journal/6969-99",
        "/spine/journal/6969-99",
        "/shelf/journal/2026-11",
    ],
)
def test_a_number_that_matches_no_page_is_not_named(path):
    """The beacon is unauthenticated: a caller chooses these digits (#1352)."""
    assert not _nameable(path)


def test_an_items_parts_are_its_own():
    other = "another-comic"
    keys = {SAMPLE_PARAMS["id"], other}
    assert _nameable(f"/shelf/{SAMPLE_PARAMS['id']}/58", item_keys=keys)
    assert _nameable(f"/spine/{SAMPLE_PARAMS['id']}/58", item_keys=keys)
    assert not _nameable(f"/shelf/{other}/58", item_keys=keys)


CONTENT = APP_JSX.parent / "content"


def test_the_kitchen_constants_match_the_frontend():
    """The API cannot read frontend files at runtime (rootDir: backend)."""
    flags = re.findall(
        r"^\s*enabled:\s*(true|false),",
        (CONTENT / "kitchen.js").read_text(),
        re.MULTILINE,
    )
    assert flags == ["true" if KITCHEN_ENABLED else "false"]
    slugs = {
        json.loads(file.read_text())["slug"]
        for file in (CONTENT / "recipes").glob("*.json")
    }
    assert slugs and slugs == KITCHEN_RECIPES


def test_the_lists_pages_are_counted_as_their_own_paths():
    """`lists` is a reserved slug: /shelf/lists and a list page are pages, not items."""
    assert normalise_path("/shelf/lists") == "/shelf/lists"
    assert normalise_path("/shelf/lists/best-of-2026") == "/shelf/lists/best-of-2026"
    assert normalise_path("/shelf/lists/Not_A_Slug") is None


def test_the_kitchen_pages_are_counted_as_their_own_paths():
    """/kitchen and a recipe page (#1057); the slash form folds to the bare path."""
    assert normalise_path("/kitchen") == "/kitchen"
    assert normalise_path("/kitchen?tag=vegetarian") == "/kitchen"
    assert normalise_path("/kitchen/cast-iron-skillet-cornbread/") == (
        "/kitchen/cast-iron-skillet-cornbread"
    )
    assert normalise_path("/kitchen/Not_A_Slug") is None
    assert normalise_path("/kitchen/a/b") is None


def test_the_taste_match_page_is_counted_as_its_own_path():
    """`taste` is a reserved slug, so /shelf/taste is a page, not an item key (#861)."""
    assert normalise_path("/shelf/taste") == "/shelf/taste"
    assert normalise_path("/shelf/taste?picks=a,b,c") == "/shelf/taste"


def test_the_closet_sandbox_page_is_counted_as_its_own_path():
    """`closet` is a reserved slug, so /shelf/closet is a page, not an item key."""
    assert normalise_path("/shelf/closet") == "/shelf/closet"
    assert normalise_path("/shelf/closet/") == "/shelf/closet"
    assert normalise_path("/shelf/closet/3") is None


def test_the_dark_3d_shelf_page_is_counted_as_its_own_path():
    """`3d` is a reserved slug, so /shelf/3d is a page, not an item key."""
    assert normalise_path("/shelf/3d") == "/shelf/3d"


@pytest.mark.parametrize(
    "host, name",
    [
        ("www.google.com", "google.com"),
        ("google.de", "google.com"),
        ("www.google.co.uk", "google.com"),
        ("news.ycombinator.com", "news.ycombinator.com"),
        ("old.reddit.com", "reddit.com"),
        ("made-up-words.github.com", "github.com"),
        ("a.b.search.brave.com", "search.brave.com"),
        ("github.com", "github.com"),
        ("bsky.app", "bsky.app"),
        ("ycombinator.com", None),
        ("notgoogle.com", None),
        ("google.com.evil.example", None),
        ("sites.google.com", None),
        ("mail.google.com", None),
        ("github.com.example", None),
        ("someones-blog.example", None),
    ],
)
def test_a_public_referrer_is_named_only_by_its_listed_domain(host, name):
    assert public_referrer_name(host) == name


def _named(rows, **options):
    return summarise(
        rollup_day(DAY, rows),
        DAY,
        DAY,
        name_referrer=public_referrer_name,
        **options,
    )


def test_hosts_of_one_name_are_summed_before_the_fold():
    # Neither host of a pair reaches the minimum alone.
    rows = views(
        *_referred("one.github.com", 3),
        *_referred("two.github.com", 2),
        *_referred("google.de", 2),
        *_referred("www.google.co.uk", 3),
        *_referred("intranet.example", 9),
    )
    summary = _named(rows, fold_referrers_below=5)
    assert summary["referrers"] == [
        {"value": "github.com", "count": 5},
        {"value": "google.com", "count": 5},
    ]
    assert summary["referrers_other"] == 9


def test_the_best_day_referrer_is_the_name_its_hosts_share():
    # Each host began three of eight visits, under half; together six.
    rows = views(
        *_referred("one.github.com", 3),
        *_referred("two.github.com", 3),
        *_referred("", 2),
    )
    summary = _named(rows)
    assert summary["best_day"]["referrer"] == "github.com"
    assert summary["referrers"] == [
        {"value": "", "count": 2},
        {"value": "github.com", "count": 6},
    ]


def test_a_refused_hosts_visits_still_count_against_a_dominant_referrer():
    rows = views(*_referred("github.com", 3), *_referred("intranet.example", 3))
    summary = _named(rows)
    assert summary["best_day"]["referrer"] is None
    assert summary["referrers_other"] == 3


def test_keep_path_hides_a_page_but_not_its_views():
    stats = rollup_day(
        DAY, views(("/a", "", "desktop", "x"), ("/b", "", "desktop", "y"))
    )
    summary = summarise(stats, DAY, DAY, keep_path=lambda path: path != "/b")
    assert [row["value"] for row in summary["pages"]] == ["/a"]
    assert summary["views"] == 2


@pytest.mark.parametrize(
    "ua",
    [
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
        "(KHTML, like Gecko) Version/18.1 Safari/605.1.15",
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 "
        "(KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 "
        "Firefox/132.0",
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like "
        "Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    ],
)
def test_a_browser_is_not_automated(ua):
    assert not is_automated(ua)


@pytest.mark.parametrize(
    "ua",
    [
        "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
        "facebookexternalhit/1.1",
        "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0)",
        "Go-http-client/2.0",
        "   ",
    ],
)
def test_a_crawler_library_or_blank_agent_is_automated(ua):
    assert is_automated(ua)


@pytest.mark.parametrize(
    "part",
    [
        "abc",
        "058",
        "0",
        "12345",
        "ed-1",
        "ed-01-2",
        "ed-1-2-1",
        "58x",
        "vol-",
        "vol-0",
        "vol-01",
        "vol-12345",
        "vol-1-2",
        "vol-x",
        "VOL-1",
    ],
)
def test_a_part_the_router_would_404_is_not_counted(part):
    assert normalise(body(path=f"{ITEM}/{part}")) is None


def test_a_deeply_nested_body_is_dropped_not_raised():
    assert normalise(b"[" * 1000) is None


def test_a_recursion_error_while_parsing_is_dropped(monkeypatch):
    def too_deep(raw):
        raise RecursionError

    monkeypatch.setattr("analytics.domain.json.loads", too_deep)
    assert normalise(b"[]") is None


def test_the_watched_diary_is_counted_as_its_own_path():
    """`watched` is reserved, so /shelf/watched is a page, not an item key (#1063)."""
    assert normalise_path("/shelf/watched") == "/shelf/watched"
    assert normalise_path("/shelf/watched?x=1") == "/shelf/watched"


def test_the_public_queue_is_counted_as_its_own_path():
    """`queue` is reserved, so /shelf/queue is a page, not an item key (#1071)."""
    assert normalise_path("/shelf/queue") == "/shelf/queue"
    assert normalise_path("/shelf/queue?x=1") == "/shelf/queue"
