"""The week snapshot (#982): each derivation equals the loader it replaces, for
every day of a 14-day range, on a real database, and the load runs at most
eight statements."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time, timedelta

import pytest
from sqlalchemy import event, select, update

import weather
from closet import domain as closet
from closet import snapshot as closet_snapshot
from closet import today_routes as closet_today_routes
from closet.routes import derived_dirty
from closet.snapshot import ClosetSnapshot, load_snapshot, window_of
from models import (
    ClosetDayOverride,
    ClosetProfile,
    Garment,
    GarmentCategory,
    GarmentFeedback,
    GarmentFeedbackKind,
    GarmentImage,
    GarmentStatus,
    Outfit,
    OutfitGarment,
    OutfitPlan,
    OutfitPlanQueue,
    OutfitPlanState,
    OutfitSource,
    Wear,
    WeatherHour,
)
from tests.test_closet_today import DAY, _webp
from tests.test_closet_week import iso, seed_week, tops_of
from tests.test_closet_week_edit import (
    edit_client,
    edit_row,
    follow_setup,
    make_wednesday_change,
    packed_piece,
    put_top,
    queue_of,
    row_on,
    week,
    with_top,
)

pytestmark = pytest.mark.asyncio

# The range spans the 2026-11-01 fall-back, so one day is 25 hours long.
FIRST = date(2026, 10, 28)
DAYS = 14
LAST = FIRST + timedelta(days=DAYS - 1)
WINDOW = 28  # repeat_outfit_weeks 5 = 35 days, capped at 28
HISTORY_SINCE = FIRST - timedelta(days=35)
KEYS = [("office", False), ("office", True), ("weekend", False), ("weekend", True)]
CATEGORY = GarmentCategory


def off(n: int) -> date:
    return FIRST + timedelta(days=n)


def days():
    return [off(n) for n in range(DAYS)]


async def seed(factory) -> dict[str, uuid.UUID]:
    ids: dict[str, uuid.UUID] = {}
    async with factory() as session:
        session.add(
            ClosetProfile(
                id=1,
                repeat_top_days=5,
                repeat_outfit_weeks=5,
                wears_before_wash={"top": 2, "bottom": 3},
            )
        )

        def garment(key, category, status=GarmentStatus.ACTIVE, **fields):
            row = Garment(
                category=CATEGORY(category) if category else None,
                status=status,
                tag_attempts=0,
                seasons=[],
                **fields,
            )
            session.add(row)
            return key, row

        rows = [
            garment("t1", "top", name="oxford", last_washed_on=off(-10)),
            garment("t2", "top", name="tee", last_washed_on=off(-7)),
            garment("t3", "top", GarmentStatus.PACKED, name="packed polo"),
            garment("tsold", "top", GarmentStatus.GONE, name="sold shirt"),
            garment("tun", None, GarmentStatus.UNTAGGED, name="untagged"),
            garment("b1", "bottom", name="chinos"),
            garment("b2", "bottom", name="jeans"),
            garment("s1", "shoes", name="boots"),
            garment("s2", "shoes"),
            garment("s3", "shoes", name="loafers"),
            garment(
                "o1", "outer", name=None, color_name="navy", subtype="coat", warmth=4
            ),
        ]
        await session.flush()
        for key, row in rows:
            ids[key] = row.id
        for key in ("t1", "b1", "o1"):
            session.add(
                GarmentImage(garment_id=ids[key], webp=_webp(), width=40, height=30)
            )

        # wears: before the history, at the 30-day edge, after a wash, future
        wears = {
            "t1": [-40, -20, -10, -5, 2],  # -10 is its last_washed_on
            "t2": [-60, -31, -30, -29, -6],
            "t3": [-8, -2],
            "tsold": [-9, -3, -2],
            "tun": [-1],
            "b1": [-5, -4, -3],
            "b2": [-8, -6, -1],
            "s1": [-5],
            "s3": [-45],  # its only wear is before history: wear_before alone
        }
        for key, offsets in wears.items():
            for n in offsets:
                session.add(Wear(garment_id=ids[key], worn_on=off(n)))

        def outfit(n, occasion, bike, not_this, members):
            row = Outfit(
                worn_on=off(n),
                occasion=occasion,
                bike=bike,
                source=OutfitSource.PLANNED,
                not_this=not_this,
            )
            session.add(row)
            return row, members

        made = [
            outfit(-5, "office", False, None, [("top", "t1"), ("bottom", "b1")]),
            outfit(-6, "office", False, None, []),  # no garments, loose wears
            outfit(-8, "office", False, None, [("top", "t3"), ("bottom", "b2")]),
            outfit(-3, "office", False, "too hot", [("top", "t2"), ("shoes", "s1")]),
            outfit(0, "office", False, None, [("top", "t2"), ("outer", "o1")]),
            outfit(1, "office", False, "too hot", [("top", "t2"), ("bottom", "b2")]),
            outfit(1, "office", True, "meh", [("top", "t1"), ("bottom", "b1")]),
            outfit(1, "office", False, "dull", [("top", "t1"), ("bottom", "b2")]),
            outfit(-50, "office", False, None, [("top", "t1")]),  # before history
        ]
        await session.flush()
        for row, members in made:
            for slot, key in members:
                session.add(
                    OutfitGarment(
                        outfit_id=row.id, garment_id=ids[key], slot=CATEGORY(slot)
                    )
                )

        # Feedback of every kind, all written in one transaction (one created_at).
        def feedback(key, kind, day=None, occasion=None):
            session.add(
                GarmentFeedback(
                    garment_id=ids[key], kind=kind, day=day, occasion=occasion
                )
            )

        K = GarmentFeedbackKind
        feedback("t1", K.NOT_TODAY, off(1))
        feedback("t2", K.TOO_COLD, off(2))
        feedback("b1", K.TOO_WARM, off(2))
        feedback("b2", K.NEVER_FOR_OCCASION, occasion="office")
        feedback("t2", K.NEVER_FOR_OCCASION, occasion="weekend")
        feedback("t3", K.NOT_TODAY, off(1))  # packed: not in force
        feedback("tsold", K.NOT_TODAY, off(1))
        feedback("o1", K.NOT_TODAY, off(3))  # label from colour and subtype
        feedback("s2", K.NOT_TODAY, off(3))  # "unnamed piece"
        feedback("t2", K.NOT_TODAY, off(-3))  # before the range

        # Hours: an older gridpoint, and the latest one across the DST change.
        now = datetime.now(UTC)
        start = datetime.combine(off(-1), time(), weather.DENVER_TZ).astimezone(UTC)
        for i in range((DAYS + 3) * 24 + 2):
            session.add(
                WeatherHour(
                    gridpoint="NEW/2,2",
                    starts_at=start + timedelta(hours=i),
                    temp_f=i % 90,
                    precip_pct=None if i % 3 == 0 else i % 100,
                    wind_mph=i % 20,
                    short=f"hour {i}",
                    fetched_at=now - timedelta(days=1),
                )
            )
        for i in range(48):
            session.add(
                WeatherHour(
                    gridpoint="OLD/1,1",
                    starts_at=start + timedelta(hours=i),
                    temp_f=-5,
                    precip_pct=0,
                    wind_mph=1,
                    short="old",
                    fetched_at=now - timedelta(days=2),
                )
            )

        for n, occasion, bike in [
            (-3, "weekend", None),
            (2, None, True),
            (-40, "x", None),
        ]:
            session.add(ClosetDayOverride(day=off(n), occasion=occasion, bike=bike))

        P, J, W = (
            OutfitPlanState.PINNED,
            OutfitPlanState.PROJECTED,
            OutfitPlanState.WORN,
        )
        plans = [
            (-29, "office", False, J),
            (-28, "office", False, J),
            (-5, "office", False, J),
            (-5, "weekend", True, P),
            (1, "office", False, P),
            (1, "weekend", False, P),
            (3, "office", True, W),
            (3, "office", False, J),
            (13, "office", False, P),
            (30, "weekend", True, P),
            (60, "office", False, P),
        ]
        for n, occasion, bike, state in plans:
            session.add(
                OutfitPlan(
                    day=off(n),
                    occasion=occasion,
                    bike=bike,
                    body={"lead": None, "n": n},
                    state=state,
                )
            )
        await session.commit()
    return ids


def recorder(factory):
    seen: list[str] = []
    engine = factory.kw["bind"].sync_engine

    def record(conn, cursor, statement, *_):
        seen.append(statement)

    event.listen(engine, "before_cursor_execute", record)
    return seen, lambda: event.remove(engine, "before_cursor_execute", record)


async def loaded(factory) -> ClosetSnapshot:
    async with factory() as session:
        return await load_snapshot(session, FIRST, LAST)


def plan_view(row):
    return None if row is None else (row.state, row.queue_state, row.body)


def outfits_view(found):
    return sorted((d, sorted(slots)) for d, slots in found)


def history_view(found):
    return sorted((p.day, sorted(p.garment_ids), sorted(p.outfit_key)) for p in found)


# --- the load ---------------------------------------------------------------


async def test_the_load_runs_at_most_eight_statements(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    seen, stop = recorder(sessionmaker_for_test)
    try:
        snapshot = await loaded(sessionmaker_for_test)
    finally:
        stop()
    assert 0 < len(seen) <= 8, seen
    assert (snapshot.window, snapshot.history_since) == (WINDOW, HISTORY_SINCE)


async def test_an_empty_closet_loads_and_answers_empty(sessionmaker_for_test):
    seen, stop = recorder(sessionmaker_for_test)
    try:
        snapshot = await loaded(sessionmaker_for_test)
    finally:
        stop()
    assert len(seen) <= 8
    assert snapshot.window == window_of(snapshot.profile) == 21
    assert snapshot.history_since == FIRST - timedelta(days=30)
    assert snapshot.wear_stats(FIRST) == {}
    assert snapshot.dirty_ids() == set()
    assert snapshot.feedback_for(FIRST) == []
    assert snapshot.hours_for(FIRST) == []
    assert snapshot.worn_history(FIRST - timedelta(days=5), LAST) == []
    assert snapshot.plan(FIRST, "office", False) is None


async def test_the_constants_match_the_routes():
    assert closet_snapshot.WEARS_WINDOW_DAYS == closet_today_routes.WEARS_WINDOW_DAYS
    assert closet_snapshot.WEEK_LOOKBACK_MAX == closet_today_routes.WEEK_LOOKBACK_MAX
    for top, weeks in [(5, 3), (3, 1), (40, 1), (1, 10), (7, 4)]:
        profile = {"repeat_top_days": top, "repeat_outfit_weeks": weeks}
        assert window_of(profile) == closet_today_routes._window(profile)


# --- parity, for every day --------------------------------------------------


async def test_pieces_and_the_hamper_match_load_pieces(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as a, sessionmaker_for_test() as b:
        snap = await load_snapshot(a, FIRST, LAST)
        every = list((await b.scalars(select(Garment))).all())
        dirty = await derived_dirty(b, every)
        assert snap.dirty_ids() == dirty and len(dirty) == 4  # t1, t3, b1, b2
        for day in days():
            pieces, rows, photos = await closet_today_routes.load_pieces(b, day)
            stats = snap.wear_stats(day)
            mine = snap.rows()
            assert {str(i) for i in mine} == set(rows)
            assert {str(i) for i in snap.photos & set(mine)} == photos
            built = [
                closet_today_routes._piece(
                    row, *stats.get(gid, (None, 0)), dirty=gid in snap.dirty_ids()
                )
                for gid, row in mine.items()
            ]
            assert sorted(built, key=lambda p: p.id) == sorted(
                pieces, key=lambda p: p.id
            )


async def test_feedback_and_hours_match(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as a, sessionmaker_for_test() as b:
        snap = await load_snapshot(a, FIRST, LAST)
        for day in days():
            for occasion in (None, "office", "weekend"):
                want = await closet_today_routes.feedback_in_force(b, day, occasion)
                got = snap.feedback_for(day, occasion)
                assert [(r.id, r.kind, r.day, r.occasion, n) for r, n in got] == [
                    (r.id, r.kind, r.day, r.occasion, n) for r, n in want
                ]
            assert snap.hours_for(day) == await weather.hours_for_day(b, day)
        names = {name for _, name in snap.feedback_for(off(3))}
        assert {"navy coat", "unnamed piece"} <= names
        assert len(snap.hours_for(off(4))) == 25  # the fall-back day
        assert all(h.temp_f != -5 for h in snap.hours_for(off(0)))  # the latest grid


async def test_outfits_wears_and_declined_match(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as a, sessionmaker_for_test() as b:
        snap = await load_snapshot(a, FIRST, LAST)
        spans = [(HISTORY_SINCE, LAST)]
        for day in days():
            spans += [
                (day - timedelta(days=WINDOW), day - timedelta(days=1)),
                (day - timedelta(days=30), day),
            ]
        for since, until in spans:
            assert outfits_view(snap.worn_outfits(since, until)) == outfits_view(
                await closet_today_routes.worn_outfits(b, since, until)
            )
            assert history_view(snap.worn_history(since, until)) == history_view(
                await closet_today_routes.worn_history(b, since, until)
            )
        for day in [off(n) for n in range(-35, DAYS)]:
            if day < HISTORY_SINCE:
                continue
            for occasion, bike in KEYS:
                assert snap.declined(day, occasion, bike) == (
                    await closet_today_routes.declined_today(b, day, occasion, bike)
                )
        # The day with an empty outfit takes the loose wears; the sold piece counts.
        loose = snap.worn_history(off(-6), off(-6))
        assert len(loose) == 1 and len(loose[0].garment_ids) == 2
        sold = snap.worn_history(off(-9), off(-9))
        assert len(sold) == 1 and len(sold[0].garment_ids) == 1


async def test_overrides_and_plans_match(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as a, sessionmaker_for_test() as b:
        snap = await load_snapshot(a, FIRST, LAST)
        for n in range(-WINDOW, DAYS):
            want = await closet_today_routes.load_override(b, off(n))
            got = snap.override(off(n))
            assert (got and (got.occasion, got.bike)) == (
                want and (want.occasion, want.bike)
            )
        for n in range(-WINDOW, DAYS + WINDOW):
            for occasion, bike in KEYS:
                want = await b.get(OutfitPlan, (off(n), occasion, bike))
                assert plan_view(snap.plan(off(n), occasion, bike)) == plan_view(want)


async def test_pinned_plans_active_ids_and_categories_match(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as a, sessionmaker_for_test() as b:
        snap = await load_snapshot(a, FIRST, LAST)
        for day in days():
            # Mirrors `_later_pinned_tops`' select in closet.today_routes.
            want = await b.scalars(
                select(OutfitPlan).where(
                    OutfitPlan.state == OutfitPlanState.PINNED,
                    OutfitPlan.day > day,
                    OutfitPlan.day <= day + timedelta(days=WINDOW),
                )
            )
            got = snap.pinned_plans(day, day + timedelta(days=WINDOW))
            assert sorted((r.day, r.occasion, r.bike) for r in got) == sorted(
                (r.day, r.occasion, r.bike) for r in want
            )
        asked = set(ids.values()) | {uuid.uuid4()}
        # Mirrors the router's `active_ids`.
        want_active = set(
            await b.scalars(
                select(Garment.id).where(
                    Garment.id.in_(asked), Garment.status == GarmentStatus.ACTIVE
                )
            )
        )
        assert snap.active_ids(asked) == want_active
        assert ids["tun"] not in want_active and ids["t3"] not in want_active
        # Mirrors `_body_day`'s category select, with its `c is not None` filter.
        repeated = [*ids.values(), *ids.values(), uuid.uuid4()]
        rows = (
            await b.execute(
                select(Garment.id, Garment.category).where(Garment.id.in_(repeated))
            )
        ).all()
        want_cat = {i: c for i, c in rows if c is not None}
        got_cat = snap.categories(repeated)
        assert dict(got_cat) == want_cat and len(got_cat) == len(want_cat)
        assert ids["tun"] not in want_cat and ids["tsold"] in want_cat


# --- keeping the plan rows current, and the guards --------------------------


async def test_set_plan_and_drop_plan(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    snap = await loaded(sessionmaker_for_test)
    key = (off(5), "office", False)
    assert snap.plan(*key) is None
    row = OutfitPlan(
        day=key[0],
        occasion=key[1],
        bike=key[2],
        body={},
        state=OutfitPlanState.PINNED,
    )
    snap.set_plan(row)
    assert snap.plan(*key) is row
    assert row in snap.pinned_plans(off(4), off(5))
    snap.drop_plan(key)
    snap.drop_plan(key)  # absent is fine
    assert snap.plan(*key) is None
    assert row not in snap.pinned_plans(off(4), off(5))


async def test_a_day_outside_what_was_loaded_raises(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    snap = await loaded(sessionmaker_for_test)
    for call in (
        lambda: snap.wear_stats(off(-1)),
        lambda: snap.wear_stats(off(DAYS)),
        lambda: snap.feedback_for(off(-1)),
        lambda: snap.hours_for(off(DAYS)),
        lambda: snap.worn_outfits(HISTORY_SINCE - timedelta(days=1), LAST),
        lambda: snap.worn_history(FIRST, LAST + timedelta(days=1)),
        lambda: snap.declined(off(-36), "office", False),
        lambda: snap.override(off(-WINDOW - 1)),
        lambda: snap.plan(off(-WINDOW - 1), "office", False),
        lambda: snap.pinned_plans(off(0), off(DAYS + WINDOW + 1)),
    ):
        with pytest.raises(ValueError):
            call()


async def test_a_reload_refreshes_rows_the_session_already_holds(
    sessionmaker_for_test,
):
    await seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as a, sessionmaker_for_test() as b:
        first = await load_snapshot(a, FIRST, LAST)
        row = first.plan(off(1), "office", False)
        assert row is not None and row.state == OutfitPlanState.PINNED
        edit = await b.get(OutfitPlan, (off(1), "office", False))
        assert edit is not None
        edit.state = OutfitPlanState.WORN
        await b.commit()
        again = await load_snapshot(a, FIRST, LAST)
        row = again.plan(off(1), "office", False)
        assert row is not None and row.state == OutfitPlanState.WORN


# --- the readers that take a snapshot (#982) ---------------------------------


def router_for(factory):
    return closet_today_routes.create_closet_today_router(factory, today=lambda: FIRST)


def without_planned_at(body):
    return {k: v for k, v in body.items() if k != "planned_at"}


async def test_pieces_from_equals_load_pieces(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as a, sessionmaker_for_test() as b:
        snap = await load_snapshot(a, FIRST, LAST)
        for day in days():
            pieces, rows, photos = await closet_today_routes.load_pieces(b, day)
            mine = closet_today_routes.pieces_from(snap, day)
            assert sorted(mine[0], key=lambda p: p.id) == sorted(
                pieces, key=lambda p: p.id
            )
            assert {k: r.id for k, r in mine[1].items()} == {
                k: r.id for k, r in rows.items()
            }
            assert mine[2] == photos
            assert all(isinstance(k, str) for k in mine[1]) and photos


async def test_pieces_from_an_empty_closet(sessionmaker_for_test):
    snap = await loaded(sessionmaker_for_test)
    assert closet_today_routes.pieces_from(snap, FIRST) == ([], {}, set())


async def test_make_plan_with_a_snapshot_equals_make_plan_without(
    sessionmaker_for_test,
):
    ids = await seed(sessionmaker_for_test)
    router = router_for(sessionmaker_for_test)
    make_plan = router.make_plan  # type: ignore[attr-defined]
    plan_reserved = router.plan_reserved  # type: ignore[attr-defined]
    projected = [
        closet.ProjectedDay(
            off(n), frozenset({str(ids["t2"])}), frozenset({str(ids["t2"])})
        )
        for n in (-2, -1)
    ]
    variants = [
        {},
        {"projected": projected},
        {"reserved": frozenset({str(ids["t1"])})},
        {"projected": projected, "reserved": frozenset({str(ids["t1"])})},
        {"lock_id": str(ids["t2"])},
        {"lock_id": str(ids["t1"]), "projected": projected},
    ]
    leads = 0
    async with sessionmaker_for_test() as a, sessionmaker_for_test() as b:
        snap = await load_snapshot(a, FIRST, LAST)
        for n in range(7):
            for occasion, bike in KEYS:
                for extra in variants:
                    want = await make_plan(
                        b, off(n), occasion, bike, use_model=False, **extra
                    )
                    seen, stop = recorder(sessionmaker_for_test)
                    try:
                        got = await make_plan(
                            b,
                            off(n),
                            occasion,
                            bike,
                            use_model=False,
                            snapshot=snap,
                            **extra,
                        )
                    finally:
                        stop()
                    assert seen == []
                    assert without_planned_at(got) == without_planned_at(want)
                    leads += got["lead"] is not None
        assert leads > 30
        # plan_reserved forwards the snapshot
        want = await plan_reserved(
            b,
            off(2),
            "office",
            False,
            reserved=frozenset({str(ids["t1"])}),
            use_model=False,
        )
        seen, stop = recorder(sessionmaker_for_test)
        try:
            got = await plan_reserved(
                b,
                off(2),
                "office",
                False,
                reserved=frozenset({str(ids["t1"])}),
                use_model=False,
                snapshot=snap,
            )
        finally:
            stop()
        assert seen == []
        assert (without_planned_at(got[0]), got[1]) == (
            without_planned_at(want[0]),
            want[1],
        )


async def test_make_plan_with_a_snapshot_refuses_the_model(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    make_plan = router_for(sessionmaker_for_test).make_plan  # type: ignore[attr-defined]
    async with sessionmaker_for_test() as session:
        snap = await load_snapshot(session, FIRST, LAST)
        with pytest.raises(ValueError, match="rules-only"):
            await make_plan(session, FIRST, "office", False, snapshot=snap)
        with pytest.raises(ValueError, match="rules-only"):
            await make_plan(
                session, FIRST, "office", False, use_model=True, snapshot=snap
            )


async def test_body_day_and_names_inactive_match_with_a_snapshot(
    sessionmaker_for_test,
):
    ids = await seed(sessionmaker_for_test)
    router = router_for(sessionmaker_for_test)
    body_day = router.body_day  # type: ignore[attr-defined]
    names_inactive = router.names_inactive  # type: ignore[attr-defined]
    ghost = str(uuid.uuid4())
    worn = [str(ids[k]) for k in ("t1", "b1", "tun", "t3", "tsold", "o1", "t1")] + [
        ghost
    ]
    async with sessionmaker_for_test() as a, sessionmaker_for_test() as b:
        snap = await load_snapshot(a, FIRST, LAST)
        body = {"worn_garments": worn}
        want = await body_day(b, off(1), body)
        seen, stop = recorder(sessionmaker_for_test)
        try:
            got = await body_day(b, off(1), body, snap)
        finally:
            stop()
        assert seen == [] and got == want
        assert want[0] is not None and want[1] == {
            str(ids["t1"]),
            str(ids["t3"]),
            str(ids["tsold"]),
        }
        # a lead is read from the body, with or without
        lead = {"lead": {"garments": [{"id": str(ids["t1"]), "slot": "top"}]}}
        assert await body_day(b, off(1), lead, snap) == await body_day(b, off(1), lead)

        def plan(*keys):
            outfit = {"garments": [{"id": str(ids[k]), "slot": "top"} for k in keys]}
            return {"lead": outfit, "alternatives": []}

        for plan_body in (
            plan("t1", "b1"),
            plan("t1", "t3"),
            plan("t1", "tsold"),
            plan("tun"),
            {"lead": None, "alternatives": None},
            {"lead": {"garments": [{"id": "not-a-uuid"}]}},
            {"lead": {"garments": [{"id": ghost}]}},
        ):
            want_stale = await names_inactive(b, plan_body)
            seen, stop = recorder(sessionmaker_for_test)
            try:
                got_stale = await names_inactive(b, plan_body, snap)
            finally:
                stop()
            assert got_stale == want_stale and seen == []


async def test_facts_from_matches_week_facts(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    router = router_for(sessionmaker_for_test)
    read_row = router.read_row  # type: ignore[attr-defined]
    week_facts = router.week_facts  # type: ignore[attr-defined]
    facts_from = router.facts_from  # type: ignore[attr-defined]
    ghost = str(uuid.uuid4())
    names = ["t1", "t2", "t3", "tsold", "tun", "b1", "b2", "s1", "s2", "o1", "s3"]
    states = [
        OutfitPlanState.PROJECTED,
        OutfitPlanState.PINNED,
        OutfitPlanState.WORN,
    ]
    rows = []
    for i, n in enumerate(range(DAYS)):
        for j, (occasion, bike) in enumerate(KEYS):
            member = [names[(i + j) % len(names)], names[(i * 3 + j + 1) % len(names)]]
            garments: list[dict[str, str | bool]] = [
                {"id": str(ids[k]), "slot": "top"} for k in member
            ]
            if (i + j) % 5 == 0:
                garments.append({"id": ghost, "slot": "top"})
            if (i + j) % 7 == 0:
                garments.append(
                    {
                        "id": closet_today_routes.TRANSIENT_ID,
                        "slot": "top",
                        "transient": True,
                    }
                )
            body = {
                "lead": {"garments": garments},
                "alternatives": [{"garments": garments[:1]}],
                "lock": str(ids["t1"]) if i % 4 == 0 else None,
            }
            if (i + j) % 11 == 0:
                body = {"lead": None, "alternatives": None}
            rows.append(
                (
                    off(n),
                    occasion,
                    OutfitPlan(
                        day=off(n),
                        occasion=occasion,
                        bike=bike,
                        body=body,
                        state=states[(i + j) % 3],
                        queue_state=OutfitPlanQueue.NONE,
                        queue_attempts=0,
                    ),
                )
            )
    plan_rows = [row for _, _, row in rows] + [None]
    async with sessionmaker_for_test() as a, sessionmaker_for_test() as b:
        snap = await load_snapshot(a, FIRST, LAST)
        theirs = await week_facts(b, plan_rows, FIRST, LAST)
        mine = facts_from(snap, plan_rows)
        assert set(mine.garments) == set(theirs.garments)
        assert mine.dirty == theirs.dirty
        stale = set()
        for day, occasion, row in rows:
            want = await read_row(b, row, day, occasion, theirs)
            got = await read_row(b, row, day, occasion, mine)
            assert got == want
            stale.add(want["stale"])
        assert stale == {None, "inactive", "laundry", "turned_down"}


# --- make_week and follow_on over the snapshot (#982) -------------------------


async def counted(factory, call):
    seen, stop = recorder(factory)
    try:
        response = await call()
    finally:
        stop()
    assert response.status_code == 200, response.text
    return len(seen), response.json()


async def test_a_seven_day_replace_replan_runs_at_most_30_statements(
    sessionmaker_for_test,
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        assert (await week(client, 0, 7)).status_code == 200
        used, body = await counted(sessionmaker_for_test, lambda: week(client, 0, 7))
    assert len(body["days"]) == 7
    assert used <= 30, used  # 122 before the snapshot


async def test_a_cold_seven_day_fill_runs_at_most_30_statements(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        used, body = await counted(
            sessionmaker_for_test, lambda: week(client, 0, 7, "fill")
        )
    assert body["queued"] == [iso(n) for n in range(7)]
    assert used <= 30, used


async def test_each_added_day_costs_at_most_three_statements(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        one, _ = await counted(sessionmaker_for_test, lambda: week(client, 0, 1))
        seven, _ = await counted(sessionmaker_for_test, lambda: week(client, 0, 7))
        replan, _ = await counted(sessionmaker_for_test, lambda: week(client, 0, 7))
    assert seven - one <= 3 * 6, (one, seven)
    assert replan - one <= 3 * 6, (one, replan)


async def test_a_run_starting_after_today_is_seeded_by_the_day_override(
    sessionmaker_for_test,
):
    """Today's chip is overridden onto a row that exists: that row seeds the
    projection of a run that starts later, so none of its days repeats its top."""
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 1)
    office = await row_on(sessionmaker_for_test, 0)
    (weekend_top,) = tops_of(office.body)
    async with sessionmaker_for_test() as session:
        session.add(
            OutfitPlan(
                day=DAY,
                occasion="weekend",
                bike=office.bike,
                state=OutfitPlanState.PROJECTED,
                body={**office.body, "occasion": "weekend"},
            )
        )
        await session.commit()
    async with edit_client(sessionmaker_for_test) as client:
        assert (
            await client.put(f"/api/closet/days/{iso(0)}", json={"occasion": "weekend"})
        ).status_code == 200
        later = (await week(client, 2, 3)).json()
    assert [d["day"] for d in later["days"]] == [iso(2), iso(3), iso(4)]
    for entry in later["days"]:
        assert weekend_top not in tops_of(entry["plan"])


async def test_a_two_day_cascade_moves_both_days_on_the_snapshot(
    sessionmaker_for_test,
):
    _, tops = await follow_setup(sessionmaker_for_test)
    await make_wednesday_change(sessionmaker_for_test, tops)
    await put_top(sessionmaker_for_test, 2, tops[1])  # Thursday repeats Wednesday
    await put_top(sessionmaker_for_test, 3, tops[1])  # and so does Friday
    async with edit_client(sessionmaker_for_test) as client:
        response = (await week(client, 1, 1)).json()
    assert response["moved"] == [iso(2), iso(3)]
    thursday = await row_on(sessionmaker_for_test, 2)
    friday = await row_on(sessionmaker_for_test, 3)
    assert tops[1] not in tops_of(thursday.body) | tops_of(friday.body)
    assert tops_of(thursday.body) != tops_of(friday.body)
    assert queue_of(thursday)[0] == queue_of(friday)[0] == OutfitPlanQueue.WAITING


async def test_a_pinned_day_after_a_moved_day_keeps_its_note(sessionmaker_for_test):
    _, tops = await follow_setup(sessionmaker_for_test)
    await make_wednesday_change(sessionmaker_for_test, tops)
    await put_top(sessionmaker_for_test, 2, tops[1])  # Thursday moves
    await put_top(sessionmaker_for_test, 3, tops[1])
    await edit_row(sessionmaker_for_test, 3, state=OutfitPlanState.PINNED)
    async with edit_client(sessionmaker_for_test) as client:
        response = (await week(client, 1, 1)).json()
    assert response["moved"] == [iso(2)]
    friday = await row_on(sessionmaker_for_test, 3)
    assert friday.state == OutfitPlanState.PINNED
    assert tops_of(friday.body) == {tops[1]}
    wednesday = (DAY + timedelta(days=1)).strftime("%A")
    assert friday.body["notes"] == [f"Repeats the top from {wednesday}"]


async def test_fill_over_a_failed_stale_day_lists_it_as_queued(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    gone = await packed_piece(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 2)
    row = await row_on(sessionmaker_for_test, 0)
    await edit_row(
        sessionmaker_for_test,
        0,
        body=with_top(row.body, gone),
        queue_state=OutfitPlanQueue.FAILED,
        queue_attempts=3,
    )
    async with edit_client(sessionmaker_for_test) as client:
        filled = (await week(client, 0, 2, "fill")).json()
    assert iso(0) in filled["queued"]
    row = await row_on(sessionmaker_for_test, 0)
    assert (row.queue_state, row.queue_attempts) == (OutfitPlanQueue.WAITING, 0)
    assert gone not in tops_of(row.body)


def after_load(monkeypatch, then):
    """Run `then()` right after the run's snapshot loads: a request that lands
    between the read and the run's writes. Returns the loaded snapshots."""
    real = closet_snapshot.load_snapshot
    loaded_snapshots: list[ClosetSnapshot] = []

    async def hooked(session, first, last):
        snapshot = await real(session, first, last)
        loaded_snapshots.append(snapshot)
        await then()
        return snapshot

    monkeypatch.setattr(closet_snapshot, "load_snapshot", hooked)
    return loaded_snapshots


