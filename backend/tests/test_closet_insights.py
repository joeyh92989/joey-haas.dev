"""Closet insights (#839): the admin read route over wears, prices and stored plans."""

import uuid
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import event
from starlette.middleware.sessions import SessionMiddleware

from closet import domain as closet
from closet import insights_routes as closet_insights_routes
from closet.wardrobe import garment_out, listing, profile_rules
from models import (
    ClosetDayOverride,
    Garment,
    GarmentCategory,
    GarmentDecision,
    GarmentOutcome,
    GarmentProduct,
    GarmentProductSource,
    GarmentStatus,
    OutfitPlan,
    OutfitPlanState,
    Wear,
)

pytestmark = pytest.mark.asyncio

DAY = date(2026, 12, 11)
URL = "/api/closet/insights"
NO_SALES = {
    "sales": 0,
    "unpriced": 0,
    "recovered": "0.00",
    "paired": 0,
    "sold_for": None,
    "paid_for": None,
}


@pytest.fixture(autouse=True)
def frozen_day(monkeypatch):
    for module in (garment_out, listing, closet_insights_routes):
        monkeypatch.setattr(module, "owner_today", lambda: DAY)


@asynccontextmanager
async def client_for(factory, *, signed_in=True):
    app = FastAPI()
    app.state.session_factory = factory
    app.include_router(closet_insights_routes.router)
    if signed_in:

        @app.middleware("http")
        async def _sign_in(request, call_next):
            request.session["user"] = {"sub": "1", "email": "admin@example.com"}
            return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


def ago(days: int) -> date:
    return DAY - timedelta(days=days)


async def piece(
    factory,
    name,
    *,
    category=GarmentCategory.TOP,
    color=None,
    status=GarmentStatus.ACTIVE,
    paid=None,
    product=None,
    has_product=None,
    wears=(),
    created=None,
) -> Garment:
    """One synthetic garment, its product row (when `product` is a price or
    `has_product` is true) and its wears (days ago)."""
    async with factory() as session:
        row = Garment(
            name=name,
            category=category,
            primary_color=color,
            status=status,
            paid=paid,
            seasons=[],
            tag_attempts=0,
            **({"created_at": created} if created else {}),
        )
        session.add(row)
        await session.flush()
        if product is not None or has_product:
            session.add(
                GarmentProduct(
                    garment_id=row.id,
                    source=GarmentProductSource.LINK,
                    price=product,
                )
            )
        for days in wears:
            session.add(Wear(garment_id=row.id, worn_on=ago(days)))
        await session.commit()
        await session.refresh(row)
        return row


async def seed(factory):
    """Six active pieces, one packed, one listed. Hand-computed in the tests."""
    await piece(  # paid beats the product price; one wear is over a year old
        factory,
        "Test tee",
        color="blue",
        paid="30.00",
        product="50.00",
        wears=(5, 20, 400),
    )
    await piece(
        factory,
        "Test jeans",
        category=GarmentCategory.BOTTOM,
        color="black",
        product="60.00",
        wears=(45, 100),
    )
    await piece(
        factory,
        "Test coat",
        category=GarmentCategory.OUTER,
        color="grey",
        paid="10.00",
        wears=(2,),
    )
    await piece(  # a product row with no price: unpriced
        factory,
        "Test cap",
        category=GarmentCategory.ACCESSORY,
        color="blue",
        has_product=True,
        wears=(1,),
    )
    await piece(
        factory,
        "Test scarf",
        category=GarmentCategory.ACCESSORY,
        color="grey",
        paid="20.00",
    )
    await piece(factory, "Test hat", category=GarmentCategory.ACCESSORY)
    await piece(  # packed is out of every block
        factory, "Test parka", paid="100.00", status=GarmentStatus.PACKED, wears=(3,)
    )
    await piece(factory, "Test sold", paid="5.00", status=GarmentStatus.LISTED)


async def get(factory, params=""):
    async with client_for(factory) as client:
        return await client.get(URL + params)


# --- shell ---------------------------------------------------------------------


