"""The week engine (#557): per-day overrides of the weekly pattern."""

import asyncio
import functools
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from starlette.middleware.sessions import SessionMiddleware

from closet import domain as closet
from closet.today import plan as today_plan
from closet.today.reading import effective
from models import (
    ClosetDayOverride,
    Garment,
    GarmentCategory,
    GarmentImage,
    GarmentStatus,
    OutfitPlan,
    OutfitPlanState,
    Wear,
)
from tests.closet_today_support import install_today, today_deps
from tests.test_closet_today import (
    DAY,
    _webp,
    client_for,
    count,
    seed,
)

pytestmark = pytest.mark.asyncio

PROFILE = {
    "weekly_occasions": ["office"] * 5 + ["weekend"] * 2,
    "weekly_bike": [True, False, False, False, False, False, False],
}


def iso(offset):
    return (DAY + timedelta(days=offset)).isoformat()


async def test_effective_falls_back_per_field():
    monday = DAY - timedelta(days=1)
    assert effective(PROFILE, None, monday) == ("office", True)
    assert effective(PROFILE, ClosetDayOverride(day=monday), monday) == ("office", True)
    only_occasion = ClosetDayOverride(day=monday, occasion="weekend")
    assert effective(PROFILE, only_occasion, monday) == ("weekend", True)
    only_bike = ClosetDayOverride(day=monday, bike=False)
    assert effective(PROFILE, only_bike, monday) == ("office", False)