async def wear_it(factory, offset, **fields):
    """What Wore this does to a plan row: worn, with `worn_garments`."""
    async with factory() as session:
        row = await session.scalar(
            select(OutfitPlan).where(OutfitPlan.day == DAY + timedelta(days=offset))
        )
        assert row is not None
        garments = [g["id"] for g in row.body["lead"]["garments"]]
        row.state = OutfitPlanState.WORN
        row.body = {**row.body, "worn_garments": garments}
        for name, value in fields.items():
            setattr(row, name, value)
        await session.commit()
        return garments


async def test_a_wore_after_the_load_keeps_a_redo_from_requeueing_the_day(
    sessionmaker_for_test, monkeypatch
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 3)
    worn: list[str] = []

    async def wore():
        worn.extend(
            await wear_it(sessionmaker_for_test, 1, queue_state=OutfitPlanQueue.NONE)
        )

    after_load(monkeypatch, wore)
    async with edit_client(sessionmaker_for_test) as client:
        redone = (await week(client, 0, 3, "redo")).json()
    row = await row_on(sessionmaker_for_test, 1)
    assert row.state == OutfitPlanState.WORN
    assert row.body["worn_garments"] == worn
    assert row.queue_state == OutfitPlanQueue.NONE
    assert redone["queued"] == [iso(0), iso(2)]