async def test_signed_out_is_401(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        answer = await client.get(URL)
    assert answer.status_code == 401


async def test_an_empty_closet_answers_zeros_and_empty_lists(sessionmaker_for_test):
    answer = await get(sessionmaker_for_test)
    assert answer.status_code == 200
    assert answer.json() == {
        "window": 30,
        "as_of": "2026-12-11",
        "cost_per_wear": {"best": [], "worst": [], "priced": 0, "unpriced": 0},
        "rotation": {"worn": 0, "active": 0, "ratio": 0.0},
        "distribution": {"by_category": [], "by_color": []},
        "worn": {"most": [], "least": []},
        "unworn": {"value": "0.00", "priced": 0, "unpriced": 0},
        "recovered": NO_SALES,
        "gaps": {"plans_read": 0, "plans_skipped": 0, "rows": []},
    }


@pytest.mark.parametrize("window", ["0", "7", "45", "x"])
async def test_window_is_30_or_90(sessionmaker_for_test, window):
    assert (await get(sessionmaker_for_test, f"?window={window}")).status_code == 422


async def test_window_is_echoed(sessionmaker_for_test):
    body = (await get(sessionmaker_for_test, "?window=90")).json()
    assert body["window"] == 90


# --- the closet blocks -----------------------------------------------------------


async def test_cost_per_wear_uses_paid_then_product_and_counts_unpriced(
    sessionmaker_for_test,
):
    await seed(sessionmaker_for_test)
    block = (await get(sessionmaker_for_test)).json()["cost_per_wear"]
    # tee: paid 30 / 3 wears (all time) = 10.00; coat: 10 / 1 = 10.00;
    # jeans: product 60 / 2 = 30.00. The cap has wears but no price.
    assert block["priced"] == 3
    assert block["unpriced"] == 1
    assert [(r["name"], r["per_wear"], r["wears"]) for r in block["best"]] == [
        ("Test tee", "10.00", 3),  # the tie goes to more wears
        ("Test coat", "10.00", 1),
        ("Test jeans", "30.00", 2),
    ]
    assert [r["name"] for r in block["worst"]] == [
        "Test jeans",
        "Test tee",
        "Test coat",
    ]
    tee = block["best"][0]
    assert tee["price"] == "30.00"
    assert tee["category"] == "top"
    assert tee["primary_color"] == "blue"
    assert set(tee) == {
        "id",
        "name",
        "category",
        "primary_color",
        "price",
        "wears",
        "per_wear",
    }


async def test_per_wear_rounds_half_up_to_cents(sessionmaker_for_test):
    await piece(
        sessionmaker_for_test, "Test shirt", paid="1.00", wears=(1, 2, 3, 4, 5, 6, 7, 8)
    )
    await piece(sessionmaker_for_test, "Test sock", paid="0.05", wears=(1, 2, 3, 4))
    block = (await get(sessionmaker_for_test)).json()["cost_per_wear"]
    by_name = {r["name"]: r["per_wear"] for r in block["best"]}
    assert by_name["Test shirt"] == "0.13"  # 0.125 rounds up
    assert by_name["Test sock"] == "0.01"  # 0.0125 rounds to 0.01


async def test_cost_per_wear_lists_at_most_five(sessionmaker_for_test):
    for n in range(7):
        await piece(sessionmaker_for_test, f"Test {n}", paid=f"{n + 1}.00", wears=(1,))
    block = (await get(sessionmaker_for_test)).json()["cost_per_wear"]
    assert len(block["best"]) == len(block["worst"]) == 5
    assert block["best"][0]["name"] == "Test 0"
    assert block["worst"][0]["name"] == "Test 6"
    assert block["priced"] == 7


async def test_rotation_counts_distinct_active_pieces_worn_in_the_window(
    sessionmaker_for_test,
):
    await seed(sessionmaker_for_test)
    short = (await get(sessionmaker_for_test)).json()["rotation"]
    # Active: tee, jeans, coat, cap, scarf, hat. Worn in 30 days: tee (twice
    # counts once), coat, cap. The jeans' wear 45 days ago and the packed
    # parka do not count.
    assert short == {"worn": 3, "active": 6, "ratio": 0.5}
    long = (await get(sessionmaker_for_test, "?window=90")).json()["rotation"]
    assert long == {"worn": 4, "active": 6, "ratio": 0.667}


async def test_distribution_is_active_pieces_by_category_and_colour(
    sessionmaker_for_test,
):
    await seed(sessionmaker_for_test)
    block = (await get(sessionmaker_for_test)).json()["distribution"]
    assert block["by_category"] == [
        {"key": "accessory", "count": 3},
        {"key": "bottom", "count": 1},
        {"key": "outer", "count": 1},
        {"key": "top", "count": 1},
    ]
    assert block["by_color"] == [
        {"key": "blue", "count": 2},
        {"key": "grey", "count": 2},
        {"key": "black", "count": 1},
        {"key": "unknown", "count": 1},
    ]


async def test_most_and_least_worn_use_the_365_day_count(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    block = (await get(sessionmaker_for_test)).json()["worn"]
    # tee: 2 (the wear 400 days ago is out), jeans: 2, coat: 1, cap: 1, others 0.
    assert [(r["name"], r["wears_365"]) for r in block["most"]] == [
        ("Test jeans", 2),
        ("Test tee", 2),
        ("Test cap", 1),
        ("Test coat", 1),
    ]
    assert [(r["name"], r["wears_365"]) for r in block["least"]] == [
        ("Test scarf", 0),  # equal wears: the piece owned longest first
        ("Test hat", 0),
        ("Test coat", 1),
        ("Test cap", 1),
        ("Test tee", 2),  # tee was added before jeans
    ]
    assert set(block["most"][0]) == {"id", "name", "category", "wears_365"}


async def test_unworn_value_sums_the_price_of_active_pieces_with_no_wear(
    sessionmaker_for_test,
):
    await seed(sessionmaker_for_test)
    block = (await get(sessionmaker_for_test)).json()["unworn"]
    # The scarf (paid 20.00) and the hat (no price). The packed and listed
    # pieces are not active.
    assert block == {"value": "20.00", "priced": 1, "unpriced": 1}


async def test_a_wear_just_outside_the_year_leaves_the_piece_unworn(
    sessionmaker_for_test,
):
    await piece(sessionmaker_for_test, "Test tee", paid="12.50", wears=(365,))
    body = (await get(sessionmaker_for_test)).json()
    assert body["unworn"] == {"value": "12.50", "priced": 1, "unpriced": 0}
    assert body["worn"]["most"] == []
    # It still has an all-time wear, so cost per wear counts it.
    assert body["cost_per_wear"]["best"][0]["per_wear"] == "12.50"


async def test_packed_pieces_are_not_active(sessionmaker_for_test):
    await piece(
        sessionmaker_for_test,
        "Test parka",
        paid="100.00",
        status=GarmentStatus.PACKED,
        wears=(3,),
    )
    body = (await get(sessionmaker_for_test)).json()
    assert body["rotation"] == {"worn": 0, "active": 0, "ratio": 0.0}
    assert body["cost_per_wear"]["best"] == []
    assert body["distribution"]["by_category"] == []
    assert body["unworn"]["value"] == "0.00"


# --- the gap finder --------------------------------------------------------------


def body_with(
    *, low=40, forecast=True, occasion="work", funnel=None, slots=None
) -> dict:
    out: dict = {"occasion": occasion, "weather": {"low": low, "forecast": forecast}}
    if slots is not None:
        out["funnel"] = {
            slot: {
                "total": 10,
                "stages": spec.get("stages", []),
                "relaxed": spec.get("relaxed", []),
                "pool": 1,
                "short": spec.get("short", True),
                "fixed": spec.get("fixed"),
            }
            for slot, spec in slots.items()
        }
    if funnel is not None:
        out["funnel"] = funnel
    return out


async def plan(
    factory,
    days_ago,
    body,
    *,
    occasion="work",
    bike=False,
    state=None,
    planned_at=None,
):
    extra = {}
    if state is not None:
        extra["state"] = state
    if planned_at is not None:
        extra["planned_at"] = planned_at
    async with factory() as session:
        session.add(
            OutfitPlan(
                day=ago(days_ago), occasion=occasion, bike=bike, body=body, **extra
            )
        )
        await session.commit()


def stages(*pairs):
    return [{"rule": rule, "count": count} for rule, count in pairs]


async def test_a_short_slot_is_counted_under_its_slot_occasion_and_band(
    sessionmaker_for_test,
):
    for n in (1, 2):
        await plan(
            sessionmaker_for_test,
            n,
            body_with(
                slots={"bottom": {"stages": stages(("season", 4), ("warmth", 1))}}
            ),
        )
    await plan(  # another band, same slot
        sessionmaker_for_test,
        3,
        body_with(low=20, slots={"bottom": {"stages": stages(("warmth", 1))}}),
    )
    await plan(  # not short: no gap
        sessionmaker_for_test,
        4,
        body_with(slots={"top": {"short": False, "stages": stages(("season", 9))}}),
    )
    gaps = (await get(sessionmaker_for_test)).json()["gaps"]
    assert gaps["plans_read"] == 4
    assert gaps["plans_skipped"] == 0
    assert [
        (g["slot"], g["occasion"], g["band"], g["count"]) for g in gaps["rows"]
    ] == [
        ("bottom", "work", "35-49", 2),
        ("bottom", "work", "under 35", 1),
    ]


async def test_a_fixed_slot_is_ignored(sessionmaker_for_test):
    await plan(
        sessionmaker_for_test,
        1,
        body_with(slots={"top": {"short": True, "fixed": "lock"}}),
    )
    gaps = (await get(sessionmaker_for_test)).json()["gaps"]
    assert gaps["rows"] == []
    assert gaps["plans_read"] == 1


async def test_plans_without_a_funnel_or_a_forecast_are_skipped_and_counted(
    sessionmaker_for_test,
):
    await plan(sessionmaker_for_test, 1, body_with())  # planned before #553
    await plan(  # NORMALS: no real forecast
        sessionmaker_for_test,
        2,
        body_with(forecast=False, slots={"top": {"stages": stages(("season", 0))}}),
        occasion="casual",
    )
    await plan(
        sessionmaker_for_test,
        3,
        body_with(slots={"top": {"stages": stages(("season", 0))}}),
        occasion="dressy",
    )
    gaps = (await get(sessionmaker_for_test)).json()["gaps"]
    assert gaps["plans_read"] == 1
    assert gaps["plans_skipped"] == 2
    assert [g["slot"] for g in gaps["rows"]] == ["top"]


async def test_the_window_is_ninety_days_and_never_the_future(sessionmaker_for_test):
    short = body_with(slots={"top": {"stages": stages(("season", 0))}})
    for days, occasion in ((89, "a"), (90, "b"), (-1, "c"), (0, "d")):
        # a: in; b: a day too old; c: tomorrow; d: today, in
        await plan(
            sessionmaker_for_test,
            days,
            {**short, "occasion": occasion},
            occasion=occasion,
        )
    gaps = (await get(sessionmaker_for_test, "?window=30")).json()["gaps"]
    assert gaps["plans_read"] == 2  # the window param does not touch the gap finder
    assert sorted(g["occasion"] for g in gaps["rows"]) == ["a", "d"]


async def test_the_occasion_falls_back_to_the_row(sessionmaker_for_test):
    body = body_with(slots={"top": {"stages": stages(("season", 0))}})
    del body["occasion"]
    await plan(sessionmaker_for_test, 1, body, occasion="casual")
    gaps = (await get(sessionmaker_for_test)).json()["gaps"]
    assert gaps["rows"][0]["occasion"] == "casual"


async def test_top_stage_is_the_rule_with_the_biggest_drop(sessionmaker_for_test):
    # total 10 -> turned_down 10 (0 cut) -> season 7 (3) -> warmth 2 (5) -> repeat 1 (1)
    await plan(
        sessionmaker_for_test,
        1,
        body_with(
            slots={
                "bottom": {
                    "stages": stages(
                        ("turned_down", 10), ("season", 7), ("warmth", 2), ("repeat", 1)
                    ),
                    "relaxed": [{"step": "repeat", "count": 3}],
                },
                "top": {"stages": stages(("season", 0))},
            }
        ),
    )
    rows = {
        g["slot"]: g for g in (await get(sessionmaker_for_test)).json()["gaps"]["rows"]
    }
    assert rows["bottom"]["top_stage"] == {"rule": "warmth", "removed": 5}
    assert rows["bottom"]["relaxed"] == 1
    # The first stage is measured against the slot's total (10 -> 0).
    assert rows["top"]["top_stage"] == {"rule": "season", "removed": 10}
    assert rows["top"]["relaxed"] == 0


async def test_a_gap_with_no_drop_has_no_top_stage(sessionmaker_for_test):
    await plan(sessionmaker_for_test, 1, body_with(slots={"top": {"stages": []}}))
    row = (await get(sessionmaker_for_test)).json()["gaps"]["rows"][0]
    assert row["top_stage"] is None


async def test_the_group_names_the_rule_that_cut_most_across_its_gaps(
    sessionmaker_for_test,
):
    await plan(  # season cuts 4, warmth 3
        sessionmaker_for_test,
        1,
        body_with(slots={"top": {"stages": stages(("season", 6), ("warmth", 3))}}),
    )
    await plan(  # season cuts 2, warmth 3
        sessionmaker_for_test,
        2,
        body_with(slots={"top": {"stages": stages(("season", 8), ("warmth", 5))}}),
    )
    row = (await get(sessionmaker_for_test)).json()["gaps"]["rows"][0]
    assert row["count"] == 2
    # season cut 4 + 2 = 6 and warmth 3 + 3 = 6: a tie, so the earlier rule wins.
    assert row["top_stage"]["rule"] == "season"
    assert row["top_stage"]["removed"] == 3  # 6 pieces over 2 gaps


async def test_only_the_top_ten_gaps_are_listed(sessionmaker_for_test):
    for n in range(12):  # one plan per day: a day counts once (#901)
        await plan(
            sessionmaker_for_test,
            n + 1,
            body_with(
                occasion=f"occ{n:02d}",
                slots={"top": {"stages": stages(("season", 0))}},
            ),
            occasion=f"occ{n:02d}",
        )
    gaps = (await get(sessionmaker_for_test)).json()["gaps"]
    assert len(gaps["rows"]) == 10
    assert gaps["plans_read"] == 12


async def test_the_bands_are_derived_from_the_layer_rules():
    edges = [below for below, _ in closet.LAYER_RULES]
    assert closet_insights_routes.band_for(edges[0] - 1) == f"under {edges[0]}"
    assert closet_insights_routes.band_for(edges[0]) == f"{edges[0]}-{edges[1] - 1}"
    assert closet_insights_routes.band_for(edges[1]) == f"{edges[1]}-{edges[2] - 1}"
    assert closet_insights_routes.band_for(edges[2]) == f"{edges[2]}+"
    assert closet_insights_routes.band_for(edges[2] + 40) == f"{edges[2]}+"
    assert closet_insights_routes.band_for(-10) == f"under {edges[0]}"
    assert [closet_insights_routes.band_for(x) for x in (34, 35, 49, 50, 61, 62)] == [
        "under 35",
        "35-49",
        "35-49",
        "50-61",
        "50-61",
        "62+",
    ]


# --- one plan per day (#901) ----------------------------------------------------


def _short(low, occasion="work"):
    return body_with(
        low=low, occasion=occasion, slots={"top": {"stages": stages(("season", 1))}}
    )


async def _count(factory):
    gaps = (await get(factory)).json()["gaps"]
    return gaps["plans_read"], sum(g["count"] for g in gaps["rows"])


async def test_an_override_that_flipped_the_bike_counts_only_the_effective_row(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        session.add(ClosetDayOverride(day=ago(1), occasion="work", bike=True))
        await session.commit()
    await plan(sessionmaker_for_test, 1, _short(40), occasion="work", bike=False)
    await plan(sessionmaker_for_test, 1, _short(40), occasion="work", bike=True)
    assert await _count(sessionmaker_for_test) == (1, 1)
    rows = (await get(sessionmaker_for_test)).json()["gaps"]["rows"]
    assert rows[0]["band"] == closet_insights_routes.band_for(40 - closet.BIKE_CHILL)


async def test_a_worn_chip_row_wins_over_the_others(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:  # effective = work, no bike
        session.add(ClosetDayOverride(day=ago(1), occasion="work", bike=False))
        await session.commit()
    await plan(sessionmaker_for_test, 1, _short(40), occasion="work")
    await plan(
        sessionmaker_for_test,
        1,
        _short(20, "dinner"),
        occasion="dinner",
        state=OutfitPlanState.WORN,
    )
    assert await _count(sessionmaker_for_test) == (1, 1)
    rows = (await get(sessionmaker_for_test)).json()["gaps"]["rows"]
    assert (rows[0]["occasion"], rows[0]["band"]) == ("dinner", "under 35")


async def test_with_no_row_at_the_effective_key_the_latest_plan_counts_once(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        session.add(ClosetDayOverride(day=ago(1), occasion="weekend", bike=False))
        await session.commit()
    old = datetime(2026, 1, 1, tzinfo=UTC)
    await plan(sessionmaker_for_test, 1, _short(40), occasion="work", planned_at=old)
    await plan(
        sessionmaker_for_test,
        1,
        _short(20, "dinner"),
        occasion="dinner",
        planned_at=old + timedelta(hours=1),
    )
    assert await _count(sessionmaker_for_test) == (1, 1)
    rows = (await get(sessionmaker_for_test)).json()["gaps"]["rows"]
    assert rows[0]["occasion"] == "dinner"


# --- the query budget ------------------------------------------------------------


async def test_the_statement_count_does_not_grow_with_the_closet(
    sessionmaker_for_test,
):
    async def statements_for(count, base):
        for n in range(count):
            await piece(
                sessionmaker_for_test,
                f"Test {base + n}",
                paid="10.00",
                color="blue",
                wears=(1, 2),
            )
            await plan(
                sessionmaker_for_test,
                base + n,
                body_with(slots={"top": {"stages": stages(("season", 0))}}),
                occasion=f"o{base + n}",
            )
        seen: list[str] = []
        engine = sessionmaker_for_test.kw["bind"].sync_engine

        def record(conn, cursor, statement, *_):
            seen.append(statement)

        event.listen(engine, "before_cursor_execute", record)
        try:
            assert (await get(sessionmaker_for_test)).status_code == 200
        finally:
            event.remove(engine, "before_cursor_execute", record)
        return len(seen)

    few = await statements_for(2, 0)
    many = await statements_for(6, 10)
    assert many == few


# --- robustness, bikes and the funnel contract -------------------------------------

GOOD_SLOT = {"total": 10, "stages": stages(("season", 2)), "short": True}

MALFORMED = {
    "stage without count": {
        "funnel": {"top": {**GOOD_SLOT, "stages": [{"rule": "season"}]}}
    },
    "stage without rule": {"funnel": {"top": {**GOOD_SLOT, "stages": [{"count": 1}]}}},
    "funnel as a list": {"funnel": [GOOD_SLOT]},
    "null slot": {"funnel": {"top": None}},
    "low as a string": {"weather": {"low": "40", "forecast": True}},
    "weather as a string": {"weather": "mild"},
    "null total": {"funnel": {"top": {**GOOD_SLOT, "total": None}}},
}


@pytest.mark.parametrize("shape", list(MALFORMED))
async def test_a_malformed_plan_is_skipped_not_an_error(sessionmaker_for_test, shape):
    good = body_with(slots={"top": {"stages": stages(("season", 0))}})
    await plan(sessionmaker_for_test, 1, good, occasion="fine")
    # A malformed slot beside a good one leaves no partial count behind.
    bad = body_with(low=40)
    bad["funnel"] = {"shoes": GOOD_SLOT}
    patch = MALFORMED[shape]
    if isinstance(patch.get("funnel"), dict):
        bad["funnel"].update(patch["funnel"])
    else:
        bad.update(patch)
    await plan(sessionmaker_for_test, 2, bad, occasion="broken")
    answer = await get(sessionmaker_for_test)
    assert answer.status_code == 200
    gaps = answer.json()["gaps"]
    assert (gaps["plans_read"], gaps["plans_skipped"]) == (1, 1)
    assert [g["slot"] for g in gaps["rows"]] == ["top"]


async def test_a_bike_plan_is_banded_by_the_effective_morning(sessionmaker_for_test):
    edge = closet.LAYER_RULES[0][0]  # 35: a low of 36 is "35-49" on foot
    slots = {"top": {"stages": stages(("season", 0))}}
    await plan(
        sessionmaker_for_test, 1, body_with(low=edge + 1, slots=slots), bike=True
    )
    await plan(sessionmaker_for_test, 2, body_with(low=edge + 1, slots=slots))
    bands = {
        g["band"]: g["count"]
        for g in (await get(sessionmaker_for_test)).json()["gaps"]["rows"]
    }
    assert bands == {f"under {edge}": 1, f"{edge}-{closet.LAYER_RULES[1][0] - 1}": 1}


async def test_the_gap_finder_reads_what_funnel_out_writes(sessionmaker_for_test):
    found = {
        "bottom": closet.SlotFunnel(
            total=9,
            stages=(
                closet.Stage("season", 7),
                closet.Stage("warmth", 2, low=1, high=2),
            ),
            relaxed=(closet.RelaxedStep("warmth", 3, low=1, high=3),),
            pool=3,
            short=True,
        ),
        "top": closet.SlotFunnel(fixed="lock"),
    }
    body = {
        "occasion": "work",
        "weather": {"low": 40, "forecast": True},
        "funnel": closet.funnel_out(found),
    }
    await plan(sessionmaker_for_test, 1, body)
    gaps = (await get(sessionmaker_for_test)).json()["gaps"]
    assert gaps["plans_read"] == 1
    assert gaps["rows"] == [
        {
            "slot": "bottom",
            "occasion": "work",
            "band": "35-49",
            "count": 1,
            "top_stage": {"rule": "warmth", "removed": 5},
            "relaxed": 1,
        }
    ]


async def test_top_stage_ties_follow_the_rule_table(sessionmaker_for_test):
    first, second = closet.RULES[2][0], closet.RULES[3][0]
    # Both cut 3; the later-named rule is listed first in the stages.
    await plan(
        sessionmaker_for_test,
        1,
        body_with(slots={"top": {"stages": stages((second, 7), (first, 4))}}),
    )
    row = (await get(sessionmaker_for_test)).json()["gaps"]["rows"][0]
    assert row["top_stage"]["rule"] == first


async def test_read_gaps_without_a_limit_returns_every_group(sessionmaker_for_test):
    for n in range(12):
        await plan(
            sessionmaker_for_test,
            n + 1,
            body_with(
                occasion=f"occ{n:02d}",
                slots={"top": {"stages": stages(("season", 0))}},
            ),
            occasion=f"occ{n:02d}",
        )
    async with sessionmaker_for_test() as session:
        every = await closet_insights_routes.read_gaps(session, DAY, limit=None)
        capped = await closet_insights_routes.read_gaps(session, DAY)
        profile = profile_rules.profile_out(None)
        given = await closet_insights_routes.read_gaps(
            session, DAY, limit=3, profile=profile
        )
    assert (len(every["rows"]), len(capped["rows"]), len(given["rows"])) == (12, 10, 3)


async def test_a_given_profile_skips_the_profile_read(
    sessionmaker_for_test, monkeypatch
):
    async def load_boom(*args, **kwargs):
        raise AssertionError("the profile was read")

    monkeypatch.setattr(closet_insights_routes, "load_profile", load_boom)
    async with sessionmaker_for_test() as session:
        gaps = await closet_insights_routes.read_gaps(
            session, DAY, limit=None, profile=profile_rules.profile_out(None)
        )
    assert gaps["rows"] == []


# --- recovered money -------------------------------------------------------------


async def decided(
    factory,
    garment,
    outcome,
    *,
    on=DAY,
    price=None,
    at_hour=12,
    decision_id=None,
):
    """One decision row on a piece, with a fixed `created_at`."""
    async with factory() as session:
        session.add(
            GarmentDecision(
                **({"id": decision_id} if decision_id else {}),
                garment_id=garment.id,
                outcome=outcome,
                decided_on=on,
                sold_price=None if price is None else Decimal(price),
                created_at=datetime(2026, 12, 1, at_hour, tzinfo=UTC),
            )
        )
        await session.commit()


async def sold(factory, name, price=None, **piece_args):
    row = await piece(factory, name, status=GarmentStatus.GONE, **piece_args)
    await decided(factory, row, GarmentOutcome.SOLD, price=price)
    return row


async def recovered(factory):
    return (await get(factory)).json()["recovered"]


async def test_recovered_sums_current_sales_and_pairs_them_with_what_was_paid(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    # Paid beats the product price; the second has only the product's.
    await sold(factory, "Test tee", "12.50", paid="30.00", product="50.00")
    await sold(factory, "Test jeans", "20.25", product="60.00")
    await sold(factory, "Test cap", "5.00")  # no price paid: not paired
    await sold(factory, "Test hat", paid="8.00")  # no sale price
    answer = await get(factory)
    assert answer.json()["rotation"]["active"] == 0
    assert answer.json()["recovered"] == {
        "sales": 4,
        "unpriced": 1,
        "recovered": "37.75",
        "paired": 2,
        "sold_for": "32.75",
        "paid_for": "90.00",
    }


async def test_recovered_with_active_pieces_and_no_pair(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    assert await recovered(sessionmaker_for_test) == NO_SALES
    await sold(sessionmaker_for_test, "Test belt", "7")
    assert await recovered(sessionmaker_for_test) == {
        **NO_SALES,
        "sales": 1,
        "recovered": "7.00",
    }


async def test_recovered_counts_only_a_sale_that_still_stands(sessionmaker_for_test):
    factory = sessionmaker_for_test
    donated = await piece(factory, "donated", status=GarmentStatus.GONE)
    await decided(factory, donated, GarmentOutcome.DONATED)
    await piece(factory, "gone by hand", status=GarmentStatus.GONE)
    # Sold, returned (the hand save writes `kept`), then set to gone by hand.
    returned = await sold(factory, "returned", "40.00")
    await decided(factory, returned, GarmentOutcome.KEPT, at_hour=13)
    # Brought back and not gone, with no `kept` row: still not a sale.
    active = await piece(factory, "active again")
    await decided(factory, active, GarmentOutcome.SOLD, price="9.00")
    assert await recovered(factory) == NO_SALES


async def test_a_garment_sold_twice_counts_once_with_the_second_price(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    row = await piece(factory, "Test coat", status=GarmentStatus.GONE)
    sale = GarmentOutcome.SOLD
    # The later day wins although its row was created earlier.
    await decided(factory, row, sale, on=ago(1), price="15.00", at_hour=8)
    await decided(factory, row, sale, on=ago(30), price="40.00", at_hour=20)
    block = await recovered(factory)
    assert (block["sales"], block["recovered"]) == (1, "15.00")


async def test_decisions_on_one_day_are_ordered_by_created_at_then_id(
    sessionmaker_for_test,
):
    factory = sessionmaker_for_test
    low, high = uuid.UUID(int=1), uuid.UUID(int=2)
    first = await piece(factory, "by time", status=GarmentStatus.GONE)
    sale = GarmentOutcome.SOLD
    await decided(
        factory, first, sale, price="2.00", at_hour=13, decision_id=uuid.UUID(int=3)
    )
    await decided(
        factory, first, sale, price="1.00", at_hour=12, decision_id=uuid.UUID(int=4)
    )
    second = await piece(factory, "by id", status=GarmentStatus.GONE)
    await decided(factory, second, sale, price="10.00", decision_id=low)
    await decided(factory, second, sale, price="30.00", decision_id=high)
    third = await piece(factory, "by id, winner first", status=GarmentStatus.GONE)
    top, bottom = uuid.UUID(int=6), uuid.UUID(int=5)
    await decided(factory, third, sale, price="500.00", decision_id=top)
    await decided(factory, third, sale, price="100.00", decision_id=bottom)
    block = await recovered(factory)
    assert (block["sales"], block["recovered"]) == (3, "532.00")