async def test_put_upserts_and_today_default_follows(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        put = await client.put(
            f"/api/closet/days/{iso(0)}", json={"occasion": "weekend", "bike": True}
        )
        again = await client.put(f"/api/closet/days/{iso(0)}", json={"bike": False})
        today = (await client.get("/api/closet/today?stored_only=true")).json()
    assert put.status_code == 200
    assert put.json() == {
        "day": iso(0),
        "occasion": "weekend",
        "bike": True,
        "override": {"occasion": "weekend", "bike": True},
        "unpinned": False,
    }
    assert again.json()["override"] == {"occasion": None, "bike": False}
    assert again.json()["occasion"] == "office"  # NULL falls back
    assert today["defaults"] == {"occasion": "office", "bike": False}
    assert await count(sessionmaker_for_test, ClosetDayOverride) == 1


async def test_override_changes_the_default_chip(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await client.put(f"/api/closet/days/{iso(0)}", json={"occasion": "weekend"})
        today = (await client.get("/api/closet/today?stored_only=true")).json()
    assert today["defaults"]["occasion"] == "weekend"


async def test_both_null_and_delete_clear_the_row(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await client.put(f"/api/closet/days/{iso(1)}", json={"occasion": "office"})
        cleared = await client.put(f"/api/closet/days/{iso(1)}", json={})
        assert cleared.json()["override"] is None
        assert await count(sessionmaker_for_test, ClosetDayOverride) == 0
        await client.put(f"/api/closet/days/{iso(2)}", json={"bike": True})
        gone = await client.delete(f"/api/closet/days/{iso(2)}")
        again = await client.delete(f"/api/closet/days/{iso(2)}")
    assert gone.status_code == 204 and again.status_code == 204
    assert await count(sessionmaker_for_test, ClosetDayOverride) == 0


@pytest.mark.parametrize("offset", [-1, 15])
async def test_days_outside_the_window_are_422(sessionmaker_for_test, offset):
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        put = await client.put(
            f"/api/closet/days/{iso(offset)}", json={"occasion": "office"}
        )
        delete = await client.delete(f"/api/closet/days/{iso(offset)}")
    assert put.status_code == 422 and delete.status_code == 422


async def test_window_edges_and_unknown_occasion(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        edge = await client.put(f"/api/closet/days/{iso(14)}", json={"bike": True})
        bad = await client.put(f"/api/closet/days/{iso(1)}", json={"occasion": "gala"})
    assert edge.status_code == 200 and bad.status_code == 422


async def test_list_days_gives_effective_pairs_and_overrides(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await client.put(f"/api/closet/days/{iso(1)}", json={"occasion": "weekend"})
        rows = (await client.get(f"/api/closet/days?from={iso(0)}&to={iso(2)}")).json()
        too_long = await client.get(f"/api/closet/days?from={iso(0)}&to={iso(31)}")
        max_ok = await client.get(f"/api/closet/days?from={iso(0)}&to={iso(30)}")
        backwards = await client.get(f"/api/closet/days?from={iso(2)}&to={iso(0)}")
    assert [r["day"] for r in rows] == [iso(0), iso(1), iso(2)]
    assert rows[0]["override"] is None
    assert rows[1]["occasion"] == "weekend"
    assert rows[1]["override"] == {"occasion": "weekend", "bike": None}
    assert too_long.status_code == 422 and backwards.status_code == 422
    assert max_ok.status_code == 200 and len(max_ok.json()) == 31


async def test_days_routes_are_401_signed_out(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        assert (
            await client.get(f"/api/closet/days?from={iso(0)}&to={iso(1)}")
        ).status_code == 401
        assert (
            await client.put(f"/api/closet/days/{iso(0)}", json={})
        ).status_code == 401


def planner(factory, provider_factory=None):
    deps = today_deps(provider_factory=provider_factory, today=lambda: DAY)
    return functools.partial(today_plan.make_plan, deps)


def boom():
    raise AssertionError("a provider was built")


def tops_of(plan):
    return {g["id"] for g in plan["lead"]["garments"] if g["slot"] == "top"}


async def test_use_model_false_builds_no_provider(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    make_plan = planner(sessionmaker_for_test, boom)
    async with sessionmaker_for_test() as session:
        plan = await make_plan(session, DAY, "office", False, use_model=False)
    assert plan["ranked_by"] == "template"
    assert plan["model_note"] is None
    assert plan["lead"] is not None


async def test_projected_top_counts_as_worn_recently(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    make_plan = planner(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        base = await make_plan(session, DAY, "office", False, use_model=False)
    (top,) = tops_of(base)
    yesterday = closet.ProjectedDay(
        DAY - timedelta(days=1),
        frozenset({top}),
        frozenset({top}),
    )
    async with sessionmaker_for_test() as session:
        plan = await make_plan(
            session, DAY, "office", False, projected=[yesterday], use_model=False
        )
        assert top not in tops_of(plan)
    assert await count(sessionmaker_for_test, Wear) == 0
    assert set(ids.values()) >= tops_of(plan)


async def test_only_days_before_the_plans_day_count(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    make_plan = planner(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        base = await make_plan(session, DAY, "office", False, use_model=False)
    (top,) = tops_of(base)
    later = [
        closet.ProjectedDay(DAY, frozenset({top}), frozenset({top})),
        closet.ProjectedDay(
            DAY + timedelta(days=1), frozenset({top}), frozenset({top})
        ),
    ]
    async with sessionmaker_for_test() as session:
        plan = await make_plan(
            session, DAY, "office", False, projected=later, use_model=False
        )
    assert tops_of(plan) == {top}


async def test_with_projection_moves_last_worn_and_counts_the_window():
    piece = closet.Piece(id="a", name="a", category="top", wears_30=1)
    other = closet.Piece(id="b", name="b", category="top")
    day = DAY
    projected = [
        closet.ProjectedDay(day - timedelta(days=2), frozenset({"a"}), frozenset()),
        closet.ProjectedDay(day - timedelta(days=1), frozenset({"a"}), frozenset()),
    ]
    a, b = closet.with_projection([piece, other], projected, day, 30)
    assert a.last_worn == day - timedelta(days=1)
    assert a.wears_30 == 3
    assert b == other


async def test_recent_keys_include_projected_outfits_in_the_window():
    request = closet.Request(day=DAY, occasion="office", repeat_outfit_weeks=2)
    inside = closet.ProjectedDay(
        DAY - timedelta(days=1), frozenset(), frozenset({"x", "y"})
    )
    outside = closet.ProjectedDay(DAY, frozenset(), frozenset({"z"}))
    keys = closet.recent_keys([], request, [inside, outside])
    assert keys == {frozenset({"x", "y"})}


# --- make_week and pin -------------------------------------------------------

TOPS = [f"top {n}" for n in range(8)]


async def seed_week(factory) -> dict[str, str]:
    """Eight tops, two of everything else, all active and office-formal."""
    ids = {}
    async with factory() as session:
        rows = (
            [("wool coat", "outer", 4), ("grey sweater", "mid", 3)]
            + [(name, "top", 2) for name in TOPS]
            + [("grey trousers", "bottom", 2), ("chinos", "bottom", 2)]
            + [("brown boots", "shoes", 3), ("sneakers", "shoes", 2)]
        )
        for name, category, warmth in rows:
            row = Garment(
                name=name,
                category=GarmentCategory(category),
                warmth=warmth,
                formality=3,
                seasons=[],
                status=GarmentStatus.ACTIVE,
                tag_attempts=0,
            )
            session.add(row)
            await session.flush()
            session.add(
                GarmentImage(garment_id=row.id, webp=_webp(), width=40, height=30)
            )
            ids[name] = str(row.id)
        await session.commit()
    return ids


async def plan_week(client, start, days):
    return await client.post(
        "/api/closet/week/plan", json={"start": iso(start), "days": days}
    )


def day_top(entry):
    (top,) = tops_of(entry["plan"])
    return top


async def test_seven_days_do_not_repeat_a_top(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        response = await plan_week(client, 0, 7)
    assert response.status_code == 200
    days = response.json()["days"]
    assert [d["day"] for d in days] == [iso(n) for n in range(7)]
    assert {d["state"] for d in days} == {"projected"}
    assert len({day_top(d) for d in days}) == 7
    assert all(d["plan"]["ranked_by"] == "template" for d in days)
    assert await count(sessionmaker_for_test, OutfitPlan) == 7
    assert await count(sessionmaker_for_test, Wear) == 0


async def pin(client, offset, pinned=True):
    return await client.post(
        f"/api/closet/plans/{iso(offset)}/pin", json={"pinned": pinned}
    )


async def test_a_pinned_day_is_kept_and_counts_as_worn(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 3)).json()["days"]
        pinned = await pin(client, 1)
        second = (await plan_week(client, 0, 3)).json()["days"]
    assert pinned.status_code == 200 and pinned.json()["state"] == "pinned"
    assert second[1]["state"] == "pinned"
    assert second[1]["plan"]["lead"] == first[1]["plan"]["lead"]
    assert day_top(second[1]) == day_top(first[1])
    assert day_top(second[2]) != day_top(second[1])
    assert day_top(second[2]) != day_top(second[0])


async def test_a_pinned_day_that_now_repeats_gets_a_note(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 2)).json()["days"]
        await pin(client, 1)
        # Day 0 is planned again with the pinned top the only one it may not
        # keep: force the repeat by pinning day 1 and pinning day 0 to the same
        # top through the stored body.
        async with sessionmaker_for_test() as session:
            row = await session.get(OutfitPlan, (DAY, "office", False))
            other = await session.get(
                OutfitPlan, (DAY + timedelta(days=1), "office", False)
            )
            row.body = {**row.body, "lead": other.body["lead"]}
            row.state = OutfitPlanState.PINNED
            await session.commit()
        again = (await plan_week(client, 0, 2)).json()["days"]
    weekday = DAY.strftime("%A")
    assert again[0]["notes"] == []
    assert again[1]["notes"] == [f"Repeats the top from {weekday}"]
    assert again[1]["plan"]["notes"] == again[1]["notes"]
    assert again[1]["plan"]["lead"] == first[1]["plan"]["lead"]
    assert again[1]["state"] == "pinned"


async def test_start_after_a_day_replans_only_later_unpinned_days(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 4)).json()["days"]
        await pin(client, 2)
        later = (await plan_week(client, 1, 3)).json()["days"]
        async with sessionmaker_for_test() as session:
            day_zero = await session.get(OutfitPlan, (DAY, "office", False))
        zero = day_zero.body
    assert zero["lead"] == first[0]["plan"]["lead"]
    assert [d["day"] for d in later] == [iso(1), iso(2), iso(3)]
    assert later[1]["plan"]["lead"] == first[2]["plan"]["lead"]
    tops = {day_top(d) for d in later} | {day_top(first[0])}
    assert len(tops) == 4  # day 0 counted as worn for the later days


async def test_pin_needs_a_plan_and_a_worn_row_is_409(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        missing = await pin(client, 3)
        await plan_week(client, 0, 1)
        async with sessionmaker_for_test() as session:
            row = await session.get(OutfitPlan, (DAY, "office", False))
            row.state = OutfitPlanState.WORN
            await session.commit()
        worn = await pin(client, 0)
        unworn = await pin(client, 0, False)
    assert missing.status_code == 404
    assert worn.status_code == 409 and unworn.status_code == 409


async def test_unpin_sets_projected_and_the_day_replans(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 0, 1)
        await pin(client, 0)
        off = await pin(client, 0, False)
    assert off.json() == {
        "day": iso(0),
        "occasion": "office",
        "bike": False,
        "state": "projected",
    }


async def test_feedback_applies_to_its_day_only(sessionmaker_for_test):
    ids = await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        base = (await plan_week(client, 0, 3)).json()["days"]
        target = day_top(base[1])
        await client.post(
            "/api/closet/feedback",
            json={"garment_id": target, "kind": "not_today", "day": iso(1)},
        )
        after = (await plan_week(client, 0, 3)).json()["days"]
    assert target in ids.values()
    assert day_top(after[1]) != target
    assert day_top(after[0]) == day_top(base[0])


@pytest.mark.parametrize(
    "start,days",
    [(-1, 1), (15, 1), (12, 4), (0, 0), (0, 8)],
)
async def test_week_range_is_422(sessionmaker_for_test, start, days):
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        response = await plan_week(client, start, days)
    assert response.status_code == 422


async def test_week_routes_are_401_signed_out(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        assert (await plan_week(client, 0, 1)).status_code == 401
        assert (await pin(client, 0)).status_code == 401


async def test_the_seed_skips_past_days_and_worn_days(
    sessionmaker_for_test, monkeypatch
):
    """Past days and worn days are already in `wears`, so seeding them would
    count each wear twice."""
    await seed_week(sessionmaker_for_test)
    seen = []
    real = closet.with_projection

    def spy(pieces, projected, *args):
        seen.append(list(projected))
        return real(pieces, projected, *args)

    monkeypatch.setattr(closet, "with_projection", spy)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        planned = (await plan_week(client, 0, 1)).json()["days"]
        top = day_top(planned[0])
        async with sessionmaker_for_test() as session:
            row = await session.get(OutfitPlan, (DAY, "office", False))
            body = row.body
            row.state = OutfitPlanState.WORN
            # A projected row for yesterday under either bike value, so
            # whichever is effective, only the date rule can exclude it.
            for bike in (True, False):
                session.add(
                    OutfitPlan(
                        day=DAY - timedelta(days=1),
                        occasion="office",
                        bike=bike,
                        body=body,
                    )
                )
            session.add(Wear(garment_id=uuid.UUID(top), worn_on=DAY))
            await session.commit()
        seen.clear()
        response = await plan_week(client, 1, 1)
    assert response.status_code == 200
    assert seen == []  # an empty projection is never applied


async def test_a_worn_day_inside_the_run_is_not_projected(
    sessionmaker_for_test, monkeypatch
):
    await seed_week(sessionmaker_for_test)
    seen = []
    real = closet.with_projection

    def spy(pieces, projected, *args):
        seen.append(list(projected))
        return real(pieces, projected, *args)

    monkeypatch.setattr(closet, "with_projection", spy)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        planned = (await plan_week(client, 0, 1)).json()["days"]
        async with sessionmaker_for_test() as session:
            row = await session.get(OutfitPlan, (DAY, "office", False))
            row.state = OutfitPlanState.WORN
            session.add(Wear(garment_id=uuid.UUID(day_top(planned[0])), worn_on=DAY))
            await session.commit()
        seen.clear()
        response = await plan_week(client, 0, 2)
    days = response.json()["days"]
    assert days[0]["state"] == "worn"
    assert seen == []  # today's wear is read from `wears`, not projected
    assert day_top(days[1]) != day_top(days[0])


async def test_a_pinned_day_repeating_a_worn_day_gets_the_note(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 0, 2)
        await pin(client, 1)
        async with sessionmaker_for_test() as session:
            row = await session.get(OutfitPlan, (DAY, "office", False))
            other = await session.get(
                OutfitPlan, (DAY + timedelta(days=1), "office", False)
            )
            row.body = {**row.body, "lead": other.body["lead"]}
            row.state = OutfitPlanState.WORN
            await session.commit()
        again = (await plan_week(client, 0, 2)).json()["days"]
    assert again[0]["state"] == "worn"
    assert again[1]["notes"] == [f"Repeats the top from {DAY:%A}"]


async def test_a_past_wear_with_no_plan_row_counts_for_the_note(
    sessionmaker_for_test,
):
    ids = await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 1)).json()["days"]
        await pin(client, 0)
        async with sessionmaker_for_test() as session:
            session.add(
                Wear(
                    garment_id=uuid.UUID(day_top(first[0])),
                    worn_on=DAY - timedelta(days=1),
                )
            )
            await session.commit()
        again = (await plan_week(client, 0, 1)).json()["days"]
    assert day_top(first[0]) in ids.values()
    assert again[0]["notes"] == [f"Repeats the top from {(DAY - timedelta(days=1)):%A}"]


async def row_state(factory, occasion, bike=False):
    async with factory() as session:
        row = await session.get(OutfitPlan, (DAY, occasion, bike))
        return None if row is None else (row.state, row.body)


async def test_wore_marks_the_effective_row_worn_and_make_week_keeps_it(
    sessionmaker_for_test,
):
    ids = await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        planned = (await plan_week(client, 0, 1)).json()["days"]
        async with sessionmaker_for_test() as session:
            session.add(
                OutfitPlan(
                    day=DAY,
                    occasion="weekend",
                    bike=False,
                    body={"chip": True},
                )
            )
            await session.commit()
        worn = await client.post(
            "/api/closet/wore",
            json={
                "occasion": "office",
                "bike": False,
                "source": "planned",
                "garments": [
                    {"slot": "top", "id": ids["top 0"]},
                    {"slot": "bottom", "id": ids["chinos"]},
                    {"slot": "shoes", "id": ids["sneakers"]},
                ],
            },
        )
        state, body = await row_state(sessionmaker_for_test, "office")  # pyright: ignore[reportGeneralTypeIssues]
        chip_state, _ = await row_state(sessionmaker_for_test, "weekend")  # pyright: ignore[reportGeneralTypeIssues]
        again = (await plan_week(client, 0, 2)).json()["days"]
        pinned = await pin(client, 0)
    assert worn.status_code == 201
    assert state == OutfitPlanState.WORN
    assert {k: v for k, v in body.items() if k != "worn_garments"} == planned[0]["plan"]
    assert chip_state == OutfitPlanState.PROJECTED
    assert again[0]["state"] == "worn"
    assert again[0]["plan"] == body
    assert pinned.status_code == 409


async def test_wore_with_no_stored_row_creates_none(sessionmaker_for_test):
    ids = await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        worn = await client.post(
            "/api/closet/wore",
            json={
                "occasion": "office",
                "bike": False,
                "source": "planned",
                "garments": [{"slot": "top", "id": ids["top 0"]}],
            },
        )
    assert worn.status_code == 201
    assert await count(sessionmaker_for_test, OutfitPlan) == 0


# --- pinned and worn rows are never overwritten by automatic paths (F1) -------


async def tomorrow_row(factory, offset=1):
    async with factory() as session:
        return await session.get(
            OutfitPlan, (DAY + timedelta(days=offset), "office", False)
        )


async def test_the_nightly_step_never_overwrites_a_pinned_row(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 2)).json()["days"]
        await pin(client, 1)
        job = await client.post("/api/closet/jobs/plan")
    row = await tomorrow_row(sessionmaker_for_test)
    assert job.status_code == 200
    assert row.state == OutfitPlanState.PINNED
    assert row.body["lead"] == first[1]["plan"]["lead"]
    assert row.body == first[1]["plan"]


async def test_today_serves_a_pinned_row_as_it_is(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 1)).json()["days"]
        await pin(client, 0)
        # Turned down since: a projected row would be stale, a pinned one is not.
        await client.post(
            "/api/closet/feedback",
            json={"garment_id": day_top(first[0]), "kind": "not_today"},
        )
        today = (await client.get("/api/closet/today")).json()
    assert today["planned_just_now"] is False
    assert today["plan"] == first[0]["plan"]
    assert (await tomorrow_row(sessionmaker_for_test, 0)).state == (
        OutfitPlanState.PINNED
    )


async def test_today_serves_a_swapped_pinned_row_as_it_is(sessionmaker_for_test):
    """#563: a stored swap is a pinned row whose lead says it was swapped."""
    ids = await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 1)).json()["days"]
        pick = next(
            i for n, i in ids.items() if n.startswith("top") and i != day_top(first[0])
        )
        swapped = await client.post(
            f"/api/closet/plans/{iso(0)}/swap", json={"slot": "top", "garment_id": pick}
        )
        today = (await client.get("/api/closet/today")).json()
    assert swapped.status_code == 200
    assert today["planned_just_now"] is False
    assert today["plan"] == swapped.json()["plan"]
    assert today["plan"]["lead"]["swapped"] is True
    assert (await tomorrow_row(sessionmaker_for_test, 0)).state == (
        OutfitPlanState.PINNED
    )


async def test_today_replans_a_pinned_row_naming_an_inactive_piece(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 1)).json()["days"]
        await pin(client, 0)
        async with sessionmaker_for_test() as session:
            garment = await session.get(Garment, uuid.UUID(day_top(first[0])))
            garment.status = GarmentStatus.PACKED
            await session.commit()
        today = (await client.get("/api/closet/today")).json()
    assert today["planned_just_now"] is True
    assert day_top({"plan": today["plan"]}) != day_top(first[0])
    assert today["plan"]["notes"] == ["Unpinned: a piece is no longer in the closet"]
    row = await tomorrow_row(sessionmaker_for_test, 0)
    assert row.state == OutfitPlanState.PROJECTED


async def test_today_never_replans_or_deletes_a_worn_row(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 1)).json()["days"]
        async with sessionmaker_for_test() as session:
            row = await session.get(OutfitPlan, (DAY, "office", False))
            row.state = OutfitPlanState.WORN
            garment = await session.get(Garment, uuid.UUID(day_top(first[0])))
            garment.status = GarmentStatus.PACKED
            await session.commit()
        today = (await client.get("/api/closet/today")).json()
        only = (await client.get("/api/closet/today?stored_only=true")).json()
    assert today["plan"] == first[0]["plan"] == only["plan"]
    assert (await tomorrow_row(sessionmaker_for_test, 0)).state == (
        OutfitPlanState.WORN
    )


async def test_an_explicit_replan_unpins_the_row(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 0, 1)
        await pin(client, 0)
        replanned = await client.post("/api/closet/plan", json={})
    assert replanned.status_code == 200
    assert (await tomorrow_row(sessionmaker_for_test, 0)).state == (
        OutfitPlanState.PROJECTED
    )


async def test_an_explicit_replan_keeps_a_worn_row_worn(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 0, 1)
        async with sessionmaker_for_test() as session:
            row = await session.get(OutfitPlan, (DAY, "office", False))
            row.state = OutfitPlanState.WORN
            row.body = {**row.body, "worn_garments": ["kept-id"]}
            await session.commit()
        await client.post("/api/closet/plan", json={})
    row = await tomorrow_row(sessionmaker_for_test, 0)
    assert row.state == OutfitPlanState.WORN
    assert row.body["worn_garments"] == ["kept-id"]


async def pack_all(factory, ids):
    async with factory() as session:
        for gid in ids.values():
            garment = await session.get(Garment, uuid.UUID(gid))
            garment.status = GarmentStatus.PACKED
        await session.commit()


async def test_the_stale_delete_spares_a_worn_row(sessionmaker_for_test):
    ids = await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 1)).json()["days"]
        async with sessionmaker_for_test() as session:
            row = await session.get(OutfitPlan, (DAY, "office", False))
            row.state = OutfitPlanState.WORN
            await session.commit()
        await pack_all(sessionmaker_for_test, ids)
        today = (await client.get("/api/closet/today")).json()
    assert today["plan"] == first[0]["plan"]
    assert (await tomorrow_row(sessionmaker_for_test, 0)).state == (
        OutfitPlanState.WORN
    )


async def test_a_pinned_row_with_dead_pieces_and_no_new_lead_is_unpinned_first(
    sessionmaker_for_test,
):
    ids = await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 0, 1)
        await pin(client, 0)
        await pack_all(sessionmaker_for_test, ids)
        today = (await client.get("/api/closet/today")).json()
    assert today["plan"]["lead"] is None
    assert await tomorrow_row(sessionmaker_for_test, 0) is None