async def test_a_wore_after_the_load_keeps_a_notes_write_off_a_pinned_day(
    sessionmaker_for_test, monkeypatch
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 3)
    first = await row_on(sessionmaker_for_test, 0)
    (top,) = tops_of(first.body)
    await put_top(sessionmaker_for_test, 2, top)  # day 2 repeats day 0's top
    await edit_row(sessionmaker_for_test, 2, state=OutfitPlanState.PINNED)
    worn: list[str] = []

    async def wore():
        worn.extend(await wear_it(sessionmaker_for_test, 2))

    after_load(monkeypatch, wore)
    async with edit_client(sessionmaker_for_test) as client:
        filled = (await week(client, 0, 3, "fill")).json()
    row = await row_on(sessionmaker_for_test, 2)
    assert row.state == OutfitPlanState.WORN
    assert row.body["worn_garments"] == worn
    assert "notes" not in row.body  # the note write was skipped
    # the response says what the row is now, not what the snapshot made of it
    assert filled["days"][2]["state"] == "worn"
    assert filled["days"][2]["plan"] == row.body


async def test_a_pinned_day_gets_its_note_when_nothing_intervenes(
    sessionmaker_for_test,
):
    """The control for the test above: the same run writes the note."""
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 3)
    first = await row_on(sessionmaker_for_test, 0)
    (top,) = tops_of(first.body)
    await put_top(sessionmaker_for_test, 2, top)
    await edit_row(sessionmaker_for_test, 2, state=OutfitPlanState.PINNED)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 3, "fill")
    row = await row_on(sessionmaker_for_test, 2)
    assert row.state == OutfitPlanState.PINNED
    assert row.body["notes"] == [f"Repeats the top from {DAY:%A}"]


