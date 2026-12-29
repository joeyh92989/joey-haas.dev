"""Source guards for #974 and #975.

The clock helpers exist so a test can freeze one function; a direct
`date.today()` or `datetime.now(OWNER_TZ)` in a route bypasses them. A 204
route names `response_model=None` so the intent is explicit.
"""

import ast
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parent.parent
# #1113: the Today package, every module checked so a new one is covered too.
TODAY_FILES = sorted(
    f"closet/today/{p.name}" for p in (BACKEND / "closet/today").glob("*.py")
)
# The wardrobe package (the old closet/routes.py), every module checked.
WARDROBE_FILES = sorted(
    f"closet/wardrobe/{p.name}" for p in (BACKEND / "closet/wardrobe").glob("*.py")
)
CLOCK_FILES = [
    "shelf/items_routes.py",
    "shelf/commit.py",
    "shelf/enrich.py",
    "shelf/schemas.py",
    "intake/routes.py",
    "comics/routes.py",
    "comics/store.py",
    *WARDROBE_FILES,
    *TODAY_FILES,
    "core/clocks.py",
]
# #1037: these read the day from `playthroughs.server_today()`. public/collection.py
# keeps `datetime.now(OWNER_TZ)` for the owner's calendar year, and public/feeds.py
# `datetime.now(UTC)` as the cache's clock, so the public modules are checked for
# the UTC day only.
UTC_DAY_FILES = [
    "comics/store.py",
    "shelf/picker_routes.py",
    "shelf/journal_routes.py",
    "public/collection.py",
    "public/feeds.py",
    "public/comic_pages.py",
    "public/item_detail.py",
    "public/list_routes.py",
    "public/shaping.py",
]
NO_CONTENT_FILES = [*TODAY_FILES, "shelf/lists.py"]


def _calls(path: str):
    tree = ast.parse((BACKEND / path).read_text())
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            yield node


def _is_date_today(call: ast.Call) -> bool:
    f = call.func
    return (
        isinstance(f, ast.Attribute)
        and f.attr == "today"
        and isinstance(f.value, ast.Name)
        and f.value.id == "date"
    )


def _is_now_owner_tz(call: ast.Call) -> bool:
    f = call.func
    return (
        isinstance(f, ast.Attribute)
        and f.attr == "now"
        and any(isinstance(a, ast.Name) and a.id == "OWNER_TZ" for a in call.args)
    )


def _is_now_utc_date(call: ast.Call) -> bool:
    """`datetime.now(UTC).date()`: the day the shared helper already returns."""
    f = call.func
    inner = f.value if isinstance(f, ast.Attribute) and f.attr == "date" else None
    return (
        isinstance(inner, ast.Call)
        and isinstance(inner.func, ast.Attribute)
        and inner.func.attr == "now"
        and any(isinstance(a, ast.Name) and a.id == "UTC" for a in inner.args)
    )


@pytest.mark.parametrize("path", CLOCK_FILES)
def test_no_direct_clock_calls_in_routes(path):
    allowed = {("core/clocks.py", "owner_today")}
    bad = []
    tree = ast.parse((BACKEND / path).read_text())
    for fn in ast.walk(tree):
        if not isinstance(fn, ast.FunctionDef | ast.AsyncFunctionDef):
            continue
        if (path, fn.name) in allowed:
            continue
        for node in ast.walk(fn):
            if isinstance(node, ast.Call) and (
                _is_date_today(node) or _is_now_owner_tz(node)
            ):
                bad.append((fn.name, node.lineno))
    assert not bad, f"use the shared clock helper, not a direct call: {bad}"


@pytest.mark.parametrize("path", UTC_DAY_FILES)
def test_no_direct_utc_day_in_routes(path):
    bad = [c.lineno for c in _calls(path) if _is_now_utc_date(c)]
    assert not bad, f"use playthroughs.server_today(), not now(UTC).date(): {bad}"


@pytest.mark.parametrize("path", NO_CONTENT_FILES)
def test_204_routes_declare_response_model_none(path):
    tree = ast.parse((BACKEND / path).read_text())
    missing = []
    for fn in ast.walk(tree):
        if not isinstance(fn, ast.FunctionDef | ast.AsyncFunctionDef):
            continue
        for deco in fn.decorator_list:
            if not isinstance(deco, ast.Call):
                continue
            kw = {k.arg: k.value for k in deco.keywords}
            status = kw.get("status_code")
            if isinstance(status, ast.Constant) and status.value == 204:
                rm = kw.get("response_model")
                if not (isinstance(rm, ast.Constant) and rm.value is None):
                    missing.append(fn.name)
    assert not missing, missing


def _route_decorator(path: str, route: str):
    tree = ast.parse((BACKEND / path).read_text())
    for fn in ast.walk(tree):
        if not isinstance(fn, ast.FunctionDef | ast.AsyncFunctionDef):
            continue
        for deco in fn.decorator_list:
            if (
                isinstance(deco, ast.Call)
                and deco.args
                and isinstance(deco.args[0], ast.Constant)
                and deco.args[0].value == route
            ):
                return fn, {k.arg: k.value for k in deco.keywords}
    raise AssertionError(f"{route} not found in {path}")


@pytest.mark.parametrize(
    ("path", "route"),
    [("main.py", "/api/health"), ("submissions.py", "/token")],
)
def test_json_routes_declare_a_response_model(path, route):
    fn, kwargs = _route_decorator(path, route)
    assert "response_model" in kwargs, f"{route} needs an explicit response_model"
    assert isinstance(fn, ast.AsyncFunctionDef), f"{route} should be async def"