# --- Wore records what was worn (F2) -------------------------------------------


def swap_top(lead, top_id):
    garments = [
        {**g, "id": top_id} if g["slot"] == "top" else g for g in lead["garments"]
    ]
    return {**lead, "garments": garments}


async def wore_top(client, ids, name, occasion="office"):
    return await client.post(
        "/api/closet/wore",
        json={
            "occasion": occasion,
            "bike": False,
            "source": "planned",
            "garments": [
                {"slot": "top", "id": ids[name]},
                {"slot": "bottom", "id": ids["chinos"]},
                {"slot": "shoes", "id": ids["sneakers"]},
            ],
        },
    )


async def test_wore_records_worn_garments_and_notes_follow_them(
    sessionmaker_for_test,
):
    ids = await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        planned = (await plan_week(client, 0, 3)).json()["days"]
        lead_top = day_top(planned[0])
        worn_name = next(n for n in TOPS if ids[n] != lead_top)
        await pin(client, 1)
        await pin(client, 2)
        async with sessionmaker_for_test() as session:
            one = await session.get(
                OutfitPlan, (DAY + timedelta(days=1), "office", False)
            )
            two = await session.get(
                OutfitPlan, (DAY + timedelta(days=2), "office", False)
            )
            one.body = {**one.body, "lead": swap_top(one.body["lead"], ids[worn_name])}
            two.body = {**two.body, "lead": swap_top(two.body["lead"], lead_top)}
            await session.commit()
        assert (await wore_top(client, ids, worn_name)).status_code == 201
        row = await tomorrow_row(sessionmaker_for_test, 0)
        again = (await plan_week(client, 0, 3)).json()["days"]
    assert row.state == OutfitPlanState.WORN
    assert row.body["worn_garments"] == [
        ids[worn_name],
        ids["chinos"],
        ids["sneakers"],
    ]
    assert row.body["lead"] == planned[0]["plan"]["lead"]  # body otherwise as planned
    weekday = DAY.strftime("%A")
    assert again[1]["notes"] == [f"Repeats the top from {weekday}"]
    assert again[2]["notes"] == []  # the lead A was not worn