async def test_a_wore_after_the_load_keeps_a_day_from_being_deleted(
    sessionmaker_for_test, monkeypatch
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 2)
    async with sessionmaker_for_test() as session:  # nothing fits any more
        await session.execute(update(Garment).values(status=GarmentStatus.PACKED))
        await session.commit()
    worn: list[str] = []

    async def wore():
        worn.extend(await wear_it(sessionmaker_for_test, 0))

    after_load(monkeypatch, wore)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 2)
    kept = await row_on(sessionmaker_for_test, 0)
    assert kept is not None and kept.state == OutfitPlanState.WORN
    assert kept.body["worn_garments"] == worn
    assert await row_on(sessionmaker_for_test, 1) is None  # no wore: deleted


async def test_make_week_reports_a_row_worn_while_its_delete_was_declined(
    sessionmaker_for_test, monkeypatch
):
    """#1123: the delete spares a row worn after the snapshot, and the response
    says what the day is now (worn, with the wore's body), not projected with no
    lead."""
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 2)
    async with sessionmaker_for_test() as session:  # nothing fits any more
        await session.execute(update(Garment).values(status=GarmentStatus.PACKED))
        await session.commit()
    worn: list[str] = []

    async def wore():
        worn.extend(await wear_it(sessionmaker_for_test, 0))

    after_load(monkeypatch, wore)
    async with edit_client(sessionmaker_for_test) as client:
        response = await week(client, 0, 2)
    assert response.status_code == 200
    days = response.json()["days"]
    kept = await row_on(sessionmaker_for_test, 0)
    assert kept is not None and kept.state == OutfitPlanState.WORN
    assert days[0]["state"] == "worn"
    assert days[0]["plan"] == kept.body
    assert days[0]["plan"]["worn_garments"] == worn
    assert days[1]["state"] == "projected"  # no wore: deleted, no lead
    assert days[1]["plan"]["lead"] is None


async def test_a_day_worn_after_the_load_is_counted_for_the_days_after_it(
    sessionmaker_for_test, monkeypatch
):
    """#1123: a day the store declined because it was worn after the snapshot
    is not in the snapshot's wears; the later days of the run must still avoid
    its top."""
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 3)

    async def wore():
        await wear_it(sessionmaker_for_test, 1)

    after_load(monkeypatch, wore)
    async with edit_client(sessionmaker_for_test) as client:
        assert (await week(client, 0, 3)).status_code == 200
    worn = await row_on(sessionmaker_for_test, 1)
    after = await row_on(sessionmaker_for_test, 2)
    assert worn is not None and worn.state == OutfitPlanState.WORN
    assert after is not None
    assert tops_of(after.body) != tops_of(worn.body)


@pytest.mark.parametrize("mode", ["replace", "fill", "redo"])
async def test_the_snapshot_holds_the_rows_the_run_wrote(
    sessionmaker_for_test, monkeypatch, mode
):
    """Every write updates the snapshot, and its rows are the session's own
    objects (a locked re-read with populate_existing gives the same instance)."""
    await seed_week(sessionmaker_for_test)
    gone = await packed_piece(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 5)
    row = await row_on(sessionmaker_for_test, 1)
    await edit_row(
        sessionmaker_for_test,
        1,
        body=with_top(row.body, gone),
        queue_state=OutfitPlanQueue.FAILED,
        queue_attempts=3,
    )
    (top,) = tops_of((await row_on(sessionmaker_for_test, 0)).body)
    await put_top(sessionmaker_for_test, 3, top)  # day 3 repeats day 0
    await edit_row(sessionmaker_for_test, 3, state=OutfitPlanState.PINNED)
    snapshots = after_load(monkeypatch, _nothing)
    router = closet_today_routes.create_closet_today_router(
        sessionmaker_for_test, today=lambda: DAY
    )
    async with sessionmaker_for_test() as session:
        await router.make_week(session, DAY, 5, mode)  # type: ignore[attr-defined]
        (snap,) = snapshots
        async with sessionmaker_for_test() as other:
            stored = (await other.scalars(select(OutfitPlan))).all()
        assert set(snap.plans) == {(r.day, r.occasion, r.bike) for r in stored}
        for fresh in stored:
            held = snap.plans[(fresh.day, fresh.occasion, fresh.bike)]
            assert held is await session.get(
                OutfitPlan, (fresh.day, fresh.occasion, fresh.bike)
            )
            assert (held.state, held.body, held.queue_state, held.queue_attempts) == (
                fresh.state,
                fresh.body,
                fresh.queue_state,
                fresh.queue_attempts,
            )