async def test_wore_marks_the_override_flipped_row(sessionmaker_for_test):
    ids = await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 0, 1)  # the office row
        await client.put(f"/api/closet/days/{iso(0)}", json={"occasion": "weekend"})
        await plan_week(client, 0, 1)  # the weekend row
        worn = await wore_top(client, ids, "top 0", occasion="office")
    assert worn.status_code == 201
    async with sessionmaker_for_test() as session:
        weekend = await session.get(OutfitPlan, (DAY, "weekend", False))
        office = await session.get(OutfitPlan, (DAY, "office", False))
    assert weekend.state == OutfitPlanState.WORN
    assert ids["top 0"] in weekend.body["worn_garments"]
    assert office.state == OutfitPlanState.PROJECTED
    assert "worn_garments" not in office.body


# --- changing an override moves the day's effective row (F3) -------------------


async def test_override_change_unpins_the_old_pinned_row(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await plan_week(client, 1, 1)
        await pin(client, 1)
        put = await client.put(
            f"/api/closet/days/{iso(1)}", json={"occasion": "weekend"}
        )
        same = await client.put(f"/api/closet/days/{iso(2)}", json={"bike": False})
    assert put.status_code == 200 and put.json()["unpinned"] is True
    assert same.json()["unpinned"] is False
    assert (
        await tomorrow_row(sessionmaker_for_test)
    ).state == OutfitPlanState.PROJECTED


async def test_delete_override_unpins_the_old_pinned_row(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await client.put(f"/api/closet/days/{iso(1)}", json={"occasion": "weekend"})
        await plan_week(client, 1, 1)
        await pin(client, 1)
        cleared = await client.delete(f"/api/closet/days/{iso(1)}")
    assert cleared.status_code == 204
    async with sessionmaker_for_test() as session:
        row = await session.get(OutfitPlan, (DAY + timedelta(days=1), "weekend", False))
    assert row.state == OutfitPlanState.PROJECTED


async def test_changing_a_worn_days_override_is_409(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await client.put(f"/api/closet/days/{iso(1)}", json={"occasion": "weekend"})
        await plan_week(client, 1, 1)
        async with sessionmaker_for_test() as session:
            row = await session.get(
                OutfitPlan, (DAY + timedelta(days=1), "weekend", False)
            )
            row.state = OutfitPlanState.WORN
            await session.commit()
        put = await client.put(
            f"/api/closet/days/{iso(1)}", json={"occasion": "office"}
        )
        delete = await client.delete(f"/api/closet/days/{iso(1)}")
        same = await client.put(
            f"/api/closet/days/{iso(1)}", json={"occasion": "weekend"}
        )
    assert put.status_code == 409 and delete.status_code == 409
    assert put.json()["detail"] == "This day is already worn"
    assert same.status_code == 200  # the effective row is unchanged


# --- pinned rows naming dead pieces, and the look-ahead (F4, F5) ----------------


async def test_a_kept_pinned_row_with_an_inactive_piece_is_planned_again(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 3)).json()["days"]
        await pin(client, 1)
        async with sessionmaker_for_test() as session:
            garment = await session.get(Garment, uuid.UUID(day_top(first[1])))
            garment.status = GarmentStatus.PACKED
            await session.commit()
        again = (await plan_week(client, 0, 3)).json()["days"]
    assert again[1]["state"] == "projected"
    assert day_top(again[1]) != day_top(first[1])
    note = "Unpinned: a piece is no longer in the closet"
    assert again[1]["notes"] == [note] and again[1]["plan"]["notes"] == [note]
    assert (await tomorrow_row(sessionmaker_for_test)).state == (
        OutfitPlanState.PROJECTED
    )


async def test_a_worn_row_with_an_inactive_piece_is_kept(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 1)).json()["days"]
        async with sessionmaker_for_test() as session:
            row = await session.get(OutfitPlan, (DAY, "office", False))
            row.state = OutfitPlanState.WORN
            garment = await session.get(Garment, uuid.UUID(day_top(first[0])))
            garment.status = GarmentStatus.PACKED
            await session.commit()
        again = (await plan_week(client, 0, 1)).json()["days"]
    assert again[0]["state"] == "worn"
    assert again[0]["plan"]["lead"] == first[0]["plan"]["lead"]


async def test_earlier_days_leave_a_later_pinned_top_alone(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 5)).json()["days"]
        # The pinned Friday holds the top Monday would otherwise pick.
        mondays_top = day_top(first[0])
        await pin(client, 4)
        async with sessionmaker_for_test() as session:
            row = await session.get(
                OutfitPlan, (DAY + timedelta(days=4), first[4]["occasion"], False)
            )
            row.body = {**row.body, "lead": swap_top(row.body["lead"], mondays_top)}
            await session.commit()
        again = (await plan_week(client, 0, 5)).json()["days"]
    assert mondays_top not in {day_top(d) for d in again[:4]}
    assert day_top(again[4]) == mondays_top
    assert again[4]["notes"] == []
    assert len({day_top(d) for d in again}) == 5