async def _nothing():
    return None


async def test_a_run_with_a_week_to_follow_runs_no_expire_all(
    sessionmaker_for_test, monkeypatch
):
    _, tops = await follow_setup(sessionmaker_for_test)
    await make_wednesday_change(sessionmaker_for_test, tops)
    await put_top(sessionmaker_for_test, 3, tops[1])
    router = closet_today_routes.create_closet_today_router(
        sessionmaker_for_test, today=lambda: DAY
    )
    async with sessionmaker_for_test() as session:
        calls = 0
        real = type(session).expire_all

        def counting(self):
            nonlocal calls
            calls += 1
            return real(self)

        monkeypatch.setattr(type(session), "expire_all", counting)
        out = await router.make_week(session, DAY + timedelta(days=1), 1)  # type: ignore[attr-defined]
    assert out["moved"] == [DAY + timedelta(days=3)]
    assert calls == 0


async def test_a_pin_after_the_load_keeps_a_day_from_being_deleted(
    sessionmaker_for_test, monkeypatch
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 2)
    async with sessionmaker_for_test() as session:  # nothing fits any more
        await session.execute(update(Garment).values(status=GarmentStatus.PACKED))
        await session.commit()

    async def pinned():
        await edit_row(sessionmaker_for_test, 0, state=OutfitPlanState.PINNED)

    after_load(monkeypatch, pinned)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 2)
    kept = await row_on(sessionmaker_for_test, 0)
    assert kept is not None and kept.state == OutfitPlanState.PINNED
    assert await row_on(sessionmaker_for_test, 1) is None  # no pin: deleted


async def test_a_worn_days_repeat_notes_are_stored_as_on_main(sessionmaker_for_test):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 3)
    (top,) = tops_of((await row_on(sessionmaker_for_test, 0)).body)
    await put_top(sessionmaker_for_test, 2, top)  # day 2 repeats day 0's top
    worn = await wear_it(sessionmaker_for_test, 2)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 3, "fill")
    row = await row_on(sessionmaker_for_test, 2)
    assert row.state == OutfitPlanState.WORN
    assert row.body["worn_garments"] == worn
    assert row.body["notes"] == [f"Repeats the top from {DAY:%A}"]


async def test_a_wore_after_the_load_is_not_replanned_over(
    sessionmaker_for_test, monkeypatch
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 3)
    worn: list[str] = []

    async def wore():
        worn.extend(
            await wear_it(sessionmaker_for_test, 1, queue_state=OutfitPlanQueue.NONE)
        )

    after_load(monkeypatch, wore)
    before = (await row_on(sessionmaker_for_test, 1)).body
    async with edit_client(sessionmaker_for_test) as client:
        replaced = (await week(client, 0, 3)).json()
    row = await row_on(sessionmaker_for_test, 1)
    assert row.state == OutfitPlanState.WORN
    assert row.body == {**before, "worn_garments": worn}
    assert row.queue_state == OutfitPlanQueue.NONE
    assert replaced["days"][1]["state"] == "worn"
    assert replaced["days"][1]["plan"] == row.body
    assert replaced["queued"] == [iso(0), iso(2)]