async def test_the_reserve_gives_way_when_it_would_leave_no_lead(
    sessionmaker_for_test,
):
    ids = await seed_week(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        for name in TOPS[4:]:
            garment = await session.get(Garment, uuid.UUID(ids[name]))
            garment.status = GarmentStatus.PACKED
        await session.commit()
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 4)).json()["days"]
        reserved = day_top(first[3])
        async with sessionmaker_for_test() as session:
            session.add(
                OutfitPlan(
                    day=DAY + timedelta(days=4),
                    occasion="weekend",
                    bike=False,
                    state=OutfitPlanState.PINNED,
                    body={
                        **first[3]["plan"],
                        "day": iso(4),
                        "occasion": "weekend",
                    },
                )
            )
            await session.commit()
        again = (await plan_week(client, 0, 5)).json()["days"]
    assert all(d["plan"]["lead"] is not None for d in again)
    assert reserved in {day_top(d) for d in again[:4]}  # the only fit left
    assert day_top(again[4]) == reserved
    assert again[4]["notes"] and again[4]["notes"][0].startswith("Repeats the top")
    assert await count(sessionmaker_for_test, OutfitPlan) == 5


# --- the override feeds the nightly step and the re-plan (F6), the lock (F8) ----


async def test_an_override_changes_the_nightly_chip_and_the_replan_default(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        await client.put(f"/api/closet/days/{iso(1)}", json={"occasion": "weekend"})
        await client.put(f"/api/closet/days/{iso(0)}", json={"occasion": "weekend"})
        job = (await client.post("/api/closet/jobs/plan")).json()
        replanned = (await client.post("/api/closet/plan", json={})).json()
    assert job["occasion"] == "weekend"
    assert job["plans"][0]["occasion"] == "weekend"
    assert replanned["defaults"]["occasion"] == "weekend"
    assert replanned["plan"]["occasion"] == "weekend"


async def test_the_week_route_is_409_while_a_job_holds_the_lock(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    lock = asyncio.Lock()
    app = FastAPI()
    install_today(app, sessionmaker_for_test, lock=lock, today=lambda: DAY)

    @app.middleware("http")
    async def _sign_in(request, call_next):
        request.session["user"] = {"sub": "1", "email": "admin@example.com"}
        return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        async with lock:
            busy = await plan_week(client, 0, 1)
        free = await plan_week(client, 0, 1)
    assert busy.status_code == 409
    assert busy.json()["detail"] == "Planning is already running"
    assert free.status_code == 200
    assert await count(sessionmaker_for_test, OutfitPlan) == 1


# --- laundry (#829) ----------------------------------------------------------


async def _hamper(factory, garment_id):
    async with factory() as session:
        garment = await session.get(Garment, uuid.UUID(garment_id))
        garment.in_hamper_since = datetime(2026, 11, 9, 20, tzinfo=UTC)
        await session.commit()


async def test_today_unpins_a_pinned_row_with_a_hamper_piece_with_its_own_note(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 1)).json()["days"]
        await pin(client, 0)
        await _hamper(sessionmaker_for_test, day_top(first[0]))
        today = (await client.get("/api/closet/today")).json()
    assert today["planned_just_now"] is True
    assert day_top({"plan": today["plan"]}) != day_top(first[0])
    assert today["plan"]["notes"] == ["Unpinned: a piece is in the wash"]
    row = await tomorrow_row(sessionmaker_for_test, 0)
    assert row.state == OutfitPlanState.PROJECTED


async def test_today_replans_a_projected_row_with_a_hamper_piece(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 1)).json()["days"]
        await _hamper(sessionmaker_for_test, day_top(first[0]))
        today = (await client.get("/api/closet/today")).json()
    assert today["planned_just_now"] is True
    assert day_top({"plan": today["plan"]}) != day_top(first[0])
    assert "notes" not in today["plan"] or not today["plan"]["notes"]