async def test_a_wore_after_the_load_is_not_moved_by_the_follow_on(
    sessionmaker_for_test, monkeypatch
):
    _, tops = await follow_setup(sessionmaker_for_test)
    await make_wednesday_change(sessionmaker_for_test, tops)
    await put_top(sessionmaker_for_test, 3, tops[1])  # Friday repeats Wednesday
    worn: list[str] = []

    async def wore():
        worn.extend(await wear_it(sessionmaker_for_test, 3))

    after_load(monkeypatch, wore)
    async with edit_client(sessionmaker_for_test) as client:
        response = (await week(client, 1, 1)).json()
    assert response["moved"] == []
    friday = await row_on(sessionmaker_for_test, 3)
    assert friday.state == OutfitPlanState.WORN
    assert friday.body["worn_garments"] == worn
    assert tops_of(friday.body) == {tops[1]}  # not planned over


async def test_a_redo_with_new_notes_does_not_overwrite_a_concurrent_write(
    sessionmaker_for_test, monkeypatch
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 3)
    (top,) = tops_of((await row_on(sessionmaker_for_test, 0)).body)
    await put_top(sessionmaker_for_test, 2, top)  # new repeat notes for day 2
    theirs = {}

    async def concurrent():
        row = await row_on(sessionmaker_for_test, 2)
        theirs["body"] = {**row.body, "notes": ["someone else"]}
        await edit_row(sessionmaker_for_test, 2, body=theirs["body"], queue_attempts=1)

    after_load(monkeypatch, concurrent)
    async with edit_client(sessionmaker_for_test) as client:
        redone = (await week(client, 0, 3, "redo")).json()
    row = await row_on(sessionmaker_for_test, 2)
    assert row.body == theirs["body"]
    assert row.queue_attempts == 1  # not requeued over their write
    assert iso(2) not in redone["queued"]
    assert redone["days"][2]["plan"] == theirs["body"]  # the fresh row is reported


async def test_a_body_change_after_the_load_keeps_a_day_from_being_deleted(
    sessionmaker_for_test, monkeypatch
):
    await seed_week(sessionmaker_for_test)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 2)
    async with sessionmaker_for_test() as session:  # nothing fits any more
        await session.execute(update(Garment).values(status=GarmentStatus.PACKED))
        await session.commit()

    async def edited():
        row = await row_on(sessionmaker_for_test, 0)
        await edit_row(sessionmaker_for_test, 0, body={**row.body, "notes": ["mine"]})

    after_load(monkeypatch, edited)
    async with edit_client(sessionmaker_for_test) as client:
        await week(client, 0, 2)
    kept = await row_on(sessionmaker_for_test, 0)
    assert kept is not None and kept.body["notes"] == ["mine"]
    assert await row_on(sessionmaker_for_test, 1) is None


async def test_facts_from_refuses_a_row_outside_the_snapshot(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    router = router_for(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        snap = await load_snapshot(session, FIRST, LAST)
    row = OutfitPlan(
        day=LAST + timedelta(days=1),
        occasion="office",
        bike=False,
        state=OutfitPlanState.PROJECTED,
        body={},
    )
    with pytest.raises(ValueError):
        router.facts_from(snap, [row])  # type: ignore[attr-defined]