async def test_the_week_leaves_a_pinned_hamper_day_pinned(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 3)).json()["days"]
        await pin(client, 1)
        await _hamper(sessionmaker_for_test, day_top(first[1]))
        again = (await plan_week(client, 0, 3)).json()["days"]
    assert again[1]["state"] == "pinned"
    assert day_top(again[1]) == day_top(first[1])
    assert (await tomorrow_row(sessionmaker_for_test)).state == (OutfitPlanState.PINNED)


async def test_wore_this_still_accepts_a_hamper_piece(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    await _hamper(sessionmaker_for_test, ids["navy oxford"])
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        response = await client.post(
            "/api/closet/wore",
            json={
                "occasion": "office",
                "bike": False,
                "source": "planned",
                "garments": [
                    {"slot": "top", "id": ids["navy oxford"]},
                    {"slot": "bottom", "id": ids["chinos"]},
                ],
            },
        )
    assert response.status_code == 201
    async with sessionmaker_for_test() as session:
        garment = await session.get(Garment, uuid.UUID(ids["navy oxford"]))
    assert garment.in_hamper_since is not None  # wearing does not wash it


def _alternative_only_piece(plan):
    lead = {g["id"] for g in plan["lead"]["garments"]}
    return next(
        g["id"]
        for alt in plan["alternatives"]
        for g in alt["garments"]
        if g["id"] not in lead
    )


async def test_today_keeps_a_pinned_row_whose_only_hamper_piece_is_an_alternative(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        first = (await plan_week(client, 0, 1)).json()["days"]
        await pin(client, 0)
        await _hamper(sessionmaker_for_test, _alternative_only_piece(first[0]["plan"]))
        today = (await client.get("/api/closet/today")).json()
    assert today["planned_just_now"] is False
    assert day_top({"plan": today["plan"]}) == day_top(first[0])
    assert (await tomorrow_row(sessionmaker_for_test, 0)).state == (
        OutfitPlanState.PINNED
    )
